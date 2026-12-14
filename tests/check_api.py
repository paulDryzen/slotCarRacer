"""End-to-end check of the HTTP API against the simulation (takes ~1 minute).

Run with: python tests/check_api.py   (needs: pip install httpx)
"""

import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend.app import create_app  # noqa: E402


def wait(client, done, seconds):
    end = time.time() + seconds
    while time.time() < end:
        state = client.get("/api/state").json()
        if done(state):
            return state
        time.sleep(0.2)
    raise AssertionError(f"Zeitüberschreitung, Zustand: {state['phase']}")


def ok(response):
    assert response.status_code == 200, (response.status_code, response.text)
    return response


with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
    app = create_app(Path(tmp), ROOT / "frontend", demo=True)
    with TestClient(app) as client:
        state = wait(client, lambda s: s["link"]["connected"], 5)
        assert len(state["drivers"]) == 2 and len(state["cars"]) == 3 and len(state["tracks"]) == 1
        assert "SLOTCAR" in ok(client.get("/")).text

        new = ok(client.post("/api/cars", json={"name": "Vierte", "brand": "Audi"})).json()["id"]
        ok(client.delete(f"/api/cars/{new}"))
        assert client.post("/api/drivers", json={"name": ""}).status_code == 422
        foreign = client.post("/api/race/abort", headers={"Origin": "http://evil.example"})
        assert foreign.status_code == 403

        with client.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "state"

        config = ok(client.get("/api/commentary")).json()
        assert config["voice"] == "browser" and config["lines"]["lead"]
        saved = ok(client.put("/api/commentary", json={**config, "rate": 25, "lines": {"crash": ["Bumm {name}", " "]}})).json()
        assert saved["lines"]["crash"] == ["Bumm {name}"] and saved["lines"]["lead"]
        assert client.put("/api/commentary", json={**config, "voice": "x"}).status_code == 422
        assert ok(client.delete("/api/commentary")).json()["rate"] == 18

        setup = client.get("/api/state").json()["setup"]
        ok(client.put("/api/setup", json={**setup, "target": 2}))
        ok(client.post("/api/race/start"))
        wait(client, lambda s: s["phase"] == "running", 15)
        ok(client.post("/api/race/crash/1"))
        state = wait(client, lambda s: s["phase"] == "finished", 60)
        assert any(e["crash_count"] for e in state["race"]["entries"])
        assert state["sent"]["1"] == {"speed": 10, "brake": 7}

        race = ok(client.get("/api/races")).json()[0]
        assert ok(client.get(f"/api/races/{race['id']}")).json()["entries"][0]["laps"]
        assert "Zeit_ms" in ok(client.get(f"/api/races/{race['id']}?format=csv")).text
        assert ok(client.get("/api/stats")).json()["records"]
        ok(client.post("/api/race/abort"))

        ok(client.post("/api/calibration/start", json={
            "driver_id": 1, "controller": 1, "car_ids": [1, 2], "track_id": 1, "laps": 3, "speed": 10}))
        for _ in range(2):
            ok(client.post("/api/calibration/ready"))
            index = client.get("/api/state").json()["calib"]["index"]
            wait(client, lambda s: not s["calib"] or s["calib"]["index"] > index, 90)
        result = ok(client.get("/api/calibration/suggestion?track_id=1")).json()
        assert len(result["cars"]) == 2, result
        speeds = {c["car_id"]: c["suggested_speed"] for c in result["cars"]}
        ok(client.post("/api/calibration/apply", json={"speeds": speeds}))
        print("OK", {c["car_id"]: (c["median_ms"], c["suggested_speed"]) for c in result["cars"]})
