"""FastAPI app: REST for setup and master data, WebSocket for the live state."""

import asyncio
import base64
import contextlib
import json
import time
from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import false, func, select

from . import parts as catalogue
from . import stats, tuning
from .db import (CalibrationRun, Car, Driver, Incident, Lap, Layout, Race, RaceEntry, Setting,
                 Track, TrackPart, Video, open_db, row)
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
    controller: int | None = Field(None, ge=1, le=6)
    color: str = Field("#999999", pattern=r"^#[0-9a-fA-F]{6}$")


class AllCarsIn(BaseModel):
    """Values for every car at once; left out = unchanged."""
    default_speed: int | None = Field(None, ge=1, le=15)
    default_brake: int | None = Field(None, ge=1, le=15)
    default_fuel: int | None = Field(None, ge=1, le=15)


class PartIn(BaseModel):
    art: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=80)
    plan_type: str = Field("", max_length=20)
    count: int = Field(0, ge=0, le=999)
    note: str = Field("", max_length=200)


class PartCount(BaseModel):
    count: int = Field(ge=0, le=999)


class PlannerCounts(BaseModel):
    """The planner's parts list: what it shows per piece type.
    as_set: the counts are the set's pieces alone (the planner's own list before the inventory existed)."""
    counts: dict[str, int]
    as_set: bool = False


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
    mode: Literal["laps", "time", "forgive"]
    target: int = Field(ge=1, le=36000)
    fuel_enabled: bool
    timeout_factor: float = Field(ge=1.1, le=5)
    tune_max: int = Field(ge=5, le=15)


class ControllerIn(BaseModel):
    car_id: int | None = None


class CalibrationIn(BaseModel):
    driver_id: int
    controllers: list[int] = Field(min_length=1, max_length=6)  # measured in this order, each with its fixed car
    track_id: int
    laps: int = Field(15, ge=3, le=100)
    speed: int | None = Field(None, ge=1, le=15)  # None: each car's stored speed


class ApplyIn(BaseModel):
    speeds: dict[int, int]


class VideoIn(BaseModel):
    kind: Literal["race", "replay", "manual"]
    race_started: str = Field("", max_length=40)
    title: str = Field("", max_length=120)
    mime: str = Field("video/webm", pattern=r"^video/(webm|mp4)(;[\w=.,\s-]*)?$")


class VideoDone(BaseModel):
    duration_ms: int = Field(0, ge=0)


class ApplyLatestIn(BaseModel):
    track_id: int | None = None  # None: the track chosen for the race


class LayoutIn(BaseModel):
    """A layout as the planner exports it, plus what its bridge script computed."""
    data: dict
    name: str = Field(min_length=1, max_length=80)
    source: Literal["generiert", "gespeichert"] = "generiert"
    favorite: bool = False
    thumb: str = Field(pattern=r"^data:image/png;base64,", max_length=3_000_000)
    path: list[list[float]] = Field(min_length=3, max_length=2000)
    extra_parts: int = Field(0, ge=0)


class LayoutPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    favorite: bool | None = None


LAYOUT_SORT = {
    "new": Layout.id.desc(), "long": Layout.total_cm.desc(), "short": Layout.total_cm.asc(),
    "small": (Layout.width_cm * Layout.depth_cm).asc(),
}


def layout_summary(layout: Layout, tracks: dict[int, dict], full: bool = False) -> dict:
    out = {k: getattr(layout, k) for k in (
        "id", "sig", "name", "source", "favorite", "total_cm", "width_cm", "depth_cm", "room_w",
        "room_d", "piece_count", "bridge", "fig8", "extra_parts")}
    out["created_at"] = layout.created_at.isoformat()
    out["track"] = tracks.get(layout.id)
    out["lanes"] = [layout.data.get("laneL"), layout.data.get("laneR")]
    out["bridges"] = len(layout.data.get("bridges") or []) or int(bool(layout.bridge))
    if full:
        out["data"] = layout.data
    return out


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=400)
    # set only for trying out unsaved settings
    voice: str | None = None
    rate: int | None = Field(None, ge=-50, le=100)
    pitch: int | None = Field(None, ge=-50, le=50)


