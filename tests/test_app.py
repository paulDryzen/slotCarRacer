"""Run with: python -m unittest discover tests"""

import base64
import json
import random
import sqlite3
import tempfile
import unittest
from pathlib import Path

from carreralib import ControlUnit
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.db import open_db
from backend.engine import Engine
from backend.hardware import SimCU
from backend.tuning import suggest
from backend.voice import all_texts

Timer = ControlUnit.Timer
ROOT = Path(__file__).resolve().parent.parent


def status(start=0, fuel=15, pit=False):
    return ControlUnit.Status((fuel,) * 8, start, 0, (pit,) * 8, 8)


def entry(controller):
    return {"controller": controller, "driver_id": controller, "car_id": controller, "name": f"F{controller}",
            "color": "#fff", "car": "Auto", "speed": 10, "brake": 7, "fuel": 7}


def running_race(mode="laps", target=5):
    engine = Engine()
    engine.start_race(
        {"track_id": 1, "track_name": "T", "mode": mode, "target": target,
         "fuel_enabled": False, "timeout_factor": 1.6},
        [entry(1), entry(2)])
    engine.on_data(status(1), 0.0)
    engine.on_data(status(3), 1.0)
    engine.on_data(status(0), 2.0)
    return engine


def cross(engine, address, ts):
    engine.on_data(Timer(address, ts, 1), ts / 1000 + 2)


class RaceTest(unittest.TestCase):
    def test_start_presses_button_until_countdown(self):
        engine = Engine()
        engine.start_race({"track_id": 1, "track_name": "T", "mode": "laps", "target": 3,
                           "fuel_enabled": False, "timeout_factor": 1.6}, [entry(1)])
        engine.on_data(status(0), 10.0)
        engine.on_data(status(1), 10.5)
        engine.on_data(status(1), 12.0)
        self.assertEqual(engine.commands, [("reset",), ("start",), ("start",)])
        engine.on_data(status(2), 12.1)
        self.assertEqual(engine.phase, "countdown")
        engine.on_data(status(7), 17.0)
        self.assertEqual(engine.phase, "running")

    def test_laps_winner_and_result(self):
        engine = running_race(target=3)
        for n in range(4):
            cross(engine, 0, 1000 + n * 5000)
            cross(engine, 1, 1200 + n * 6000)
        cross(engine, 1, 1200 + 4 * 6000)
        self.assertEqual(engine.phase, "finished")
        first, second = engine.result["entries"]
        self.assertEqual((first["controller_id"], first["total_laps"], first["best_lap_ms"]), (1, 3, 5000))
        self.assertEqual(second["controller_id"], 2)
        self.assertEqual(engine.result["winner_driver_id"], 1)

    def test_gap_to_leader_in_time_and_laps(self):
        engine = running_race(target=50)
        cross(engine, 0, 1000)
        cross(engine, 1, 1400)
        cross(engine, 0, 6000)
        cross(engine, 1, 7200)
        second = engine.snapshot(20.0)["race"]["entries"][1]
        self.assertEqual((second["gap_ms"], second["gap_laps"]), (1200, 0))
        for ts in (11000, 16000, 21000):
            cross(engine, 0, ts)
        cross(engine, 1, 22000)
        second = engine.snapshot(30.0)["race"]["entries"][1]
        self.assertEqual((second["gap_ms"], second["gap_laps"]), (None, 2))

    def test_slow_lap_is_a_crash_and_not_a_best_lap(self):
        engine = running_race(target=20)
        ts = 1000
        cross(engine, 0, ts)
        for ms in (5000, 5000, 5000, 9000):
            ts += ms
            cross(engine, 0, ts)
        e = engine.entries[0]
        self.assertEqual(e["crash_count"], 1)
        self.assertEqual(e["incidents"][0]["detection_type"], "timeout")
        self.assertFalse(e["laps"][-1]["is_valid"])

    def test_manual_crash_counts_once_per_lap(self):
        engine = running_race(target=20)
        cross(engine, 0, 1000)
        engine.report_crash(1)
        engine.report_crash(1)
        cross(engine, 0, 6000)
        e = engine.entries[0]
        self.assertEqual(e["crash_count"], 1)
        self.assertTrue(e["laps"][0]["had_crash"])
        self.assertIsNone(e["best"])

    def test_repeated_message_and_pause(self):
        engine = running_race(target=20)
        cross(engine, 0, 1000)
        cross(engine, 0, 6000)
        cross(engine, 0, 6000)
        self.assertEqual(len(engine.entries[0]["laps"]), 1)
        engine.on_data(status(1), 9.0)
        engine.on_data(status(0), 30.0)
        cross(engine, 0, 40000)
        lap = engine.entries[0]["laps"][-1]
        self.assertFalse(lap["is_valid"])
        self.assertFalse(lap["had_crash"])

    def test_time_race_ends_after_flag(self):
        engine = running_race(mode="time", target=10)
        cross(engine, 0, 1000)
        engine.tick(12.5)
        self.assertEqual(engine.phase, "finishing")
        cross(engine, 0, 11000)
        engine.tick(50.0)
        self.assertEqual(engine.phase, "finished")


