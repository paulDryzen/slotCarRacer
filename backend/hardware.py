"""Connection to the Control Unit: real one over AppConnect (BLE) or a simulation.

carreralib is blocking, so every CU call runs on one dedicated thread. That also
serialises polling and commands.
"""

import asyncio
import logging
import random
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from carreralib import ControlUnit

log = logging.getLogger(__name__)

CONNECT_TIMEOUT = 20


def connect_real(address: str | None = None) -> ControlUnit:
    if not address:
        from carreralib.ble import BLEConnection

        found = next(BLEConnection.scan(), None)
        if not found:
            raise ConnectionError(
                "Kein AppConnect gefunden. CU an? Bluetooth an? Offizielle Carrera-App geschlossen?"
            )
        address = found[0]

    # carreralib waits forever if the BLE connect itself fails, so bound it here.
    result = {}

    def attempt():
        try:
            cu = ControlUnit(address)
            cu.version()
            result["cu"] = cu
        except Exception as exc:  # handed to the caller below
            result["error"] = exc

    thread = threading.Thread(target=attempt, daemon=True)
    thread.start()
    thread.join(CONNECT_TIMEOUT)
    if "cu" in result:
        return result["cu"]
    raise result.get("error") or TimeoutError(f"Verbindung zu {address} dauert zu lange")


class SimCU:
    """Fake Control Unit with the same methods the app uses on a real one."""

    BASE_LAP = 7.0
    CHECKS = (2,)  # Check Lanes the simulation has (sensor groups), evenly spread over the lap

    def __init__(self, clock=time.monotonic, rng=None):
        self.clock = clock
        self.rng = rng or random.Random()
        self.speed = [10] * 8
        self.brake = [7] * 8
        self.fuel = [15.0] * 8
        self.cars = {}  # address -> car id
        self.due = {}  # address -> time of next line crossing
        self.check_due = {}  # address -> [(time, sensor group)] of the Check Lanes in this lap
        self.pit_until = {}
        self.t0 = clock()
        self.lights = 0
        self.countdown_at = None

    def set_grid(self, cars: dict[int, int]):
        """Which car is on the track at which controller address."""
        self.cars = dict(cars)
        self.due = {}
        self.check_due = {}

    def _lap_seconds(self, address):
        car = self.cars[address]
        inherent = 1 - 0.012 * (car % 4)  # some cars are a bit faster, close enough for overtakes
        speed = 1 + 0.025 * (10 - self.speed[address])
        lap = self.BASE_LAP * inherent * speed * self.rng.gauss(1, 0.022)
        if self.rng.random() < 0.04:
            lap += self.rng.uniform(4, 7)  # crash, car has to be put back
        return lap

    def _update_lights(self):
        if self.countdown_at is None:
            return
        step = int(self.clock() - self.countdown_at)
        if step < 5:
            self.lights = 2 + step
        elif step < 6:
            self.lights = 7
        else:
            self.lights = 0
            self.countdown_at = None

    def poll(self):
        self._update_lights()
        now = self.clock()
        if self.lights in (0, 7):
            for address in self.cars:
                checks = self.check_due.get(address)
                if checks and now >= checks[0][0]:
                    at, group = checks.pop(0)
                    return ControlUnit.Timer(address, int((at - self.t0) * 1000), group)
                if address not in self.due:
                    self.due[address] = now + self.rng.uniform(0.3, 1.0)
                elif now >= self.due[address]:
                    crossed = self.due[address]
                    lap = self._lap_seconds(address)
                    self.due[address] = crossed + lap
                    n = len(self.CHECKS) + 1
                    self.check_due[address] = [(crossed + lap * (i + 1) / n, g) for i, g in enumerate(self.CHECKS)]
                    self.fuel[address] = max(0.0, self.fuel[address] - 0.8)
                    if self.fuel[address] <= 2 and address not in self.pit_until:
                        self.pit_until[address] = now + 3
                        self.due[address] += 4
                    return ControlUnit.Timer(address, int((crossed - self.t0) * 1000), 1)
        else:
            self.due = {}
            self.check_due = {}
        for address, until in list(self.pit_until.items()):
            if now >= until:
                self.fuel[address] = 15.0
                del self.pit_until[address]
        pit = tuple(a in self.pit_until for a in range(8))
        return ControlUnit.Status(tuple(int(f) for f in self.fuel), self.lights, 1, pit, 8)

    def false_start(self):
        """Demo only: somebody pulled the trigger during the countdown."""
        if self.countdown_at is not None:
            self.countdown_at = None
            self.lights = 8

    def start(self):
        self._update_lights()
        if self.lights >= 8:
            self.lights = 1
        elif self.lights == 1:
            self.countdown_at = self.clock()
            self.lights = 2
        else:
            self.lights = 1
            self.countdown_at = None

    def reset(self):
        self.t0 = self.clock()
        self.fuel = [15.0] * 8
        self.pit_until = {}

    def setspeed(self, address, value):
        self.speed[address] = value

    def setbrake(self, address, value):
        self.brake[address] = value

    def setfuel(self, address, value):
        pass

    def close(self):
        pass


class Bahn:
    """Keeps a CU connected and feeds everything it reports to a callback."""

    def __init__(self, demo: bool, address: str | None = None):
        self.demo = demo
        self.address = address
        self.cu = None
        self.connected = False
        self.error = ""
        self._grid = {}
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="cu")

    async def _run_blocking(self, fn, *args):
        return await asyncio.get_running_loop().run_in_executor(self._executor, fn, *args)

    async def command(self, name: str, *args) -> bool:
        cu = self.cu
        if not cu:
            return False
        try:
            await self._run_blocking(getattr(cu, name), *args)
            return True
        except Exception as exc:  # the poll loop notices a dead link and reconnects
            log.warning("CU-Befehl %s fehlgeschlagen: %s", name, exc)
            return False

    def set_grid(self, cars: dict[int, int]):
        self._grid = cars
        if self.demo and self.cu:
            self.cu.set_grid(cars)

    async def run(self, on_data, on_link):
        try:
            while True:
                try:
                    if self.demo:
                        self.cu = SimCU()
                        self.cu.set_grid(self._grid)
                    else:
                        self.cu = await self._run_blocking(connect_real, self.address)
                    self.connected, self.error = True, ""
                    on_link()
                    while True:
                        on_data(await self._run_blocking(self.cu.poll))
                        await asyncio.sleep(0.02)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    log.warning("Bahn nicht verbunden: %s", exc)
                    self.error = str(exc) or type(exc).__name__
                    self.connected = False
                    on_link()
                    await self._close()
                    await asyncio.sleep(3)
        finally:
            await self._close()

    async def _close(self):
        cu, self.cu = self.cu, None
        if cu:
            try:
                await self._run_blocking(cu.close)
            except Exception as exc:
                log.debug("Schließen fehlgeschlagen: %s", exc)
