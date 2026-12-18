"""SQLite schema, seed data and the persisted app setup."""

import json
import sqlite3
from datetime import date, datetime
from pathlib import Path

from sqlalchemy import JSON, ForeignKey, LargeBinary, create_engine, event, inspect, select, text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


class Base(DeclarativeBase):
    pass


class Driver(Base):
    __tablename__ = "drivers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    nickname: Mapped[str] = mapped_column(default="")
    avatar_color: Mapped[str] = mapped_column(default="#e10600")
    archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Car(Base):
    __tablename__ = "cars"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    brand: Mapped[str] = mapped_column(default="")
    car_number: Mapped[str] = mapped_column(default="")
    default_speed: Mapped[int] = mapped_column(default=10)
    default_brake: Mapped[int] = mapped_column(default=7)
    default_fuel: Mapped[int] = mapped_column(default=7)
    image_url: Mapped[str] = mapped_column(default="")
    controller: Mapped[int | None] = mapped_column(default=None)  # the controller this car is coded to
    color: Mapped[str] = mapped_column(default="#999999")  # colour of that controller in every view
    archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Layout(Base):
    """A track layout from the planner. Every generated or saved one is kept."""

    __tablename__ = "layouts"
    id: Mapped[int] = mapped_column(primary_key=True)
    sig: Mapped[str] = mapped_column(index=True)  # piece sequence, the same layout twice is stored once
    name: Mapped[str]
    source: Mapped[str] = mapped_column(default="generiert")
    favorite: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)
    total_cm: Mapped[float]
    width_cm: Mapped[float]  # outer size including the buffer
    depth_cm: Mapped[float]
    room_w: Mapped[float]
    room_d: Mapped[float]
    piece_count: Mapped[int]
    bridge: Mapped[bool]
    fig8: Mapped[bool]
    extra_parts: Mapped[int] = mapped_column(default=0)
    data: Mapped[dict] = mapped_column(JSON)  # the planner's own export record
    path: Mapped[list] = mapped_column(JSON)  # centre line from the start line, [[x, y], ...] in cm
    thumb: Mapped[bytes] = mapped_column(LargeBinary)  # PNG


class Track(Base):
    __tablename__ = "tracks"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    length_meters: Mapped[float] = mapped_column(default=0)
    layout_notes: Mapped[str] = mapped_column(default="")
    sector_count: Mapped[int] = mapped_column(default=1)
    layout_id: Mapped[int | None] = mapped_column(ForeignKey("layouts.id"), default=None)
    archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Race(Base):
    __tablename__ = "races"
    id: Mapped[int] = mapped_column(primary_key=True)
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id"))
    race_mode: Mapped[str]  # "laps" or "time"
    target_value: Mapped[int]
    fuel_enabled: Mapped[bool]
    started_at: Mapped[datetime]
    ended_at: Mapped[datetime]
    winner_driver_id: Mapped[int | None] = mapped_column(ForeignKey("drivers.id"))


class RaceEntry(Base):
    __tablename__ = "race_entries"
    id: Mapped[int] = mapped_column(primary_key=True)
    race_id: Mapped[int] = mapped_column(ForeignKey("races.id"))
    controller_id: Mapped[int]
    driver_id: Mapped[int | None] = mapped_column(ForeignKey("drivers.id"))
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id"))
    final_position: Mapped[int]
    total_laps: Mapped[int]
    total_time_ms: Mapped[int]
    best_lap_ms: Mapped[int | None]
    crash_count: Mapped[int]
    pit_stops: Mapped[int]


class Lap(Base):
    __tablename__ = "laps"
    id: Mapped[int] = mapped_column(primary_key=True)
    race_entry_id: Mapped[int] = mapped_column(ForeignKey("race_entries.id"))
    lap_number: Mapped[int]
    lap_time_ms: Mapped[int]
    sector1_ms: Mapped[int | None]
    sector2_ms: Mapped[int | None]
    sector3_ms: Mapped[int | None]
    fuel_level: Mapped[int]
    is_valid: Mapped[bool]
    had_crash: Mapped[bool]
    timestamp: Mapped[datetime]


