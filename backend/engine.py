"""Race and calibration logic. No I/O: it consumes CU data and queues
`commands` (for the CU) and `events` (for the browser)."""

from bisect import bisect_right
from datetime import datetime
from statistics import median, quantiles

MIN_LAP_MS = 1500
MIN_SECTOR_MS = 300
MAX_CHECKS = 2  # Check Lanes that are timed: the laps table has room for three sectors
FINISH_GRACE_S = 30
FUEL_LOW = 3
FALSE_START_WAIT = 30  # seconds after a false start until the next countdown
GREEN = (0, 7)  # start light values with power on the track
OUTLIER = 1.25  # calibration: laps slower than median * OUTLIER are ignored
STRIKE = 3  # mode "forgive": this many slowest laps per driver do not count


def clean_laps(laps: list[int]) -> list[int]:
    if not laps:
        return []
    limit = median(laps) * OUTLIER
    return [lap for lap in laps if lap <= limit]


def score(entry: dict) -> tuple[list[int], list[int]]:
    """(counted, struck) lap times of mode "forgive". At least one lap always counts."""
    times = sorted(lap["lap_time_ms"] for lap in entry["laps"])
    keep = max(len(times) - STRIKE, min(len(times), 1))
    return times[:keep], times[keep:]


def behind(ahead: dict, entry: dict) -> tuple[int | None, int]:
    """(ms, laps) that `entry` was behind `ahead` when it last crossed the line.

    marks[n] is the CU time at which an entry had completed n laps.
    """
    n = len(entry["laps"])
    if not n or len(ahead["marks"]) <= n:
        return None, 0
    crossed = entry["marks"][n]
    laps_down = bisect_right(ahead["marks"], crossed) - 1 - n
    if laps_down >= 1:
        return None, laps_down
    return crossed - ahead["marks"][n], 0


