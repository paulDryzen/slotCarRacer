"""FastAPI app: REST for setup and master data, WebSocket for the live state."""

import asyncio
import contextlib
import json
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import select

from . import stats, tuning
from .db import (CalibrationRun, Car, Driver, Incident, Lap, Race, RaceEntry, Setting, Track,
                 open_db, row)
from .engine import Engine
from .hardware import Bahn
from .voice import VOICES, Commentary, Voice


class DriverIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    nickname: str = Field("", max_length=40)
    avatar_color: str = Field("#e10600", pattern=r"^#[0-9a-fA-F]{6}$")


class CarIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    brand: str = Field("", max_length=40)
    car_number: str = Field("", max_length=8)
    default_speed: int = Field(10, ge=1, le=15)
    default_brake: int = Field(7, ge=1, le=15)
    default_fuel: int = Field(7, ge=1, le=15)
    image_url: str = Field("", max_length=500)


class TrackIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    length_meters: float = Field(0, ge=0)
    layout_notes: str = Field("", max_length=500)
    sector_count: int = Field(1, ge=1, le=3)


class Slot(BaseModel):
    controller: int = Field(ge=1, le=6)
    enabled: bool
    driver_id: int | None = None
    car_id: int | None = None


class SetupIn(BaseModel):
    slots: list[Slot] = Field(min_length=6, max_length=6)
    track_id: int | None = None
    mode: Literal["laps", "time"]
    target: int = Field(ge=1, le=36000)
    fuel_enabled: bool
    timeout_factor: float = Field(ge=1.1, le=5)
    tune_max: int = Field(ge=5, le=15)


class CalibrationIn(BaseModel):
    driver_id: int
    controller: int = Field(ge=1, le=6)
    car_ids: list[int] = Field(min_length=1)
    track_id: int
    laps: int = Field(15, ge=3, le=100)
    speed: int | None = Field(None, ge=1, le=15)  # None: each car's stored speed


class ApplyIn(BaseModel):
    speeds: dict[int, int]


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    # set only for trying out unsaved settings
    voice: str | None = None
    rate: int | None = Field(None, ge=-50, le=100)
    pitch: int | None = Field(None, ge=-50, le=50)