class Hub:
    """Owns the engine, the CU connection and the connected browsers."""

    def __init__(self, data_dir: Path, demo: bool, address: str | None, prepare_voice: bool):
        self.Session = open_db(data_dir / ("demo.db" if demo else "carrera.db"), backup=not demo)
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
            tracks = active(Track)
            for track in tracks:  # the real shape for the position ring
                layout = s.get(Layout, track["layout_id"]) if track["layout_id"] else None
                track["path"] = layout.path[::max(1, len(layout.path) // 120)] if layout else None
            self.meta = {
                "setup": setup, "drivers": active(Driver), "cars": active(Car), "tracks": tracks,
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

    def car_on(self, slot: dict) -> dict | None:
        """The car coded to this controller, else the one picked in the slot."""
        fixed = next((c for c in self.meta["cars"] if c["controller"] == slot["controller"]), None)
        picked = self.find("cars", slot["car_id"])
        return fixed or (picked if picked and not picked["controller"] else None)

    def grid(self) -> list[dict]:
        """Active slots resolved to drivers and cars."""
        entries, seen_cars, seen_drivers = [], set(), set()
        for slot in self.meta["setup"]["slots"]:
            if not slot["enabled"]:
                continue
            car = self.car_on(slot)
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
                "color": car["color"],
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
               prepare_voice: bool = False, planner_dir: Path | None = None) -> FastAPI:
    hub = Hub(data_dir, demo, address, prepare_voice)
    planner_dir = planner_dir or frontend_dir.parent / "streckenplaner" / "web"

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
        response = await call_next(request)
        if not request.url.path.startswith("/api/") and "cache-control" not in response.headers:
            # pages and scripts are checked again each time (cheap, ETag), so an update never mixes old and new
            response.headers["Cache-Control"] = "no-cache"
        return response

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

        def free_controller(s, data, item_id=None):
            """A controller drives one car: whoever had it before lets go."""
            if model is Car and data.controller:
                query = select(Car).where(Car.controller == data.controller, Car.id != (item_id or 0))
                for other in s.scalars(query):
                    other.controller = None

        async def create(data: schema):
            with hub.Session.begin() as s:
                free_controller(s, data)
                item = model(**data.model_dump())
                s.add(item)
                s.flush()
                new_id = item.id
            hub.refresh()
            return {"id": new_id}

        async def update(item_id: int, data: schema):
            with hub.Session.begin() as s:
                item = existing(s, item_id)
                free_controller(s, data, item_id)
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

    @app.post("/api/cars/apply-all")
    async def cars_apply_all(data: AllCarsIn):
        values = data.model_dump(exclude_none=True)
        if not values:
            raise HTTPException(400, "Keine Werte angegeben")
        with hub.Session.begin() as s:
            for car in s.scalars(select(Car).where(~Car.archived)):
                for key, value in values.items():
                    setattr(car, key, value)
        hub.refresh()
        return values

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
             "track_id": track["id"], "track_name": track["name"], "sectors": track.get("sector_count") or 1},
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

    @app.post("/api/race/restart")
    async def race_restart():
        hub.require_link()
        hub.engine.restart_now()
        await hub.flush()
        return {}

    @app.post("/api/demo/false-start")
    async def demo_false_start():
        """Demo only: try out what happens after a false start."""
        if not hub.bahn.demo or not hub.bahn.cu:
            raise HTTPException(404, "Nur in der Demo")
        hub.bahn.cu.false_start()
        return {}

    @app.post("/api/race/crash/{controller}")
    async def crash(controller: int):
        hub.engine.report_crash(controller)
        await hub.flush()
        return {}

    # ---- controllers: which car is coded to which controller ----

    @app.put("/api/controllers/{number}")
    async def set_controller(number: int, data: ControllerIn):
        if not 1 <= number <= 6:
            raise HTTPException(404, "Regler 1–6")
        if hub.engine.busy:
            raise HTTPException(409, "Nicht während eines Rennens oder einer Kalibrierung")
        with hub.Session.begin() as s:
            car = s.get(Car, data.car_id) if data.car_id else None
            if data.car_id and (not car or car.archived):
                raise HTTPException(404, "Auto nicht gefunden")
            for other in s.scalars(select(Car).where(Car.controller == number)):
                other.controller = None
            if car:
                car.controller = number
        hub.refresh()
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
        for number in dict.fromkeys(data.controllers):
            car = next((c for c in hub.meta["cars"] if c["controller"] == number), None)
            if not car:
                raise HTTPException(400, f"Regler {number}: kein Auto fest zugeordnet")
            cars.append({
                "controller": number, "car_id": car["id"], "car": f"{car['brand']} {car['name']}".strip(),
                "color": car["color"], "speed": data.speed or car["default_speed"], "brake": car["default_brake"],
            })
        hub.engine.start_calibration(
            {"id": driver["id"], "name": driver["name"]}, cars, data.track_id, data.laps)
        await hub.flush()
        return {}

    @app.post("/api/calibration/ready")
    async def calibration_ready():
        hub.require_link()
        c = hub.engine.calib
        if c and c["state"] == "waiting":
            car = c["cars"][c["index"]]
            hub.bahn.set_grid({car["controller"] - 1: car["car_id"]})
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

    @app.post("/api/calibration/apply-latest")
    async def apply_latest(data: ApplyLatestIn):
        """Store the speeds of the newest calibration on this track in the cars."""
        track_id = data.track_id or hub.meta["setup"]["track_id"]
        result = await suggestion(track_id) if track_id else {"cars": []}
        if not result["cars"]:
            raise HTTPException(400, "Für diese Strecke gibt es noch keine Kalibrierung mit mindestens zwei Autos")
        speeds = {c["car_id"]: c["suggested_speed"] for c in result["cars"]}
        with hub.Session.begin() as s:
            for car_id, speed in speeds.items():
                car = s.get(Car, car_id)
                if car:
                    car.default_speed = speed
        hub.refresh()
        return {"speeds": speeds}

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

    # ---- camera videos ----

    videos_dir = data_dir / "videos"

    def video_row(s, video_id: int) -> Video:
        video = s.get(Video, video_id)
        if not video:
            raise HTTPException(404, "Video nicht gefunden")
        return video

    @app.post("/api/videos")
    async def video_create(data: VideoIn):
        videos_dir.mkdir(parents=True, exist_ok=True)
        ext = "mp4" if data.mime.startswith("video/mp4") else "webm"
        with hub.Session.begin() as s:
            video = Video(**data.model_dump())
            s.add(video)
            s.flush()
            video.file = f"{datetime.now():%Y-%m-%d_%H%M%S}_{video.id}_{data.kind}.{ext}"
            (videos_dir / video.file).touch()
            return row(video)

    @app.post("/api/videos/{video_id}/chunk")
    async def video_chunk(video_id: int, request: Request):
        """Appends the next piece of a recording; pieces arrive one after another."""
        with hub.Session() as s:
            video = video_row(s, video_id)
            if video.done:
                raise HTTPException(409, "Aufnahme ist schon abgeschlossen")
            path = videos_dir / video.file
        size = 0
        with path.open("ab") as out:
            async for part in request.stream():
                out.write(part)
                size += len(part)
        with hub.Session.begin() as s:
            video = video_row(s, video_id)
            video.size = path.stat().st_size
        return {"added": size}

    @app.post("/api/videos/{video_id}/done")
    async def video_done(video_id: int, data: VideoDone):
        with hub.Session.begin() as s:
            video = video_row(s, video_id)
            video.done, video.duration_ms = True, data.duration_ms
            video.size = (videos_dir / video.file).stat().st_size
            return row(video)

    @app.get("/api/videos")
    async def video_list(race_started: str = "", limit: int = Query(40, ge=1, le=500)):
        with hub.Session() as s:
            query = select(Video).order_by(Video.id.desc()).limit(limit)
            if race_started:
                query = query.where(Video.race_started == race_started)
            return [row(v) for v in s.scalars(query) if v.size]

    @app.get("/api/videos/{video_id}/file")
    async def video_file(video_id: int, download: bool = False):
        with hub.Session() as s:
            video = video_row(s, video_id)
        path = videos_dir / video.file
        if not path.is_file():
            raise HTTPException(404, "Videodatei fehlt")
        return FileResponse(path, media_type=video.mime.split(";")[0],
                            filename=video.file if download else None,
                            content_disposition_type="attachment" if download else "inline")

    @app.delete("/api/videos/{video_id}")
    async def video_delete(video_id: int):
        with hub.Session.begin() as s:
            video = video_row(s, video_id)
            (videos_dir / video.file).unlink(missing_ok=True)
            s.delete(video)
        return {"id": video_id}

    # ---- track pieces we own ----

    parts_dir = data_dir / "parts"
    IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

    def part_row(s, part_id: int) -> TrackPart:
        part = s.get(TrackPart, part_id)
        if not part:
            raise HTTPException(404, "Schiene nicht gefunden")
        return part

    def part_out(part: TrackPart) -> dict:
        out = row(part)
        out["image_url"] = f"/api/parts/{part.id}/image?v={part.image}" if part.image else ""
        return out

    def check_type(plan_type: str):
        if plan_type and plan_type not in catalogue.TYPE_IDS:
            raise HTTPException(422, "Unbekannter Planer-Typ")

    @app.get("/api/parts")
    async def parts_list():
        with hub.Session() as s:
            items = list(s.scalars(select(TrackPart).order_by(TrackPart.id)))
            return {
                "types": catalogue.PLAN_TYPES,
                "known": catalogue.KNOWN,
                "parts": [part_out(p) for p in items],
                "totals": catalogue.totals(items),
                "synced": s.get(Setting, "parts").value.get("synced", False),
            }

    @app.post("/api/parts")
    async def part_create(data: PartIn):
        check_type(data.plan_type)
        with hub.Session.begin() as s:
            part = TrackPart(**data.model_dump())
            s.add(part)
            s.flush()
            return part_out(part)

    @app.put("/api/parts/{part_id}")
    async def part_update(part_id: int, data: PartIn):
        check_type(data.plan_type)
        with hub.Session.begin() as s:
            part = part_row(s, part_id)
            for key, value in data.model_dump().items():
                if key == "plan_type" and part.builtin:
                    continue  # the set's row stays the planner piece it stands for
                setattr(part, key, value)
            return part_out(part)

    @app.patch("/api/parts/{part_id}")
    async def part_count(part_id: int, data: PartCount):
        with hub.Session.begin() as s:
            part = part_row(s, part_id)
            part.count = data.count
            return part_out(part)

    @app.delete("/api/parts/{part_id}")
    async def part_delete(part_id: int):
        with hub.Session.begin() as s:
            part = part_row(s, part_id)
            if part.builtin:
                raise HTTPException(409, "Teile aus dem Set lassen sich nicht löschen, nur auf 0 setzen")
            if part.image:
                (parts_dir / part.image).unlink(missing_ok=True)
            s.delete(part)
        return {"id": part_id}

    @app.post("/api/parts/planner-counts")
    async def parts_from_planner(data: PlannerCounts):
        """Counts changed in the planner: the set's row of each piece takes the difference."""
        with hub.Session.begin() as s:
            items = list(s.scalars(select(TrackPart)))
            for plan_type, wanted in data.counts.items():
                own = next((p for p in items if p.builtin and p.plan_type == plan_type), None)
                if not own:
                    continue
                others = 0 if data.as_set else sum(p.count for p in items if p.plan_type == plan_type and p is not own)
                own.count = max(0, min(999, int(wanted) - others))
            s.get(Setting, "parts").value = {"synced": True}
            return {"totals": catalogue.totals(items)}

    @app.post("/api/parts/{part_id}/image")
    async def part_image(part_id: int, request: Request):
        kind = request.headers.get("content-type", "").split(";")[0].strip()
        if kind not in IMAGE_TYPES:
            raise HTTPException(415, "Bitte ein Foto als JPG, PNG oder WebP")
        body = await request.body()
        if not body or len(body) > 5_000_000:
            raise HTTPException(413, "Das Foto darf höchstens 5 MB groß sein")
        parts_dir.mkdir(parents=True, exist_ok=True)
        with hub.Session.begin() as s:
            part = part_row(s, part_id)
            if part.image:
                (parts_dir / part.image).unlink(missing_ok=True)
            part.image = f"{part_id}_{int(time.time() * 1000)}.{IMAGE_TYPES[kind]}"
            (parts_dir / part.image).write_bytes(body)
            return part_out(part)

    @app.get("/api/parts/{part_id}/image")
    async def part_image_file(part_id: int):
        with hub.Session() as s:
            part = part_row(s, part_id)
        path = parts_dir / part.image
        if not part.image or not path.is_file():
            raise HTTPException(404, "Kein Foto")
        return FileResponse(path, headers={"Cache-Control": "max-age=31536000, immutable"})

    @app.delete("/api/parts/{part_id}/image")
    async def part_image_delete(part_id: int):
        with hub.Session.begin() as s:
            part = part_row(s, part_id)
            if part.image:
                (parts_dir / part.image).unlink(missing_ok=True)
            part.image = ""
            return part_out(part)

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

    # ---- track layouts (planner) ----

    def race_tracks(s) -> dict[int, dict]:
        query = select(Track).where(~Track.archived, Track.layout_id.is_not(None))
        return {t.layout_id: {"id": t.id, "name": t.name} for t in s.scalars(query)}

    def get_layout(s, layout_id: int) -> Layout:
        layout = s.get(Layout, layout_id)
        if not layout:
            raise HTTPException(404, "Strecke nicht gefunden")
        return layout

    @app.get("/api/layouts")
    async def layouts(filter: Literal["all", "favorite", "race"] = "all",
                      sort: Literal["new", "long", "short", "small"] = "new", q: str = "",
                      limit: int = Query(60, ge=1, le=1000), offset: int = Query(0, ge=0),
                      full: bool = False, sig: str = ""):
        with hub.Session() as s:
            tracks = race_tracks(s)
            query = select(Layout)
            if sig:
                query = query.where(Layout.sig == sig)
            if filter == "favorite":
                query = query.where(Layout.favorite)
            elif filter == "race":
                query = query.where(Layout.id.in_(tracks) if tracks else false())
            if q.strip():
                query = query.where(Layout.name.icontains(q.strip()))
            total = len(s.scalars(query.with_only_columns(Layout.id)).all())
            items = s.scalars(query.order_by(LAYOUT_SORT[sort], Layout.id.desc())
                              .offset(offset).limit(limit)).all()
            count = select(func.count(Layout.id))
            counts = {"all": s.scalar(count), "favorite": s.scalar(count.where(Layout.favorite)),
                      "race": len(tracks)}
            return {"total": total, "counts": counts, "items": [layout_summary(x, tracks, full) for x in items]}

    @app.get("/api/layouts/{layout_id}")
    async def layout_detail(layout_id: int):
        with hub.Session() as s:
            return layout_summary(get_layout(s, layout_id), race_tracks(s), full=True)

    @app.get("/api/layouts/{layout_id}/thumb")
    async def layout_thumb(layout_id: int):
        with hub.Session() as s:
            png = get_layout(s, layout_id).thumb
        return Response(png, media_type="image/png", headers={"Cache-Control": "max-age=86400"})

    @app.post("/api/layouts")
    async def add_layout(data: LayoutIn):
        """Store a layout once; saving it again in the planner marks it as a favourite."""
        record = data.data
        try:
            sig = str(record["sig"])
            outer, pieces = record["outer"], record["pieces"]
            values = dict(total_cm=float(record["total"]), width_cm=float(outer["w"]),
                          depth_cm=float(outer["d"]), room_w=float(record["W"]), room_d=float(record["D"]),
                          piece_count=len(pieces), bridge=bool(record.get("bridge")),
                          fig8=bool(record.get("fig8")))
        except (KeyError, TypeError, ValueError) as exc:
            raise HTTPException(400, f"Unvollständiges Layout: {exc}") from exc
        with hub.Session.begin() as s:
            layout = s.scalars(select(Layout).where(Layout.sig == sig)).first()
            if layout is None:
                try:
                    created = datetime.fromisoformat(str(record.get("createdAt", "")).replace("Z", "+00:00"))
                    created = created.astimezone().replace(tzinfo=None)
                except ValueError:
                    created = datetime.now()
                layout = Layout(sig=sig, name=data.name, source=data.source, favorite=data.favorite,
                                created_at=created, extra_parts=data.extra_parts, data=record,
                                path=data.path, thumb=base64.b64decode(data.thumb.split(",", 1)[1]),
                                **values)
                s.add(layout)
            elif data.favorite:
                layout.favorite, layout.name = True, data.name
            s.flush()
            return layout_summary(layout, race_tracks(s))

    @app.patch("/api/layouts/{layout_id}")
    async def patch_layout(layout_id: int, data: LayoutPatch):
        with hub.Session.begin() as s:
            layout = get_layout(s, layout_id)
            if data.name is not None:
                layout.name = data.name.strip()
            if data.favorite is not None:
                layout.favorite = data.favorite
            result = layout_summary(layout, race_tracks(s))
        return result

    @app.post("/api/layouts/{layout_id}/track")
    async def layout_to_track(layout_id: int):
        """Race on this layout: make it a track (once) and pick it for the next race."""
        with hub.Session.begin() as s:
            layout = get_layout(s, layout_id)
            track = s.scalars(select(Track).where(Track.layout_id == layout_id, ~Track.archived)).first()
            if not track:
                checks = sum(1 for p in layout.data.get("pieces", []) if isinstance(p, dict) and p.get("id") == "cl")
                track = Track(name=layout.name[:60], length_meters=round(layout.total_cm / 100, 2),
                              layout_id=layout_id, layout_notes=f"{layout.piece_count} Teile",
                              sector_count=min(3, 1 + checks))
                s.add(track)
                s.flush()
            track_id, chosen = track.id, not hub.engine.busy
            if chosen:
                setup = dict(s.get(Setting, "setup").value)
                setup["track_id"] = track_id
                s.get(Setting, "setup").value = setup
        hub.refresh()
        return {"id": track_id, "chosen": chosen}

    @app.get("/planer")
    async def planner_redirect():
        return RedirectResponse("/planer/")

    @app.get("/planer/")
    async def planner_page():
        """The planner as it is, plus the script that connects it to this app."""
        html = (planner_dir / "index.html").read_text(encoding="utf-8")
        hook = '<script src="/planer-bridge.js"></script>\n'
        return HTMLResponse(html.replace("</body>", hook + "</body>", 1) if "</body>" in html else html + hook)

    app.mount("/planer", StaticFiles(directory=planner_dir), name="planer")
    (data_dir / "autos").mkdir(parents=True, exist_ok=True)
    app.mount("/autos", StaticFiles(directory=data_dir / "autos"), name="autos")
    app.mount("/", StaticFiles(directory=frontend_dir, html=True), name="frontend")
    return app
