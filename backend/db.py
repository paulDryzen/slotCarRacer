"""SQLite schema, seed data and the persisted app setup."""

from datetime import datetime
from pathlib import Path

from sqlalchemy import JSON, ForeignKey, create_engine, event, select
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
    archived: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=datetime.now)


class Track(Base):
    __tablename__ = "tracks"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    length_meters: Mapped[float] = mapped_column(default=0)
    layout_notes: Mapped[str] = mapped_column(default="")
    sector_count: Mapped[int] = mapped_column(default=1)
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


def open_db(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(f"sqlite:///{path}")
    event.listen(engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
    Base.metadata.create_all(engine)
    Session = sessionmaker(engine, expire_on_commit=False)
    _seed(Session)
    return Session


def _seed(Session):
    with Session.begin() as s:
        if s.scalar(select(Setting).where(Setting.key == "setup")):
            return
        s.add_all([
            Driver(name="Fahrer 1", avatar_color="#e10600"),
            Driver(name="Fahrer 2", avatar_color="#00a3ff"),
            Car(name="911 RSR", brand="Porsche", car_number="91"),
            Car(name="488 GT3", brand="Ferrari", car_number="51"),
            Car(name="M4 GT3", brand="BMW", car_number="1"),
            Track(name="Wohnzimmerring", length_meters=8.0),
        ])
        s.add(Setting(key="setup", value=DEFAULT_SETUP))


def row(obj) -> dict:
    """ORM object as a JSON-ready dict."""
    out = {}
    for column in obj.__table__.columns:
        value = getattr(obj, column.name)
        out[column.name] = value.isoformat() if isinstance(value, datetime) else value
    return out