class Hub:
    """Owns the engine, the CU connection and the connected browsers."""

    def __init__(self, data_dir: Path, demo: bool, address: str | None, prepare_voice: bool):
        self.Session = open_db(data_dir / ("demo.db" if demo else "carrera.db"))
        self.engine = Engine()
        self.bahn = Bahn(demo, address)
        self.voice = Voice(data_dir)
        self.prepare_voice = prepare_voice  # off in tests: it calls the online service
        self.prepared_for = None
        self.sockets: set[WebSocket] = set()
        self.sent = {}  # controller -> values last sent to the CU
        self.meta = {}
        self.refresh()

    def refresh(self):
        """Reload everything that only changes through user actions."""
        with self.Session() as s:
            def active(model):
                return [row(x) for x in s.scalars(select(model).where(~model.archived).order_by(model.id))]

            setup = s.get(Setting, "setup").value
            self.meta = {
                "setup": setup, "drivers": active(Driver), "cars": active(Car), "tracks": active(Track),
                "record": stats.track_record(s, setup["track_id"]) if setup["track_id"] else None,
            }
        self.engine.dirty = True
        self.prepare_clips()

    def prepare_clips(self, force: bool = False):
        """Prepare sentences for the drivers in the slots, whenever that set changes."""
        if not self.prepare_voice or not self.meta:
            return
        try:
            asyncio.get_running_loop()
        except RuntimeError:  # before the server runs; lifespan calls again
            return
        names = []
        for slot in self.meta["setup"]["slots"]:
            if not slot["enabled"]:
                continue
            driver = self.find("drivers", slot["driver_id"])
            names.append((driver["nickname"] or driver["name"]) if driver else f"Gast {slot['controller']}")
        tracks = [t["name"] for t in self.meta["tracks"] if t["id"] == self.meta["setup"]["track_id"]]
        key = (tuple(names), tuple(tracks))
        if force or key != self.prepared_for:
            self.prepared_for = key
            self.voice.prepare(names, tracks)

    def find(self, kind: str, item_id):
        return next((x for x in self.meta[kind] if x["id"] == item_id), None)

    def state(self) -> str:
        return json.dumps({
            "type": "state",
            "link": {"demo": self.bahn.demo, "connected": self.bahn.connected, "error": self.bahn.error},
            "sent": self.sent, **self.meta, **self.engine.snapshot(time.monotonic()),
        })

    def on_link(self):
        self.sent = {}
        self.engine.dirty = True

    async def broadcast(self, message: str):
        for socket in list(self.sockets):
            try:
                await asyncio.wait_for(socket.send_text(message), 1)
            except Exception:
                self.sockets.discard(socket)

    def on_data(self, data):
        self.engine.on_data(data, time.monotonic())
        self.persist()

    def persist(self):
        """Save right away, so nobody sees "finished" before it is in the database."""
        engine = self.engine
        if engine.result:
            result, engine.result = engine.result, None
            self.save_race(result)
            self.refresh()
        if engine.calib_runs:
            runs, engine.calib_runs = engine.calib_runs, []
            with self.Session.begin() as s:
                s.add_all(CalibrationRun(**run) for run in runs)
            engine.emit("calibration_saved")

    async def flush(self):
        """Carry out what the engine queued: CU commands, saving, events."""
        engine = self.engine
        self.persist()
        while engine.commands:
            name, *args = engine.commands.pop(0)
            ok = await self.bahn.command(name, *args)
            if ok and name in ("setspeed", "setbrake"):
                self.sent.setdefault(args[0] + 1, {})[name[3:]] = args[1]
        if not engine.calib and engine.race is None:
            self.bahn.set_grid({})
        events, engine.events = engine.events, []
        for event in events:
            await self.broadcast(json.dumps({"type": "event", **event}))

    async def ticker(self):
        last = 0.0
        while True:
            now = time.monotonic()
            self.engine.tick(now)
            await self.flush()
            if self.engine.dirty or (self.engine.busy and now - last > 0.5):
                self.engine.dirty, last = False, now
                await self.broadcast(self.state())
            await asyncio.sleep(0.05)

    def save_race(self, result: dict):
        with self.Session.begin() as s:
            race = Race(**{k: result[k] for k in (
                "track_id", "fuel_enabled", "started_at", "ended_at", "winner_driver_id")},
                race_mode=result["mode"], target_value=result["target"])
            s.add(race)
            s.flush()
            for data in result["entries"]:
                entry = RaceEntry(race_id=race.id, **{k: v for k, v in data.items()
                                  if k not in ("name", "car", "laps", "incidents")})
                s.add(entry)
                s.flush()
                s.add_all(Lap(race_entry_id=entry.id, **lap) for lap in data["laps"])
                s.add_all(Incident(race_entry_id=entry.id, **i) for i in data["incidents"])

    def grid(self) -> list[dict]:
        """Active slots resolved to drivers and cars."""
        entries, seen_cars, seen_drivers = [], set(), set()
        for slot in self.meta["setup"]["slots"]:
            if not slot["enabled"]:
                continue
            car = self.find("cars", slot["car_id"])
            driver = self.find("drivers", slot["driver_id"])
            number = slot["controller"]
            if not car:
                raise HTTPException(400, f"Regler {number}: kein Auto gewählt")
            if car["id"] in seen_cars or (driver and driver["id"] in seen_drivers):
                raise HTTPException(400, f"Regler {number}: Auto oder Fahrer doppelt vergeben")
            seen_cars.add(car["id"])
            if driver:
                seen_drivers.add(driver["id"])
            entries.append({
                "controller": number, "driver_id": driver and driver["id"], "car_id": car["id"],
                "name": driver["name"] if driver else f"Gast {number}",
                "say": (driver["nickname"] or driver["name"]) if driver else f"Gast {number}",
                "color": driver["avatar_color"] if driver else "#999999",
                "car": f"{car['brand']} {car['name']}".strip(),
                "speed": car["default_speed"], "brake": car["default_brake"], "fuel": car["default_fuel"],
            })
        if not entries:
            raise HTTPException(400, "Kein Regler aktiv")
        return entries

    def queue_settings(self, entries: list[dict], with_fuel: bool):
        for e in entries:
            address = e["controller"] - 1
            self.engine.commands.append(("setspeed", address, e["speed"]))
            self.engine.commands.append(("setbrake", address, e["brake"]))
            if with_fuel:
                self.engine.commands.append(("setfuel", address, e["fuel"]))

    def require_link(self):
        if not self.bahn.connected:
            raise HTTPException(409, "Bahn nicht verbunden")