class Engine:
    def __init__(self):
        self.phase = "idle"  # idle, arming, countdown, false_start, running, finishing, finished
        self.lights = 0
        self.paused = False
        self.race = None
        self.entries = {}  # controller address (0..5) -> entry
        self.calib = None
        self.commands = []
        self.events = []
        self.result = None  # finished race waiting to be saved
        self.calib_runs = []  # finished calibration runs waiting to be saved
        self.dirty = True
        self._last_timer = None
        self._presses = 0
        self._last_press = 0.0
        self._green_at = 0.0
        self._paused_at = None
        self._finish_deadline = None
        self._grid = []  # the entries as handed to start_race, for a restart
        self._restart_at = None
        self._checks = {}  # Check Lane sensor group -> [sum, count] of ms after the line
        self.sector_best = {}  # sector index -> fastest time of the race

    @property
    def busy(self) -> bool:
        return self.calib is not None or self.phase in ("arming", "countdown", "false_start", "running", "finishing")

    def emit(self, kind, **data):
        self.events.append({"kind": kind, **data})

    # ---- race control -------------------------------------------------

    def start_race(self, config: dict, entries: list[dict]):
        """config: track_id, track_name, mode, target, fuel_enabled, timeout_factor."""
        if self.busy:
            raise ValueError("Es läuft schon ein Rennen oder eine Kalibrierung")
        if config["mode"] == "forgive" and config["target"] <= STRIKE:
            raise ValueError(f"In diesem Modus braucht es mindestens {STRIKE + 1} Runden")
        self.race = {**config, "started_at": datetime.now()}
        self._grid = entries
        self._arm()

    def _arm(self):
        """Fresh entries, then press START until the countdown runs."""
        self.entries = {
            e["controller"] - 1: {
                **e, "laps": [], "incidents": [], "last_ts": None, "sectors": {},
                "crash": False, "pitted": False, "interrupted": False, "crash_count": 0,
                "pit_stops": 0, "in_pit": False, "fuel_level": 15, "fuel_warned": False,
                "finished": False, "best": None, "lap_started": None, "marks": [],
                "sec_now": {}, "sec_prev": {}, "sec_best": {}, "mark": 0, "mark_at": None,
            }
            for e in self._grid
        }
        self.phase, self.paused, self.result = "arming", False, None
        self._presses, self._last_press = 0, 0.0
        self._paused_at, self._finish_deadline, self._last_timer = None, None, None
        self._restart_at = None
        self._checks, self.sector_best = {}, {}
        self.commands.append(("reset",))
        self.dirty = True

    def restart_now(self):
        """After a false start: do not wait for the rest of the pause."""
        if self.phase == "false_start":
            self._arm()
            self.emit("restart")

    def abort_race(self):
        self.phase, self.race, self.entries = "idle", None, {}
        self.dirty = True

    def press_start(self):
        """Same as the START button on the CU (pause / resume)."""
        self.commands.append(("start",))

    def report_crash(self, controller: int):
        entry = self.entries.get(controller - 1)
        if self.phase not in ("running", "finishing") or not entry or entry["finished"] or entry["crash"]:
            return
        entry["crash"] = True
        self._add_incident(entry, "manual")

    def _add_incident(self, entry, detection):
        entry["crash_count"] += 1
        entry["incidents"].append(
            {"lap_number": len(entry["laps"]) + 1, "detection_type": detection, "timestamp": datetime.now()}
        )
        order = self.standings()
        self.emit("crash", driver=entry.get("say", entry["name"]), detection=detection,
                  controller=entry["controller"], lap=len(entry["laps"]) + 1,
                  count=entry["crash_count"], leader=len(order) > 1 and order[0] is entry and bool(entry["laps"]))
        self.dirty = True

    def finish_race(self, now: float):
        if self.phase not in ("running", "finishing"):
            return
        order = self.standings(final=True)
        forgive = self.race["mode"] == "forgive"
        results = []
        for position, e in enumerate(order, start=1):
            results.append({
                "controller_id": e["controller"], "driver_id": e["driver_id"], "car_id": e["car_id"],
                "name": e["name"], "car": e["car"], "final_position": position,
                "total_laps": len(e["laps"]),
                "total_time_ms": sum(score(e)[0] if forgive else (lap["lap_time_ms"] for lap in e["laps"])),
                "best_lap_ms": e["best"], "crash_count": e["crash_count"], "pit_stops": e["pit_stops"],
                "laps": e["laps"], "incidents": e["incidents"],
            })
        self.result = {
            **self.race, "ended_at": datetime.now(), "entries": results,
            "winner_driver_id": results[0]["driver_id"] if results[0]["total_laps"] else None,
        }
        self.phase, self.paused = "finished", False
        fastest = min((r for r in results if r["best_lap_ms"]), key=lambda r: r["best_lap_ms"], default=None)
        crasher = max(results, key=lambda r: r["crash_count"])
        spoken = {e["controller"]: e.get("say", e["name"]) for e in order}
        margin = None
        if len(order) > 1:
            margin = self._gap(order[0], order[1], final=True)[0]
        self.emit(
            "race_end",
            podium=[spoken[r["controller_id"]] for r in results if r["total_laps"]][:3],
            fastest=fastest and {"driver": spoken[fastest["controller_id"]], "car": fastest["car"],
                                 "ms": fastest["best_lap_ms"]},
            crasher=spoken[crasher["controller_id"]] if crasher["crash_count"] else None,
            last=spoken[results[-1]["controller_id"]] if len(results) > 1 else None,
            margin_ms=margin,
            struck=STRIKE if forgive else 0,
        )
        self.dirty = True

    def standings(self, final: bool = False) -> list[dict]:
        """Most laps first; on equal laps whoever crossed the line earlier.

        Mode "forgive" ranks by time without the slowest laps: during the race by
        the average of the counted laps, in the result by their sum.
        """
        if self.race and self.race["mode"] == "forgive":
            def key(e):
                counted = score(e)[0]
                return (not counted, -len(e["laps"]) if final else 0,
                        sum(counted) / len(counted) if counted else 0, e["controller"])
            return sorted(self.entries.values(), key=key)
        return sorted(
            self.entries.values(),
            key=lambda e: (-len(e["laps"]), e["last_ts"] if e["laps"] else float("inf"), e["controller"]),
        )

    def _gap(self, ahead: dict, entry: dict, final: bool) -> tuple[int | None, int]:
        """(ms, laps) from `entry` to `ahead`, in the terms the ranking uses."""
        if self.race["mode"] != "forgive":
            return behind(ahead, entry)
        a, b = score(ahead)[0], score(entry)[0]
        if not a or not b:
            return None, 0
        if not final:  # projected to the end of the race at the current pace
            return round((sum(b) / len(b) - sum(a) / len(a)) * (self.race["target"] - STRIKE)), 0
        laps_down = len(ahead["laps"]) - len(entry["laps"])
        return (None, laps_down) if laps_down else (sum(b) - sum(a), 0)

    # ---- input from the CU --------------------------------------------

    def on_data(self, data, now: float):
        if hasattr(data, "sector"):
            if data != self._last_timer:  # the CU may repeat a message
                self._last_timer = data
                self._on_timer(data, now)
        elif data is not None:
            self._on_status(data, now)
        self.tick(now)

    def _on_status(self, status, now):
        if status.start != self.lights:
            self.lights = status.start
            self.dirty = True
            no_lap_yet = not any(e["laps"] for e in self.entries.values())
            if self.lights >= 8 and (self.phase == "countdown" or (self.phase == "running" and no_lap_yet)):
                self.phase, self._restart_at = "false_start", now + FALSE_START_WAIT
                self.emit("false_start", wait=FALSE_START_WAIT)

        if self.phase == "arming" and 2 <= self.lights <= 6:
            self.phase = "countdown"
            self.emit("countdown")
            self.dirty = True
        elif self.phase == "countdown" and self.lights in GREEN:
            self.phase, self._green_at = "running", now
            for e in self.entries.values():
                e["lap_started"] = now
            self.emit("race_start", track=self.race["track_name"])
            self.dirty = True

        if self.phase in ("running", "finishing"):
            paused = self.lights not in GREEN
            if paused and not self.paused:
                self._paused_at = now
                for e in self.entries.values():
                    e["interrupted"] = True
            elif not paused and self.paused:
                gap = now - self._paused_at
                self._green_at += gap
                if self._finish_deadline:
                    self._finish_deadline += gap
            self.paused = paused

        for address, e in self.entries.items():
            fuel, in_pit = status.fuel[address], status.pit[address]
            if fuel != e["fuel_level"] or in_pit != e["in_pit"]:
                self.dirty = True
            if in_pit and not e["in_pit"] and self.phase in ("running", "finishing"):
                e["pit_stops"] += 1
                e["pitted"] = True
            e["fuel_level"], e["in_pit"] = fuel, in_pit
            if self.race and self.race["fuel_enabled"] and self.phase == "running":
                if fuel <= FUEL_LOW and not e["fuel_warned"]:
                    e["fuel_warned"] = True
                    self.emit("fuel_low", driver=e.get("say", e["name"]))
                elif fuel >= 8:
                    e["fuel_warned"] = False

    def _on_timer(self, timer, now):
        if self.calib:
            self._calib_timer(timer, now)
            return
        e = self.entries.get(timer.address)
        if self.phase not in ("running", "finishing") or not e or e["finished"]:
            return
        if timer.sector != 1:
            self._on_check(e, timer, now)
            return
        if e["last_ts"] is None:  # first crossing after the start begins lap 1
            e["last_ts"], e["lap_started"] = timer.timestamp, now
            e.update(sectors={}, mark=0, mark_at=now)
            e["marks"].append(timer.timestamp)
            return
        ms = timer.timestamp - e["last_ts"]
        if ms < MIN_LAP_MS:
            return

        reference = self._reference_lap(e)
        excused = e["pitted"] or e["interrupted"]
        if reference and not excused and not e["crash"] and ms > reference * self.race["timeout_factor"]:
            e["crash"] = True
            self._add_incident(e, "timeout")
        valid = not e["crash"] and not excused

        checks = self.check_order()
        splits = [None, None, None]
        if checks:
            marks = [e["last_ts"], *(e["sectors"].get(g) for g in checks), timer.timestamp]
            for k in range(len(marks) - 1):
                if marks[k] is not None and marks[k + 1] is not None:
                    splits[k] = marks[k + 1] - marks[k]

        race_best = min((x["best"] for x in self.entries.values() if x["best"]), default=None)
        e["laps"].append({
            "lap_number": len(e["laps"]) + 1, "lap_time_ms": ms, "sector1_ms": splits[0],
            "sector2_ms": splits[1], "sector3_ms": splits[2], "fuel_level": e["fuel_level"],
            "is_valid": valid, "had_crash": e["crash"], "timestamp": datetime.now(),
        })
        best_lap = False
        if valid and (e["best"] is None or ms < e["best"]):
            e["best"] = ms
            if race_best is not None and ms < race_best:
                best_lap = True
                self.emit("best_lap", driver=e.get("say", e["name"]), car=e["car"], ms=ms)
        if checks and splits[len(checks)] is not None:  # the last sector ends on the line
            self._sector_done(e, len(checks), splits[len(checks)], announce=not best_lap)
        e["marks"].append(timer.timestamp)
        e.update(last_ts=timer.timestamp, lap_started=now, sectors={}, crash=False,
                 pitted=e["in_pit"], interrupted=self.paused,
                 sec_prev=e["sec_now"], sec_now={}, mark=0, mark_at=now)
        self.dirty = True

        race = self.race
        if self.phase == "finishing" or (race["mode"] != "time" and len(e["laps"]) >= race["target"]):
            e["finished"] = True
            # "forgive" waits for everyone: no flag and no time limit
            if self.phase == "running" and race["mode"] != "forgive":
                self._begin_finishing(now)
            if all(x["finished"] for x in self.entries.values()):
                self.finish_race(now)

    # ---- Check Lanes (sector times) -----------------------------------

    def check_order(self) -> list[int]:
        """Sensor groups of the Check Lanes in driving order, from where they are passed."""
        return sorted(self._checks, key=lambda g: self._checks[g][0] / self._checks[g][1])[:MAX_CHECKS]

    def sector_count(self) -> int:
        checks = len(self.check_order())
        if checks:
            return checks + 1
        planned = (self.race or {}).get("sectors", 1)
        return planned if planned > 1 else 0

    def _on_check(self, e, timer, now):
        group, ts = timer.sector, timer.timestamp
        if e["last_ts"] is None or group in e["sectors"] or ts - e["last_ts"] < MIN_SECTOR_MS:
            return
        stats = self._checks.setdefault(group, [0, 0])
        stats[0] += ts - e["last_ts"]
        stats[1] += 1
        e["sectors"][group] = ts
        order = self.check_order()
        if group not in order:
            return
        k = order.index(group)
        start = e["last_ts"] if k == 0 else e["sectors"].get(order[k - 1])
        if start is not None and ts - start >= MIN_SECTOR_MS:
            self._sector_done(e, k, ts - start)
        e.update(mark=k + 1, mark_at=now)
        self.dirty = True

    def _sector_done(self, e, k, ms, announce=True):
        e["sec_now"][k] = ms
        if ms < e["sec_best"].get(k, float("inf")):
            e["sec_best"][k] = ms
        before = self.sector_best.get(k)
        if before is None or ms < before:
            self.sector_best[k] = ms
            if before is not None and announce:
                self.emit("sector_best", driver=e.get("say", e["name"]), sector=k + 1, ms=ms)

    def _sector_cells(self, e, n):
        cells = []
        for k in range(n):
            now = k in e["sec_now"]
            ms = e["sec_now"].get(k, e["sec_prev"].get(k))
            if ms is None:
                cells.append(None)
                continue
            tag = "purple" if ms == self.sector_best.get(k) else "green" if ms == e["sec_best"].get(k) else ""
            cells.append({"ms": ms, "now": now, "tag": tag})
        return cells

    def _reference_lap(self, entry):
        """Typical lap of this driver, else of the whole field. Needs 3 clean laps."""
        own = [lap["lap_time_ms"] for lap in entry["laps"] if lap["is_valid"]]
        if len(own) >= 3:
            return median(own)
        field = [lap["lap_time_ms"] for e in self.entries.values() for lap in e["laps"] if lap["is_valid"]]
        return median(field) if len(field) >= 3 else None

    def _begin_finishing(self, now):
        self.phase = "finishing"
        self._finish_deadline = now + FINISH_GRACE_S
        self.emit("last_lap")

    def tick(self, now: float):
        if self.phase == "false_start" and now >= self._restart_at:
            self._arm()
            self.emit("restart")
        elif self.phase == "arming" and not 2 <= self.lights <= 6 and now - self._last_press > 1.5:
            if self._presses >= 4:
                self.abort_race()
                self.emit("error", message="Startampel reagiert nicht. START an der CU prüfen.")
            else:
                self._presses += 1
                self._last_press = now
                self.commands.append(("start",))
        elif self.phase == "running" and not self.paused:
            if self.race["mode"] == "time" and now - self._green_at >= self.race["target"]:
                self._begin_finishing(now)
        elif self.phase == "finishing" and not self.paused and now >= self._finish_deadline:
            self.finish_race(now)

    def elapsed(self, now: float) -> float:
        if self.phase not in ("running", "finishing"):
            return 0.0
        return (self._paused_at if self.paused else now) - self._green_at

    # ---- calibration --------------------------------------------------

    def start_calibration(self, driver: dict, cars: list[dict], track_id: int, laps: int):
        """One controller after the other, each with the car coded to it (cars[i]["controller"])."""
        if self.busy:
            raise ValueError("Es läuft schon ein Rennen oder eine Kalibrierung")
        if not cars:
            raise ValueError("Mindestens einen Regler wählen")
        self.phase, self.race, self.entries = "idle", None, {}
        self.calib = {
            "driver": driver, "cars": cars, "track_id": track_id,
            "target": laps, "index": 0, "state": "waiting", "laps": [], "last_ts": None,
            "lap_started": None,
        }
        self._last_timer = None
        self.dirty = True

    def calibration_ready(self):
        """The current car is on the track: send its values and start measuring."""
        c = self.calib
        if not c or c["state"] != "waiting":
            return
        car = c["cars"][c["index"]]
        address = car["controller"] - 1
        self.commands.append(("setspeed", address, car["speed"]))
        self.commands.append(("setbrake", address, car["brake"]))
        c.update(state="measuring", laps=[], last_ts=None, lap_started=None)
        self.dirty = True

    def _calib_timer(self, timer, now):
        c = self.calib
        if c["state"] != "measuring" or timer.address != c["cars"][c["index"]]["controller"] - 1 or timer.sector != 1:
            return
        if c["last_ts"] is None:
            c["last_ts"], c["lap_started"] = timer.timestamp, now
        else:
            ms = timer.timestamp - c["last_ts"]
            if ms < MIN_LAP_MS:
                return
            c["laps"].append(ms)
            c["last_ts"], c["lap_started"] = timer.timestamp, now
            if len(clean_laps(c["laps"])) >= c["target"]:
                self.calibration_done()
        self.dirty = True

    def calibration_done(self):
        """Store the current car (needs 3 clean laps) and move to the next one."""
        c = self.calib
        if not c or c["state"] != "measuring":
            return
        clean = clean_laps(c["laps"])
        if len(clean) < 3:
            raise ValueError("Mindestens 3 saubere Runden nötig")
        car = c["cars"][c["index"]]
        low, _, high = quantiles(clean, n=4)
        self.calib_runs.append({
            "car_id": car["car_id"], "driver_id": c["driver"]["id"], "track_id": c["track_id"],
            "speed": car["speed"], "brake": car["brake"], "median_ms": round(median(clean)),
            "spread_ms": round(high - low), "lap_count": len(clean), "laps": c["laps"],
        })
        c["index"] += 1
        c.update(state="waiting", laps=[], last_ts=None, lap_started=None)
        if c["index"] >= len(c["cars"]):
            self.calib = None
            self.emit("calibration_end")
        else:
            nxt = c["cars"][c["index"]]
            self.emit("calibration_next", car=nxt["car"], controller=nxt["controller"])
        self.dirty = True

    def cancel_calibration(self):
        self.calib = None
        self.dirty = True

    # ---- output -------------------------------------------------------

    def snapshot(self, now: float) -> dict:
        def running_ms(started):
            return int((now - started) * 1000) if started else None

        race = None
        if self.race:
            rows = []
            final = self.phase == "finished"
            order = self.standings(final)
            sectors = self.sector_count()
            for position, e in enumerate(order):
                gap = self._gap(order[0], e, final) if position else (None, 0)
                interval = self._gap(order[position - 1], e, final) if position else (None, 0)
                counted, struck = score(e)
                last = e["laps"][-1] if e["laps"] else None
                valid = [lap["lap_time_ms"] for lap in e["laps"] if lap["is_valid"]]
                sector_avg = []
                for k in range(sectors):
                    times = [lap[f"sector{k + 1}_ms"] for lap in e["laps"] if lap["is_valid"] and lap[f"sector{k + 1}_ms"]]
                    sector_avg.append(round(sum(times) / len(times)) if times else None)
                running = not (e["finished"] or self.phase == "finished")
                rows.append({
                    **{k: e[k] for k in (
                        "controller", "name", "color", "car", "car_id", "speed", "brake", "crash", "crash_count",
                        "pit_stops", "in_pit", "fuel_level", "finished", "best")},
                    "say": e.get("say", e["name"]),
                    "gap_ms": gap[0], "gap_laps": gap[1], "int_ms": interval[0], "int_laps": interval[1],
                    "laps": len(e["laps"]),
                    "counted_ms": sum(counted) if counted else None,
                    "struck_ms": struck[::-1],
                    "last_ms": last and last["lap_time_ms"],
                    "last_valid": last and last["is_valid"],
                    "avg_ms": round(sum(valid) / len(valid)) if valid else None,
                    "current_ms": running_ms(e["lap_started"]) if running else None,
                    "sectors": self._sector_cells(e, sectors), "sector_avg": sector_avg,
                    "mark": e["mark"], "mark_ms": running_ms(e["mark_at"]) if running and sectors else None,
                })
            race = {
                "mode": self.race["mode"], "target": self.race["target"], "strike": STRIKE,
                "track_id": self.race["track_id"], "started_at": self.race["started_at"].isoformat(),
                "fuel_enabled": self.race["fuel_enabled"], "track_name": self.race["track_name"],
                "elapsed_ms": int(self.elapsed(now) * 1000), "entries": rows, "sectors": sectors,
            }
        calib = None
        if self.calib:
            c = self.calib
            calib = {
                "driver": c["driver"]["name"], "controller": c["cars"][c["index"]]["controller"], "state": c["state"],
                "index": c["index"], "target": c["target"], "laps": c["laps"],
                "clean": len(clean_laps(c["laps"])), "cars": c["cars"],
                "current_ms": running_ms(c["lap_started"]),
            }
        restart_in = max(0, round(self._restart_at - now)) if self.phase == "false_start" else None
        return {"phase": self.phase, "lights": self.lights, "paused": self.paused,
                "restart_in": restart_in, "race": race, "calib": calib}
