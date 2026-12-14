"""Run with: python -m unittest discover tests"""

import random
import unittest
from collections import namedtuple

from carreralib import ControlUnit

from backend.engine import Engine
from backend.hardware import SimCU
from backend.tuning import suggest
from backend.voice import all_texts

Timer = ControlUnit.Timer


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


class CalibrationTest(unittest.TestCase):
    def test_measures_both_cars_and_ignores_crashes(self):
        engine = Engine()
        cars = [{"car_id": i, "car": f"A{i}", "speed": 10, "brake": 7} for i in (1, 2)]
        engine.start_calibration({"id": 1, "name": "F"}, 1, cars, 1, 3)
        ts = 0
        for base in (5000, 5500):
            engine.calibration_ready()
            for ms in (0, base, base, 12000, base):
                ts += ms or 20000
                engine.on_data(Timer(0, ts, 1), ts / 1000)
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


if __name__ == "__main__":
    unittest.main()