class ForgiveTest(unittest.TestCase):
    def test_three_slowest_laps_do_not_count(self):
        engine = running_race(mode="forgive", target=5)
        laps = {0: (5000, 5000, 9000, 12000, 15000), 1: (6000, 6000, 6000, 6000, 6000)}
        ts = {0: 1000, 1: 1000}
        cross(engine, 0, 1000)
        cross(engine, 1, 1000)
        for n in range(5):
            for car in (1, 0):
                ts[car] += laps[car][n]
                cross(engine, car, ts[car])
            if n == 3:  # nobody is flagged off while somebody still has laps to drive
                self.assertEqual(engine.phase, "running")
        self.assertEqual(engine.phase, "finished")
        first, second = engine.result["entries"]
        # driver 1 arrives last on the road but has the two fastest counted laps
        self.assertEqual((first["controller_id"], first["total_time_ms"]), (1, 10000))
        self.assertEqual((second["controller_id"], second["total_time_ms"]), (2, 12000))
        event = next(e for e in engine.events if e["kind"] == "race_end")
        self.assertEqual((event["margin_ms"], event["struck"]), (2000, 3))
        row = engine.snapshot(99.0)["race"]["entries"][0]
        self.assertEqual(row["struck_ms"], [15000, 12000, 9000])

    def test_first_finisher_does_not_end_the_race(self):
        engine = running_race(mode="forgive", target=4)
        for n in range(5):
            cross(engine, 0, 1000 + n * 5000)
        engine.tick(500.0)
        self.assertEqual(engine.phase, "running")
        self.assertTrue(engine.entries[0]["finished"])

    def test_needs_more_laps_than_are_struck(self):
        with self.assertRaises(ValueError):
            running_race(mode="forgive", target=3)


class LayoutTest(unittest.TestCase):
    """Layouts from the track planner: stored once, favourites, turned into race tracks."""

    PNG = "data:image/png;base64," + base64.b64encode(b"\x89PNG fake").decode()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.client = TestClient(create_app(Path(self.tmp.name), ROOT / "frontend", demo=True))
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        exported = json.loads((ROOT / "streckenplaner" / "carrera-layouts-2026-12-11.json").read_text("utf-8"))
        self.record = exported["layouts"][0]

    def post(self, **extra):
        body = {"data": self.record, "name": "Acht", "thumb": self.PNG, "path": [[0, 0], [1, 0], [1, 1]], **extra}
        response = self.client.post("/api/layouts", json=body)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_stored_once_and_saving_makes_a_favourite(self):
        first = self.post()
        self.assertFalse(first["favorite"])
        self.assertAlmostEqual(first["total_cm"], 1018.613)
        again = self.post(name="Unsere Acht", favorite=True, source="gespeichert")
        self.assertEqual((again["id"], again["favorite"], again["name"]), (first["id"], True, "Unsere Acht"))
        listed = self.client.get("/api/layouts?filter=favorite").json()
        self.assertEqual(listed["total"], 1)
        self.assertEqual(self.client.get(f"/api/layouts/{first['id']}/thumb").content, b"\x89PNG fake")
        self.assertEqual(self.client.get("/api/layouts?filter=race").json()["total"], 0)

    def test_counts_per_view_and_lookup_by_sig(self):
        first = self.post()
        listed = self.client.get("/api/layouts").json()
        self.assertEqual(listed["counts"], {"all": 1, "favorite": 0, "race": 0})
        self.assertEqual(self.client.patch(f"/api/layouts/{first['id']}", json={"favorite": True}).status_code, 200)
        self.assertEqual(self.client.get("/api/layouts").json()["counts"]["favorite"], 1)
        found = self.client.get("/api/layouts", params={"sig": self.record["sig"]}).json()
        self.assertEqual([x["id"] for x in found["items"]], [first["id"]])
        self.assertEqual(self.client.get("/api/layouts", params={"sig": "nix"}).json()["total"], 0)

    def test_race_track_from_a_layout(self):
        layout = self.post()
        made = self.client.post(f"/api/layouts/{layout['id']}/track").json()
        self.assertTrue(made["chosen"])
        self.assertEqual(self.client.post(f"/api/layouts/{layout['id']}/track").json()["id"], made["id"])
        state = self.client.get("/api/state").json()
        track = next(t for t in state["tracks"] if t["id"] == made["id"])
        self.assertEqual((track["length_meters"], track["layout_id"], state["setup"]["track_id"]),
                         (10.19, layout["id"], made["id"]))
        self.assertEqual(len(track["path"]), 3)
        self.assertEqual(self.client.get("/api/layouts?filter=race").json()["items"][0]["track"]["id"], made["id"])

    def test_planner_page_gets_the_bridge(self):
        page = self.client.get("/planer/").text
        self.assertIn("Streckenplaner", page)
        self.assertIn('<script src="/planer-bridge.js"></script>', page)
        self.assertEqual(self.client.get("/planer/js/01-daten-und-zustand.js").status_code, 200)