def create_app(data_dir: Path, frontend_dir: Path, demo: bool, address: str | None = None,
               prepare_voice: bool = False) -> FastAPI:
    hub = Hub(data_dir, demo, address, prepare_voice)

    @contextlib.asynccontextmanager
    async def lifespan(_):
        tasks = [
            asyncio.create_task(hub.bahn.run(hub.on_data, hub.on_link)),
            asyncio.create_task(hub.ticker()),
        ]
        hub.prepare_clips()
        yield
        if hub.voice.task:
            tasks.append(hub.voice.task)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    app = FastAPI(title="Slotcar Manager", lifespan=lifespan)
    app.state.hub = hub
    app.state.quit = lambda: None  # main.py plugs in the server shutdown

    @app.middleware("http")
    async def same_origin(request: Request, call_next):
        """No login here, so at least refuse writes coming from other web pages."""
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin:
            if origin.split("//", 1)[-1] != request.headers.get("host"):
                return JSONResponse({"detail": "Fremde Herkunft"}, status_code=403)
        return await call_next(request)

    @app.exception_handler(ValueError)
    async def value_error(_, exc):
        return JSONResponse({"detail": str(exc)}, status_code=400)

    @app.websocket("/ws")
    async def ws(socket: WebSocket):
        await socket.accept()
        await socket.send_text(hub.state())
        hub.sockets.add(socket)
        try:
            while True:
                await socket.receive_text()
        except WebSocketDisconnect:
            hub.sockets.discard(socket)

    @app.post("/api/quit")
    async def quit_app(request: Request):
        # only from this PC: a tablet could not start the app again
        if request.client.host not in ("127.0.0.1", "::1"):
            raise HTTPException(403, "Beenden geht nur am PC")
        app.state.quit()
        return {}

    @app.get("/api/state")
    async def state():
        return Response(hub.state(), media_type="application/json")

    # ---- master data ----

    def crud(path: str, model, schema):
        def existing(s, item_id):
            item = s.get(model, item_id)
            if not item or item.archived:
                raise HTTPException(404, "Nicht gefunden")
            return item

        async def create(data: schema):
            with hub.Session.begin() as s:
                item = model(**data.model_dump())
                s.add(item)
                s.flush()
                new_id = item.id
            hub.refresh()
            return {"id": new_id}

        async def update(item_id: int, data: schema):
            with hub.Session.begin() as s:
                item = existing(s, item_id)
                for key, value in data.model_dump().items():
                    setattr(item, key, value)
            hub.refresh()
            return {"id": item_id}

        async def delete(item_id: int):
            # Archive instead of delete, so old races keep their names.
            if hub.engine.busy:
                raise HTTPException(409, "Erst Rennen oder Kalibrierung beenden")
            with hub.Session.begin() as s:
                existing(s, item_id).archived = True
            hub.refresh()
            return {"id": item_id}

        app.post(f"/api/{path}")(create)
        app.put(f"/api/{path}/{{item_id}}")(update)
        app.delete(f"/api/{path}/{{item_id}}")(delete)

    crud("drivers", Driver, DriverIn)
    crud("cars", Car, CarIn)
    crud("tracks", Track, TrackIn)

    @app.put("/api/setup")
    async def put_setup(data: SetupIn):
        with hub.Session.begin() as s:
            s.get(Setting, "setup").value = data.model_dump()
        hub.refresh()
        return {}

    # ---- race ----

    @app.post("/api/apply-settings")
    async def apply_settings():
        hub.require_link()
        if hub.engine.calib:
            raise HTTPException(409, "Kalibrierung läuft")
        hub.queue_settings(hub.grid(), hub.meta["setup"]["fuel_enabled"])
        await hub.flush()
        hub.engine.dirty = True
        return {}

    @app.post("/api/race/start")
    async def race_start():
        hub.require_link()
        setup = hub.meta["setup"]
        track = hub.find("tracks", setup["track_id"])
        if not track:
            raise HTTPException(400, "Keine Strecke gewählt")
        entries = hub.grid()
        hub.engine.start_race(
            {**{k: setup[k] for k in ("mode", "target", "fuel_enabled", "timeout_factor")},
             "track_id": track["id"], "track_name": track["name"]},
            entries,
        )
        hub.queue_settings(entries, setup["fuel_enabled"])
        hub.bahn.set_grid({e["controller"] - 1: e["car_id"] for e in entries})
        await hub.flush()
        return {}

    @app.post("/api/race/finish")
    async def race_finish():
        hub.engine.finish_race(time.monotonic())
        await hub.flush()
        return {}

    @app.post("/api/race/abort")
    async def race_abort():
        hub.engine.abort_race()
        await hub.flush()
        return {}

    @app.post("/api/race/start-button")
    async def start_button():
        hub.require_link()
        hub.engine.press_start()
        await hub.flush()
        return {}

    @app.post("/api/race/crash/{controller}")
    async def crash(controller: int):
        hub.engine.report_crash(controller)
        await hub.flush()
        return {}

    # ---- calibration ----

    @app.post("/api/calibration/start")
    async def calibration_start(data: CalibrationIn):
        hub.require_link()
        driver = hub.find("drivers", data.driver_id)
        if not driver or not hub.find("tracks", data.track_id):
            raise HTTPException(400, "Fahrer oder Strecke fehlt")
        cars = []
        for car_id in data.car_ids:
            car = hub.find("cars", car_id)
            if not car:
                raise HTTPException(400, "Auto nicht gefunden")
            cars.append({
                "car_id": car_id, "car": f"{car['brand']} {car['name']}".strip(),
                "speed": data.speed or car["default_speed"], "brake": car["default_brake"],
            })
        hub.engine.start_calibration(
            {"id": driver["id"], "name": driver["name"]}, data.controller, cars, data.track_id, data.laps)
        await hub.flush()
        return {}

    @app.post("/api/calibration/ready")
    async def calibration_ready():
        hub.require_link()
        c = hub.engine.calib
        if c and c["state"] == "waiting":
            hub.bahn.set_grid({c["controller"] - 1: c["cars"][c["index"]]["car_id"]})
            hub.engine.calibration_ready()
        await hub.flush()
        return {}

    @app.post("/api/calibration/done")
    async def calibration_done():
        hub.engine.calibration_done()
        await hub.flush()
        return {}

    @app.post("/api/calibration/cancel")
    async def calibration_cancel():
        hub.engine.cancel_calibration()
        await hub.flush()
        return {}

    @app.get("/api/calibration/suggestion")
    async def suggestion(track_id: int):
        """Based on the driver who calibrated last on this track."""
        car_ids = {c["id"] for c in hub.meta["cars"]}
        with hub.Session() as s:
            query = select(CalibrationRun).where(CalibrationRun.track_id == track_id).order_by(CalibrationRun.id)
            runs = [row(r) for r in s.scalars(query) if r.car_id in car_ids]
        if not runs:
            return {"driver_id": None, "cars": [], "runs": []}
        driver_id = runs[-1]["driver_id"]
        runs = [r for r in runs if r["driver_id"] == driver_id]
        return {"driver_id": driver_id, "cars": tuning.suggest(runs, hub.meta["setup"]["tune_max"]),
                "runs": runs}

    @app.post("/api/calibration/apply")
    async def apply_suggestion(data: ApplyIn):
        if any(not 1 <= v <= 15 for v in data.speeds.values()):
            raise HTTPException(400, "Speed außerhalb 1–15")
        with hub.Session.begin() as s:
            for car_id, speed in data.speeds.items():
                car = s.get(Car, car_id)
                if car:
                    car.default_speed = speed
        hub.refresh()
        return {}

    # ---- commentator ----

    def commentary_payload(config: Commentary):
        return {**config.model_dump(), "voices": VOICES}

    @app.get("/api/commentary")
    async def get_commentary():
        return commentary_payload(hub.voice.load())

    @app.put("/api/commentary")
    async def put_commentary(data: Commentary):
        hub.voice.save(data)
        hub.prepare_clips(force=True)
        await hub.broadcast(json.dumps({"type": "event", "kind": "commentary_changed"}))
        return commentary_payload(data)

    @app.delete("/api/commentary")
    async def reset_commentary():
        hub.voice.file.unlink(missing_ok=True)
        hub.prepare_clips(force=True)
        await hub.broadcast(json.dumps({"type": "event", "kind": "commentary_changed"}))
        return commentary_payload(Commentary())

    @app.get("/api/voice-status")
    async def voice_status():
        return hub.voice.status()

    @app.post("/api/voice-prepare")
    async def voice_prepare():
        hub.prepare_clips(force=True)
        return hub.voice.status()

    @app.post("/api/speak")
    async def speak(data: SpeakIn):
        config = hub.voice.load()
        voice = data.voice or config.voice
        if voice not in VOICES or voice == "browser":
            raise HTTPException(400, "Keine Online-Stimme")
        try:
            path = await hub.voice.speak(
                data.text, voice, config.rate if data.rate is None else data.rate,
                config.pitch if data.pitch is None else data.pitch)
        except Exception as exc:  # offline or the service changed: the browser voice takes over
            raise HTTPException(502, f"Sprachdienst nicht erreichbar: {exc}") from exc
        return FileResponse(path, media_type="audio/mpeg")

    # ---- statistics ----

    @app.get("/api/stats")
    async def get_stats():
        with hub.Session() as s:
            return stats.overview(s)

    @app.get("/api/races")
    async def races():
        with hub.Session() as s:
            return stats.race_list(s)

    @app.get("/api/races/{race_id}")
    async def race(race_id: int, format: Literal["json", "csv"] = "json", download: bool = False):
        with hub.Session() as s:
            detail = stats.race_detail(s, race_id)
        if not detail:
            raise HTTPException(404, "Rennen nicht gefunden")
        headers = {}
        if download or format == "csv":
            headers["Content-Disposition"] = f'attachment; filename="rennen-{race_id}.{format}"'
        if format == "csv":
            return Response("﻿" + stats.race_csv(detail), media_type="text/csv; charset=utf-8",
                            headers=headers)
        return JSONResponse(detail, headers=headers)

    (data_dir / "autos").mkdir(parents=True, exist_ok=True)
    app.mount("/autos", StaticFiles(directory=data_dir / "autos"), name="autos")
    app.mount("/", StaticFiles(directory=frontend_dir, html=True), name="frontend")
    return app
