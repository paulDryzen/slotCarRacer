"""Turn calibration runs into a speed suggestion per car.

The CU only offers speed *steps*, so cars are brought as close as possible to the
slowest one, not to identical times.
"""

# Assumed lap time change per speed step until a car was measured at two speeds.
DEFAULT_STEP = 0.025


def step_effect(runs: list[dict]) -> tuple[float, bool]:
    """(ms gained per +1 speed, measured?) from a least squares fit."""
    latest = runs[-1]
    fallback = latest["median_ms"] * DEFAULT_STEP
    n = len(runs)
    mean_x = sum(r["speed"] for r in runs) / n
    mean_y = sum(r["median_ms"] for r in runs) / n
    var = sum((r["speed"] - mean_x) ** 2 for r in runs)
    if not var:
        return fallback, False
    gain = -sum((r["speed"] - mean_x) * (r["median_ms"] - mean_y) for r in runs) / var
    if gain <= 0:  # driver noise swamped the difference
        return fallback, False
    low, high = latest["median_ms"] * 0.005, latest["median_ms"] * 0.08
    return min(max(gain, low), high), True


def suggest(runs: list[dict], tune_max: int) -> list[dict]:
    """runs: chronological, all from one track and one driver."""
    by_car = {}
    for run in runs:
        by_car.setdefault(run["car_id"], []).append(run)
    if len(by_car) < 2:
        return []

    cars = []
    for car_id, car_runs in by_car.items():
        latest = car_runs[-1]
        gain, measured = step_effect(car_runs)

        def predict(speed, latest=latest, gain=gain):
            return latest["median_ms"] + (latest["speed"] - speed) * gain

        cars.append((car_id, latest, gain, measured, predict))

    # The slowest car at full speed sets the pace.
    target = max(predict(tune_max) for *_, predict in cars)

    out = []
    for car_id, latest, gain, measured, predict in cars:
        speed = min(range(tune_max, 0, -1), key=lambda s: abs(predict(s) - target))
        out.append({
            "car_id": car_id,
            "measured_speed": latest["speed"],
            "brake": latest["brake"],
            "median_ms": latest["median_ms"],
            "spread_ms": latest["spread_ms"],
            "laps": latest["lap_count"],
            "suggested_speed": speed,
            "expected_ms": round(predict(speed)),
            "gap_ms": round(predict(speed) - target),
            "step_ms": round(gain),
            "step_measured": measured,
            "noisy": latest["spread_ms"] > gain,
        })
    return sorted(out, key=lambda c: c["median_ms"])
