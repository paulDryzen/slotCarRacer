"""Start the Slotcar Manager: python main.py [--demo] [--lan]"""

import argparse
import logging
import os
import socket
import sys
import threading
import traceback
import webbrowser
from pathlib import Path

import uvicorn

from backend.app import create_app

# A PyInstaller .exe unpacks bundled files to _MEIPASS; data stays next to the .exe.
FROZEN = getattr(sys, "frozen", False)
BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))
HOME_DIR = Path(sys.executable if FROZEN else __file__).resolve().parent


def lan_ip() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))  # no packet is sent
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def main():
    parser = argparse.ArgumentParser(description="Carrera Digital 124/132 Renn-Manager")
    parser.add_argument("--demo", action="store_true", help="Simulation statt echter Bahn")
    parser.add_argument("--lan", action="store_true", help="Im WLAN erreichbar machen (Tablet)")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--address", help="BLE-Adresse des AppConnect (sonst Suche)")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--data", type=Path, default=HOME_DIR / "data",
                        help="Ordner für Datenbank, Bilder und Sätze")
    args = parser.parse_args()

    # Otherwise the browser would open on the instance that is already running (e.g. the demo).
    with socket.socket() as probe:
        probe.settimeout(0.5)
        if probe.connect_ex(("127.0.0.1", args.port)) == 0:
            sys.exit(f"Port {args.port} ist belegt: Die App läuft schon (vielleicht als Demo).\n"
                     "Dort Strg+C drücken und dann neu starten.")

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    app = create_app(args.data, BUNDLE_DIR / "frontend", args.demo, args.address,
                     prepare_voice=True)

    url = f"http://localhost:{args.port}"
    print(f"\nSlotcar Manager läuft: {url}" + ("  (Simulation)" if args.demo else ""))
    if args.lan:
        print(f"Tablet im selben WLAN:  http://{lan_ip()}:{args.port}  (ohne Passwort erreichbar)")
    if not args.no_browser:
        threading.Timer(1.0, webbrowser.open, [url]).start()
    server = uvicorn.Server(uvicorn.Config(
        app, host="0.0.0.0" if args.lan else "127.0.0.1", port=args.port, log_level="warning",
        timeout_graceful_shutdown=3))
    app.state.quit = lambda: setattr(server, "should_exit", True)
    server.run()
    print("Slotcar Manager beendet.", flush=True)
    # A Bluetooth thread that is still connecting must not keep the process alive.
    os._exit(0)


if __name__ == "__main__":
    try:
        main()
    except BaseException as exc:
        stopped = isinstance(exc, KeyboardInterrupt) or (
            isinstance(exc, SystemExit) and not isinstance(exc.code, str))
        if not FROZEN or stopped:
            raise
        # A double-clicked .exe closes its window at once: keep the message readable.
        if isinstance(exc, SystemExit):
            print(exc.code)
        else:
            traceback.print_exc()
        input("\nEnter zum Schließen ")
        sys.exit(1)
