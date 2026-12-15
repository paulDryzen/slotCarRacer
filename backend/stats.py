"""Read-only aggregations over stored races. Data is small, so plain Python."""

import csv
import io

from sqlalchemy import select

from .db import Car, Driver, Incident, Lap, Race, RaceEntry, Track, row


def _names(s):
    drivers = {d.id: d.name for d in s.scalars(select(Driver))}
    cars = {c.id: f"{c.brand} {c.name}".strip() for c in s.scalars(select(Car))}
    tracks = {t.id: t.name for t in s.scalars(select(Track))}
    return drivers, cars, tracks


def _valid_laps(s):
    query = (
        select(Lap, RaceEntry, Race)
        .join(RaceEntry, Lap.race_entry_id == RaceEntry.id)
        .join(Race, RaceEntry.race_id == Race.id)
        .where(Lap.is_valid)
    )
    return s.execute(query).all()


def overview(s) -> dict:
    drivers, cars, tracks = _names(s)
    entries = s.scalars(select(RaceEntry)).all()
    valid = _valid_laps(s)
    guest = "Gast"

    records, car_tracks = {}, {}
    for lap, entry, race in valid:
        holder = {"track": tracks[race.track_id], "driver": drivers.get(entry.driver_id, guest),
                  "car": cars[entry.car_id], "ms": lap.lap_time_ms, "date": race.started_at.isoformat()}
        for table, key in ((records, race.track_id), (car_tracks, (race.track_id, entry.car_id))):
            if key not in table or lap.lap_time_ms < table[key]["ms"]:
                table[key] = holder

    driver_stats = []
    for driver_id, name in drivers.items():
        mine = [e for e in entries if e.driver_id == driver_id]
        if not mine:
            continue
        laps = sum(e.total_laps for e in mine)
        times = [lap.lap_time_ms for lap, e, _ in valid if e.driver_id == driver_id]
        driver_stats.append({
            "name": name, "races": len(mine),
            "wins": sum(e.final_position == 1 and e.total_laps > 0 for e in mine),
            "podiums": sum(e.final_position <= 3 and e.total_laps > 0 for e in mine),
            "laps": laps,
            "avg_ms": round(sum(times) / len(times)) if times else None,
            "best_ms": min(times, default=None),
            "crashes_per_10": round(10 * sum(e.crash_count for e in mine) / laps, 2) if laps else 0,
        })

    car_stats = []
    for car_id, name in cars.items():
        mine = [e for e in entries if e.car_id == car_id]
        if not mine:
            continue
        wins = sum(e.final_position == 1 and e.total_laps > 0 for e in mine)
        car_stats.append({
            "name": name, "races": len(mine), "laps": sum(e.total_laps for e in mine),
            "win_rate": round(100 * wins / len(mine)),
        })

    fastest_per_track = {}
    for (track_id, _), holder in car_tracks.items():
        if track_id not in fastest_per_track or holder["ms"] < fastest_per_track[track_id]["ms"]:
            fastest_per_track[track_id] = holder

    return {
        "records": list(records.values()),
        "drivers": sorted(driver_stats, key=lambda d: (-d["wins"], -d["podiums"])),
        "cars": sorted(car_stats, key=lambda c: -c["laps"]),
        "car_tracks": sorted(car_tracks.values(), key=lambda h: (h["track"], h["ms"])),
    }


def track_record(s, track_id: int) -> dict | None:
    drivers, cars, _ = _names(s)
    best = min(((lap, e) for lap, e, race in _valid_laps(s) if race.track_id == track_id),
               key=lambda pair: pair[0].lap_time_ms, default=None)
    if not best:
        return None
    lap, entry = best
    return {"ms": lap.lap_time_ms, "driver": drivers.get(entry.driver_id, "Gast"), "car": cars[entry.car_id]}


def race_list(s) -> list[dict]:
    drivers, _, tracks = _names(s)
    races = s.scalars(select(Race).order_by(Race.id.desc())).all()
    return [{**row(r), "track": tracks[r.track_id], "winner": drivers.get(r.winner_driver_id, "Gast")}
            for r in races]


def race_detail(s, race_id: int) -> dict | None:
    race = s.get(Race, race_id)
    if not race:
        return None
    drivers, cars, tracks = _names(s)
    entries = []
    query = select(RaceEntry).where(RaceEntry.race_id == race_id).order_by(RaceEntry.final_position)
    for e in s.scalars(query):
        laps = s.scalars(select(Lap).where(Lap.race_entry_id == e.id).order_by(Lap.lap_number))
        incidents = s.scalars(select(Incident).where(Incident.race_entry_id == e.id))
        car = s.get(Car, e.car_id)
        colour = car.color if car and car.color != "#999999" else (
            s.get(Driver, e.driver_id).avatar_color if e.driver_id else "#999999")
        entries.append({
            **row(e), "driver": drivers.get(e.driver_id, "Gast"), "car": cars[e.car_id], "color": colour,
            "laps": [row(lap) for lap in laps], "incidents": [row(i) for i in incidents],
        })
    return {**row(race), "track": tracks[race.track_id], "entries": entries}


def _safe_cell(value):
    """Stop spreadsheet programs from running names as formulas."""
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def race_csv(detail: dict) -> str:
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";")
    writer.writerow(["Platz", "Regler", "Fahrer", "Auto", "Runde", "Zeit_ms", "S1_ms", "S2_ms", "S3_ms",
                     "Tank", "Gueltig", "Unfall"])
    for e in detail["entries"]:
        for lap in e["laps"]:
            writer.writerow([_safe_cell(v) for v in (
                e["final_position"], e["controller_id"], e["driver"], e["car"], lap["lap_number"],
                lap["lap_time_ms"], lap["sector1_ms"], lap["sector2_ms"], lap["sector3_ms"],
                lap["fuel_level"], int(lap["is_valid"]), int(lap["had_crash"]))])
    return out.getvalue()