class Incident(Base):
    __tablename__ = "incidents"
    id: Mapped[int] = mapped_column(primary_key=True)
    race_entry_id: Mapped[int] = mapped_column(ForeignKey("race_entries.id"))
    lap_number: Mapped[int]
    detection_type: Mapped[str]  # "manual" or "timeout"
    timestamp: Mapped[datetime]


class CalibrationRun(Base):
    """One car driven alone at one speed/brake setting."""

    __tablename__ = "calibration_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    car_id: Mapped[int] = mapped_column(ForeignKey("cars.id"))
    driver_id: Mapped[int] = mapped_column(ForeignKey("drivers.id"))
    track_id: Mapped[int] = mapped_column(ForeignKey("tracks.id"))
    speed: Mapped[int]
    brake: Mapped[int]
    median_ms: Mapped[int]
    spread_ms: Mapped[int]
    lap_count: Mapped[int]
    laps: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Video(Base):
    """A race recording or an instant replay. The file lives in data/videos."""

    __tablename__ = "videos"
    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str]  # "race", "replay" or "manual"
    race_started: Mapped[str] = mapped_column(default="", index=True)  # links to Race.started_at
    title: Mapped[str] = mapped_column(default="")
    file: Mapped[str] = mapped_column(default="")
    mime: Mapped[str] = mapped_column(default="video/webm")
    size: Mapped[int] = mapped_column(default=0)
    duration_ms: Mapped[int] = mapped_column(default=0)
    done: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class TrackPart(Base):
    """Track pieces we own. plan_type says which planner piece it counts as ("" = not plannable)."""

    __tablename__ = "track_parts"
    id: Mapped[int] = mapped_column(primary_key=True)
    art: Mapped[str]  # Carrera article number
    name: Mapped[str]
    plan_type: Mapped[str] = mapped_column(default="")
    count: Mapped[int] = mapped_column(default=0)
    note: Mapped[str] = mapped_column(default="")
    image: Mapped[str] = mapped_column(default="")  # own photo in data/parts, else a drawing
    builtin: Mapped[bool] = mapped_column(default=False)  # one per planner piece, cannot be deleted
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Setting(Base):
    __tablename__ = "settings"
    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[dict] = mapped_column(JSON)


DEFAULT_SETUP = {
    "slots": [
        {"controller": 1, "enabled": True, "driver_id": 1, "car_id": 1},
        {"controller": 2, "enabled": True, "driver_id": 2, "car_id": 2},
        {"controller": 3, "enabled": True, "driver_id": None, "car_id": 3},
        {"controller": 4, "enabled": False, "driver_id": None, "car_id": None},
        {"controller": 5, "enabled": False, "driver_id": None, "car_id": None},
        {"controller": 6, "enabled": False, "driver_id": None, "car_id": None},
    ],
    "track_id": 1,
    "mode": "laps",
    "target": 10,
    "fuel_enabled": False,
    "timeout_factor": 1.6,
    "tune_max": 10,
}


BACKUPS_KEPT = 14


def backup_db(path: Path, keep: int = BACKUPS_KEPT) -> Path | None:
    """One copy per day in data/backups, made before the app touches the database
    (so also before a new version changes its tables). The newest `keep` copies stay."""
    if not path.exists():
        return None
    folder = path.parent / "backups"
    folder.mkdir(exist_ok=True)
    target = folder / f"{path.stem}_{date.today().isoformat()}.db"
    if not target.exists():
        part = target.with_suffix(".part")
        source, copy = sqlite3.connect(path), sqlite3.connect(part)
        try:
            source.backup(copy)  # consistent even while something else writes
        finally:
            copy.close()
            source.close()
        part.replace(target)
    for old in sorted(folder.glob(f"{path.stem}_????-??-??.db"), reverse=True)[keep:]:
        old.unlink()
    return target