class MigrationTest(unittest.TestCase):
    def test_old_database_gets_the_layout_column(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            path = Path(tmp) / "old.db"
            con = sqlite3.connect(path)
            con.execute("CREATE TABLE tracks (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, length_meters FLOAT, "
                        "layout_notes VARCHAR, sector_count INTEGER, archived BOOLEAN, created_at DATETIME)")
            con.commit()
            con.close()
            open_db(path)
            con = sqlite3.connect(path)
            columns = [row[1] for row in con.execute("PRAGMA table_info(tracks)")]
            con.close()
            self.assertIn("layout_id", columns)


class CalibrationTest(unittest.TestCase):
    def test_measures_both_cars_and_ignores_crashes(self):
        engine = Engine()
        cars = [{"controller": i, "car_id": i, "car": f"A{i}", "speed": 10, "brake": 7} for i in (1, 2)]
        engine.start_calibration({"id": 1, "name": "F"}, cars, 1, 3)
        ts = 0
        for address, base in ((0, 5000), (1, 5500)):
            engine.calibration_ready()
            self.assertEqual(engine.commands[-2:], [("setspeed", address, 10), ("setbrake", address, 7)])
            for ms in (0, base, base, 12000, base):
                ts += ms or 20000
                engine.on_data(Timer(1 - address, ts + 7, 1), ts / 1000)  # the other controller does not count
                engine.on_data(Timer(address, ts, 1), ts / 1000)
        self.assertIsNone(engine.calib)
        self.assertEqual([r["median_ms"] for r in engine.calib_runs], [5000, 5500])

    def test_suggestion_slows_the_fast_car_and_learns(self):
        def run(car, speed, ms):
            return {"car_id": car, "speed": speed, "brake": 7, "median_ms": ms, "spread_ms": 50,
                    "lap_count": 15}

        first = {c["car_id"]: c for c in suggest([run(1, 10, 5500), run(2, 10, 5000)], 10)}
        self.assertEqual(first[1]["suggested_speed"], 10)
        self.assertEqual(first[2]["suggested_speed"], 6)
        self.assertFalse(first[2]["step_measured"])
        # measured: 4 steps slower only cost 200 ms, so 50 ms per step is too weak
        second = {c["car_id"]: c for c in suggest([run(1, 10, 5500), run(2, 10, 5000), run(2, 6, 5400)], 10)}
        self.assertTrue(second[2]["step_measured"])
        self.assertEqual(second[2]["suggested_speed"], 5)


class VoiceTest(unittest.TestCase):
    def test_all_sentences_for_the_drivers_are_listed(self):
        lines = {"a": ["{name} führt", "{name} vor {other}"], "b": ["Noch {left}", "{name} {time}", "Los {track}"]}
        texts = all_texts(lines, ["A", "B"], ["Ring"])
        self.assertIn("A vor B", texts)
        self.assertIn("B führt", texts)
        self.assertIn("Noch 5", texts)
        self.assertIn("Los Ring", texts)
        self.assertFalse([t for t in texts if "{" in t])
        self.assertLess(texts.index("Los Ring"), texts.index("A vor B"))


def check(engine, address, ts, group=2):
    engine.on_data(Timer(address, ts, group), ts / 1000 + 2)


class CheckLaneTest(unittest.TestCase):
    """Check Lanes report their own sensor group: sector times, not laps."""

    def test_sector_times_and_fastest_sector(self):
        engine = running_race(target=10)
        cross(engine, 0, 1000)
        check(engine, 0, 3000)
        self.assertEqual(engine.entries[0]["laps"], [])  # a Check Lane is not a lap
        cross(engine, 0, 6000)
        lap = engine.entries[0]["laps"][0]
        self.assertEqual((lap["lap_time_ms"], lap["sector1_ms"], lap["sector2_ms"], lap["sector3_ms"]),
                         (5000, 2000, 3000, None))
        check(engine, 0, 7800)  # faster first sector than before
        self.assertEqual(engine.events[-1], {"kind": "sector_best", "driver": "F1", "sector": 1, "ms": 1800})
        race = engine.snapshot(9.0)["race"]
        self.assertEqual(race["sectors"], 2)
        row = race["entries"][0]
        self.assertEqual(row["sectors"], [{"ms": 1800, "now": True, "tag": "purple"},
                                          {"ms": 3000, "now": False, "tag": "purple"}])
        self.assertEqual((row["mark"], row["sector_avg"]), (1, [2000, 3000]))

    def test_order_comes_from_the_track_not_the_number(self):
        engine = running_race(target=10)
        cross(engine, 0, 1000)
        check(engine, 0, 2000, group=3)  # Check Lane 3 comes first on this track
        check(engine, 0, 4000, group=2)
        check(engine, 0, 4100, group=2)  # repeated: ignored
        cross(engine, 0, 7000)
        self.assertEqual(engine.check_order(), [3, 2])
        lap = engine.entries[0]["laps"][0]
        self.assertEqual((lap["sector1_ms"], lap["sector2_ms"], lap["sector3_ms"]), (1000, 2000, 3000))

    def test_missed_check_lane_leaves_its_sectors_empty(self):
        engine = running_race(target=10)
        cross(engine, 0, 1000)
        check(engine, 0, 3000)
        cross(engine, 0, 6000)
        cross(engine, 0, 11000)  # car put back behind the Check Lane
        lap = engine.entries[0]["laps"][1]
        self.assertEqual((lap["sector1_ms"], lap["sector2_ms"]), (None, None))

    def test_without_check_lane_no_sectors(self):
        engine = running_race(target=10)
        cross(engine, 0, 1000)
        cross(engine, 0, 6000)
        race = engine.snapshot(9.0)["race"]
        self.assertEqual((race["sectors"], race["entries"][0]["sectors"]), (0, []))


class SimTest(unittest.TestCase):
    def test_sim_drives_a_full_race(self):
        now = [0.0]
        sim = SimCU(clock=lambda: now[0], rng=random.Random(1))
        sim.set_grid({0: 1, 1: 2})
        engine = Engine()
        engine.start_race({"track_id": 1, "track_name": "T", "mode": "laps", "target": 8,
                           "fuel_enabled": True, "timeout_factor": 1.6}, [entry(1), entry(2)])
        while engine.phase != "finished" and now[0] < 300:
            now[0] += 0.02
            engine.on_data(sim.poll(), now[0])
            while engine.commands:
                name, *args = engine.commands.pop(0)
                getattr(sim, name)(*args)
        self.assertEqual(engine.phase, "finished")
        self.assertEqual(engine.result["entries"][0]["total_laps"], 8)
        laps = engine.result["entries"][0]["laps"]
        self.assertTrue(all(lap["sector1_ms"] and lap["sector2_ms"] for lap in laps[1:]))


if __name__ == "__main__":
    unittest.main()


class FalseStartTest(unittest.TestCase):
    def counting_down(self):
        engine = Engine()
        engine.start_race({"track_id": 1, "track_name": "T", "mode": "laps", "target": 3,
                           "fuel_enabled": False, "timeout_factor": 1.6}, [entry(1), entry(2)])
        engine.on_data(status(1), 0.0)
        engine.on_data(status(3), 1.0)
        self.assertEqual(engine.phase, "countdown")
        return engine

    def test_new_countdown_30_seconds_after_a_false_start(self):
        engine = self.counting_down()
        engine.on_data(status(8), 2.0)
        self.assertEqual(engine.phase, "false_start")
        self.assertEqual(engine.snapshot(12.0)["restart_in"], 20)
        self.assertIn("false_start", [e["kind"] for e in engine.events])
        engine.commands.clear()
        engine.on_data(status(8), 31.0)
        self.assertEqual(engine.phase, "false_start")
        engine.on_data(status(8), 32.0)
        self.assertEqual(engine.phase, "arming")
        engine.on_data(status(8), 32.1)
        self.assertEqual(engine.commands, [("reset",), ("start",)])  # START clears the false start
        engine.on_data(status(1), 32.5)
        engine.on_data(status(1), 34.0)
        engine.on_data(status(2), 34.2)
        self.assertEqual(engine.phase, "countdown")
        engine.on_data(status(0), 39.0)
        self.assertEqual(engine.phase, "running")
        self.assertEqual(len(engine.entries), 2)

    def test_restart_at_once(self):
        engine = self.counting_down()
        engine.on_data(status(9), 2.0)
        engine.restart_now()
        self.assertEqual(engine.phase, "arming")
        self.assertTrue(engine.busy)

    def test_simulation_jumps_and_recovers(self):
        clock = [0.0]
        cu = SimCU(clock=lambda: clock[0])
        cu.start()
        cu.start()
        clock[0] = 1.5
        self.assertEqual(cu.poll().start, 3)
        cu.false_start()
        self.assertEqual(cu.poll().start, 8)
        cu.start()
        self.assertEqual(cu.poll().start, 1)


class CarControllerTest(unittest.TestCase):
    """Each car is coded to one controller; its colour shows in the race."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.app = create_app(Path(self.tmp.name), ROOT / "frontend", demo=True)
        self.client = TestClient(self.app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        self.hub = self.app.state.hub

    def car(self, **values):
        body = {"name": "GT40", "brand": "Ford", **values}
        response = self.client.post("/api/cars", json=body)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["id"]

    def test_one_car_per_controller_and_its_colour_in_the_grid(self):
        ford = self.car(controller=1, color="#ffc533")
        cars = {c["id"]: c for c in self.client.get("/api/state").json()["cars"]}
        self.assertEqual(cars[ford]["controller"], 1)
        porsche = next(c for c in cars.values() if c["brand"] == "Porsche")
        self.assertIsNone(porsche["controller"])  # had R1 from the seed, the Ford took it
        grid = {e["controller"]: e for e in self.hub.grid()}
        self.assertEqual((grid[1]["car_id"], grid[1]["color"]), (ford, "#ffc533"))
        self.assertEqual(grid[2]["color"], "#e10600")

    def test_values_for_all_cars(self):
        response = self.client.post("/api/cars/apply-all", json={"default_speed": 9, "default_fuel": 12})
        self.assertEqual(response.status_code, 200, response.text)
        cars = self.client.get("/api/state").json()["cars"]
        self.assertEqual({(c["default_speed"], c["default_brake"], c["default_fuel"]) for c in cars}, {(9, 7, 12)})
        self.assertEqual(self.client.post("/api/cars/apply-all", json={}).status_code, 400)

    def test_calibration_without_runs_is_refused(self):
        self.assertEqual(self.client.post("/api/calibration/apply-latest", json={}).status_code, 400)

    def test_latest_calibration_goes_into_the_cars(self):
        from backend.db import CalibrationRun
        with self.hub.Session.begin() as s:
            for car_id, ms in ((1, 6500), (2, 7000)):
                s.add(CalibrationRun(car_id=car_id, driver_id=1, track_id=1, speed=10, brake=7,
                                     median_ms=ms, spread_ms=50, lap_count=10, laps=[ms] * 10))
        response = self.client.post("/api/calibration/apply-latest", json={})
        self.assertEqual(response.status_code, 200, response.text)
        speeds = {int(k): v for k, v in response.json()["speeds"].items()}
        self.assertLess(speeds[1], speeds[2])  # the faster car is slowed down
        cars = {c["id"]: c for c in self.client.get("/api/state").json()["cars"]}
        self.assertEqual(cars[1]["default_speed"], speeds[1])

    def test_controller_assignment(self):
        cars = lambda: {c["id"]: c["controller"] for c in self.client.get("/api/state").json()["cars"]}
        before = cars()
        self.assertEqual(before[1], 1)
        # car 1 moves to controller 4, controller 1 is free afterwards
        self.assertEqual(self.client.put("/api/controllers/4", json={"car_id": 1}).status_code, 200)
        self.assertEqual(cars()[1], 4)
        self.assertNotIn(1, cars().values())
        # car 2 takes controller 4: car 1 loses it
        self.client.put("/api/controllers/4", json={"car_id": 2})
        self.assertEqual((cars()[1], cars()[2]), (None, 4))
        self.client.put("/api/controllers/4", json={"car_id": None})
        self.assertIsNone(cars()[2])
        self.assertEqual(self.client.put("/api/controllers/7", json={"car_id": 1}).status_code, 404)
        # calibration needs a fixed car on every chosen controller
        response = self.client.post("/api/calibration/start", json={
            "driver_id": 1, "controllers": [3, 4], "track_id": 1, "laps": 3})
        self.assertEqual(response.status_code, 400)
        self.assertIn("Regler 4", response.text)

    def test_old_database_takes_controllers_from_the_setup(self):
        path = Path(self.tmp.name) / "old" / "carrera.db"
        open_db(path)
        con = sqlite3.connect(path)
        con.execute("ALTER TABLE cars DROP COLUMN controller")
        con.execute("ALTER TABLE cars DROP COLUMN color")
        con.execute("UPDATE cars SET brand = 'Lola', name = 'T70 grün' WHERE id = 2")
        con.commit()
        con.close()
        open_db(path)
        con = sqlite3.connect(path)
        cars = {r[0]: r[1:] for r in con.execute("SELECT id, controller, color FROM cars")}
        con.close()
        self.assertEqual(cars[1], (1, "#1f6fff"))
        self.assertEqual(cars[2], (2, "#22c55e"))
        self.assertEqual(cars[3], (3, "#999999"))


class VideoTest(unittest.TestCase):
    """Recordings arrive in pieces, can be played with seeking and deleted."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.client = TestClient(create_app(Path(self.tmp.name), ROOT / "frontend", demo=True))
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def test_record_in_pieces_play_and_delete(self):
        made = self.client.post("/api/videos", json={"kind": "race", "race_started": "2026-12-14T18:00:00",
                                                     "mime": "video/webm;codecs=vp9", "title": "Rennen"})
        self.assertEqual(made.status_code, 200, made.text)
        video = made.json()
        self.assertTrue(video["file"].endswith("_race.webm"))
        self.assertEqual(self.client.get("/api/videos").json(), [])  # empty files are not listed
        for part in (b"abc", b"defgh"):
            self.assertEqual(self.client.post(f"/api/videos/{video['id']}/chunk", content=part).status_code, 200)
        done = self.client.post(f"/api/videos/{video['id']}/done", json={"duration_ms": 1234}).json()
        self.assertEqual((done["size"], done["duration_ms"], done["done"]), (8, 1234, True))
        self.assertEqual(self.client.post(f"/api/videos/{video['id']}/chunk", content=b"x").status_code, 409)
        listed = self.client.get("/api/videos", params={"race_started": "2026-12-14T18:00:00"}).json()
        self.assertEqual([v["id"] for v in listed], [video["id"]])
        whole = self.client.get(f"/api/videos/{video['id']}/file")
        self.assertEqual((whole.content, whole.headers["content-type"]), (b"abcdefgh", "video/webm"))
        part = self.client.get(f"/api/videos/{video['id']}/file", headers={"Range": "bytes=3-5"})
        self.assertEqual((part.status_code, part.content), (206, b"def"))
        self.assertEqual(self.client.delete(f"/api/videos/{video['id']}").status_code, 200)
        self.assertFalse(any((Path(self.tmp.name) / "videos").iterdir()))
        self.assertEqual(self.client.get(f"/api/videos/{video['id']}/file").status_code, 404)

    def test_only_video_types(self):
        bad = self.client.post("/api/videos", json={"kind": "race", "mime": "text/html"})
        self.assertEqual(bad.status_code, 422)


class CameraEventTest(unittest.TestCase):
    def test_crash_names_controller_and_lap_and_race_has_a_key(self):
        engine = running_race()
        engine.report_crash(2)
        crash = next(e for e in engine.events if e["kind"] == "crash")
        self.assertEqual((crash["controller"], crash["lap"]), (2, 1))
        self.assertTrue(engine.snapshot(3.0)["race"]["started_at"].startswith("20"))


class PartsTest(unittest.TestCase):
    """The inventory of track pieces: the set as a base, own pieces on top, the planner's totals."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(self.tmp.cleanup)
        self.client = TestClient(create_app(Path(self.tmp.name), ROOT / "frontend", demo=True))
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def test_catalogue_matches_the_planner(self):
        """backend/parts.py copies the planner's TYPES: ids, article numbers, sizes and set counts."""
        from backend.parts import PLAN_TYPES
        source = (ROOT / "streckenplaner/web/js/01-daten-und-zustand.js").read_text(encoding="utf-8")
        import re
        blocks = re.findall(r"\{\s*id: '(\w+)'(.*?)\}", source.split("const CAT_INFO")[0], re.S)
        planner = {}
        for type_id, body in blocks:
            fields = dict(re.findall(r"(\w+): '?([\w.]+)'?", body))
            planner[type_id] = fields
        self.assertEqual(set(planner), {t["id"] for t in PLAN_TYPES})
        for t in PLAN_TYPES:
            p = planner[t["id"]]
            self.assertEqual((p["art"], int(p["def"])), (t["art"], t["default"]), t["id"])
            for key in ("len", "r", "ang"):
                if key in p and key in t:
                    self.assertAlmostEqual(float(p[key]), t[key], msg=t["id"])

    def test_set_is_the_base_and_own_pieces_add_up(self):
        data = self.client.get("/api/parts").json()
        self.assertFalse(data["synced"])
        self.assertEqual((data["totals"]["c2"], data["totals"]["std"], len(data["parts"])), (24, 13, 17))
        c2 = next(p for p in data["parts"] if p["plan_type"] == "c2")
        self.assertTrue(c2["builtin"])
        made = self.client.post("/api/parts", json={"art": "20572", "name": "Kurve 2/30° vom Flohmarkt",
                                                    "plan_type": "c2", "count": 6}).json()
        extra = self.client.post("/api/parts", json={"art": "30356", "name": "Pit Lane", "count": 1}).json()
        data = self.client.get("/api/parts").json()
        self.assertEqual(data["totals"]["c2"], 30)
        self.assertEqual(sum(data["totals"].values()), 13 + 1 + 2 + 1 + 1 + 1 + 2 + 30)  # Pit Lane counts nowhere
        # the planner says 28 curves: the set's row takes the difference, own pieces stay
        self.client.post("/api/parts/planner-counts", json={"counts": {"c2": 28, "cu": 1, "nope": 3}})
        data = self.client.get("/api/parts").json()
        self.assertTrue(data["synced"])
        rows = {p["id"]: p for p in data["parts"]}
        self.assertEqual((rows[c2["id"]]["count"], rows[made["id"]]["count"], data["totals"]["c2"]), (22, 6, 28))
        self.assertEqual(self.client.patch(f"/api/parts/{made['id']}", json={"count": 2}).json()["count"], 2)
        # the planner's first list is the set alone: own pieces come on top
        self.client.post("/api/parts/planner-counts", json={"counts": {"c2": 20}, "as_set": True})
        self.assertEqual(self.client.get("/api/parts").json()["totals"]["c2"], 22)
        # the set's rows keep their planner type and cannot be deleted; own ones can
        kept = self.client.put(f"/api/parts/{c2['id']}", json={"art": "20572", "name": "Kurve 2", "plan_type": "",
                                                                "count": 3}).json()
        self.assertEqual((kept["plan_type"], kept["count"], kept["name"]), ("c2", 3, "Kurve 2"))
        self.assertEqual(self.client.delete(f"/api/parts/{c2['id']}").status_code, 409)
        self.assertEqual(self.client.delete(f"/api/parts/{extra['id']}").status_code, 200)
        self.assertEqual(self.client.post("/api/parts", json={"art": "1", "name": "x", "plan_type": "c9"}).status_code, 422)
        self.assertEqual(self.client.post("/api/parts", json={"art": "", "name": "x"}).status_code, 422)

    def test_photo_upload_replace_and_remove(self):
        part = self.client.get("/api/parts").json()["parts"][0]
        bad = self.client.post(f"/api/parts/{part['id']}/image", content=b"x", headers={"Content-Type": "text/plain"})
        self.assertEqual(bad.status_code, 415)
        first = self.client.post(f"/api/parts/{part['id']}/image", content=b"\xff\xd8jpeg",
                                 headers={"Content-Type": "image/jpeg"}).json()
        self.assertTrue(first["image_url"])
        self.assertEqual(self.client.get(first["image_url"]).content, b"\xff\xd8jpeg")
        second = self.client.post(f"/api/parts/{part['id']}/image", content=b"\x89PNG",
                                  headers={"Content-Type": "image/png"}).json()
        self.assertEqual(len(list((Path(self.tmp.name) / "parts").iterdir())), 1)  # the old photo is gone
        self.assertEqual(self.client.get(second["image_url"]).headers["content-type"], "image/png")
        gone = self.client.delete(f"/api/parts/{part['id']}/image").json()
        self.assertEqual(gone["image_url"], "")
        self.assertEqual(self.client.get(f"/api/parts/{part['id']}/image").status_code, 404)

    def test_existing_database_gets_the_set_once(self):
        path = Path(self.tmp.name) / "db.sqlite"
        open_db(path)
        open_db(path)
        with sqlite3.connect(path) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM track_parts").fetchone()[0], 17)


class StaticCacheTest(unittest.TestCase):
    def test_pages_and_scripts_are_checked_again(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            with TestClient(create_app(Path(tmp), ROOT / "frontend", demo=True)) as client:
                for path in ("/", "/app.js", "/parts.js", "/planer/"):
                    self.assertEqual(client.get(path).headers.get("cache-control"), "no-cache", path)


class BackupTest(unittest.TestCase):
    """The real database is copied once a day before the app opens it; old copies go."""

    def test_daily_copy_before_opening(self):
        from backend.db import backup_db, open_db
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            path = Path(tmp) / "carrera.db"
            self.assertIsNone(backup_db(path))  # nothing there yet
            open_db(path)
            folder = Path(tmp) / "backups"
            folder.mkdir()
            for day in range(1, 20):  # older copies
                (folder / f"carrera_2026-01-{day:02d}.db").write_bytes(b"x")
            copy = backup_db(path, keep=5)
            self.assertTrue(copy.name.startswith("carrera_20"))
            con = sqlite3.connect(copy)
            self.assertIn("cars", [r[0] for r in con.execute("SELECT name FROM sqlite_master")])
            con.close()
            self.assertEqual(len(list(folder.glob("carrera_*.db"))), 5)
            self.assertIn(copy, list(folder.glob("*.db")))
            before = copy.stat().st_mtime_ns
            self.assertEqual(backup_db(path, keep=5), copy)  # same day: kept as it is
            self.assertEqual(copy.stat().st_mtime_ns, before)


class ElevenVoiceTest(unittest.TestCase):
    """Prepared ElevenLabs clips are played from the cache; anything else goes to the fallback voice."""

    def test_prepared_clip_or_fallback(self):
        import asyncio
        from backend.voice import FALLBACK, Voice
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            voice = Voice(Path(tmp))
            voice.cache.mkdir(parents=True)
            eleven = "eleven:jAAA0nLBuXh6ITsREfNl"
            # speed and pitch do not change the file of a prepared voice
            self.assertEqual(voice.path("Los!", eleven, 18, 12), voice.path("Los!", eleven, 0, 0))
            voice.path("Los!", eleven, 0, 0).write_bytes(b"eleven")
            voice.path("Neu!", *FALLBACK).write_bytes(b"jonas")
            speak = lambda text: asyncio.run(voice.speak(text, eleven, 18, 12)).read_bytes()
            self.assertEqual(speak("Los!"), b"eleven")
            self.assertEqual(speak("Neu!"), b"jonas")