def open_db(path: Path, backup: bool = False):
    path.parent.mkdir(parents=True, exist_ok=True)
    if backup:
        backup_db(path)
    engine = create_engine(f"sqlite:///{path}")
    event.listen(engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
    Base.metadata.create_all(engine)
    _migrate(engine)
    Session = sessionmaker(engine, expire_on_commit=False)
    _seed(Session)
    _seed_parts(Session)
    return Session


CAR_COLORS = [  # (words in brand + name, colour)
    (("porsche",), "#1f6fff"),
    (("ford",), "#ffc533"),
    (("gt40",), "#ffc533"),
    (("lola", "rot"), "#e10600"),
    (("lola", "grün"), "#22c55e"),
    (("lola", "gruen"), "#22c55e"),
]


def guess_color(brand: str, name: str) -> str:
    words = f"{brand} {name}".lower()
    return next((c for keys, c in CAR_COLORS if all(k in words for k in keys)), "#999999")


def _migrate(engine):
    """Columns added after a database was created (create_all only makes new tables)."""
    columns = {c["name"] for c in inspect(engine).get_columns("tracks")}
    if "layout_id" not in columns:
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE tracks ADD COLUMN layout_id INTEGER REFERENCES layouts(id)"))
    columns = {c["name"] for c in inspect(engine).get_columns("cars")}
    if "controller" not in columns:
        # cars get the controller they sat on in the last setup, and a colour from their name
        with engine.begin() as conn:
            conn.execute(text("ALTER TABLE cars ADD COLUMN controller INTEGER"))
            conn.execute(text("ALTER TABLE cars ADD COLUMN color VARCHAR NOT NULL DEFAULT '#999999'"))
            for car_id, brand, name in conn.execute(text("SELECT id, brand, name FROM cars")).all():
                conn.execute(text("UPDATE cars SET color = :c WHERE id = :i"),
                             {"c": guess_color(brand, name), "i": car_id})
            setup = conn.execute(text("SELECT value FROM settings WHERE key = 'setup'")).scalar()
            taken = set()
            for slot in (json.loads(setup)["slots"] if setup else []):
                if slot.get("car_id") and slot["car_id"] not in taken:
                    taken.add(slot["car_id"])
                    conn.execute(text("UPDATE cars SET controller = :n WHERE id = :i"),
                                 {"n": slot["controller"], "i": slot["car_id"]})


def _seed(Session):
    with Session.begin() as s:
        if s.scalar(select(Setting).where(Setting.key == "setup")):
            return
        s.add_all([
            Driver(name="Fahrer 1", avatar_color="#e10600"),
            Driver(name="Fahrer 2", avatar_color="#00a3ff"),
            Car(name="911 RSR", brand="Porsche", car_number="91", controller=1, color="#1f6fff"),
            Car(name="488 GT3", brand="Ferrari", car_number="51", controller=2, color="#e10600"),
            Car(name="M4 GT3", brand="BMW", car_number="1", controller=3, color="#22c55e"),
            Track(name="Wohnzimmerring", length_meters=8.0),
        ])
        s.add(Setting(key="setup", value=DEFAULT_SETUP))


def _seed_parts(Session):
    """The set's pieces, one row per planner piece; the planner's own counts replace them once."""
    from .parts import PLAN_TYPES

    with Session.begin() as s:
        have = {p.plan_type for p in s.scalars(select(TrackPart).where(TrackPart.builtin))}
        for t in PLAN_TYPES:
            if t["id"] not in have:
                s.add(TrackPart(art=t["art"], name=t["name"], plan_type=t["id"], count=t["default"], builtin=True))
        if not s.get(Setting, "parts"):
            s.add(Setting(key="parts", value={"synced": False}))


def row(obj) -> dict:
    """ORM object as a JSON-ready dict."""
    out = {}
    for column in obj.__table__.columns:
        value = getattr(obj, column.name)
        out[column.name] = value.isoformat() if isinstance(value, datetime) else value
    return out
