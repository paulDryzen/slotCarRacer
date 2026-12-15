"""Carrera Streckenplaner – zum Einbinden in eigene Python-Programme.

Der Planer selbst ist eine Web-Anwendung (HTML, CSS, JavaScript im Ordner ``web/``).
Dieses Modul stellt sie für Python bereit, ohne zusätzliche Pakete:

    import streckenplaner

    # 1) Im Standard-Browser öffnen (startet einen kleinen lokalen Webserver)
    streckenplaner.im_browser_oeffnen()

    # 2) Nur den Server starten, z. B. für eine eigene Oberfläche
    server, url = streckenplaner.server_starten(port=8765)
    print(url)            # http://127.0.0.1:8765/
    ...
    server.shutdown()

    # 3) Alles in EINEM HTML-Text, z. B. für Qt (QWebEngineView.setHtml),
    #    pywebview (html=...), Jupyter (IPython.display.HTML) oder zum Speichern
    html = streckenplaner.html_komplett()

    # 4) In einem eigenen Fenster (nur wenn das Paket "pywebview" installiert ist)
    streckenplaner.im_fenster_oeffnen()

Kommandozeile:
    python streckenplaner.py                 öffnet den Planer im Browser
    python streckenplaner.py --port 8765     fester Port
    python streckenplaner.py --fenster       eigenes Fenster (pywebview)
    python streckenplaner.py --export planer.html   alles in eine Datei schreiben
"""
from __future__ import annotations

import argparse
import functools
import http.server
import re
import threading
import webbrowser
from pathlib import Path

__all__ = ["WEB_ORDNER", "index_pfad", "html_komplett", "server_starten", "im_browser_oeffnen", "im_fenster_oeffnen"]

WEB_ORDNER = Path(__file__).resolve().parent / "web"


def index_pfad() -> Path:
    """Pfad zur Startseite web/index.html."""
    return WEB_ORDNER / "index.html"


def html_komplett() -> str:
    """Gibt den ganzen Planer als eine einzige HTML-Seite zurück (CSS und JavaScript eingebettet).

    Praktisch, wenn ein Programm HTML-Text statt einer Adresse erwartet. Nur die Schriftarten
    werden weiterhin aus dem Internet geladen; ohne Internet greifen Ersatzschriften.
    """
    html = index_pfad().read_text(encoding="utf-8")

    def css_einbetten(m: re.Match) -> str:
        css = (WEB_ORDNER / m.group(1)).read_text(encoding="utf-8")
        return "<style>\n" + css + "</style>"

    def js_einbetten(m: re.Match) -> str:
        js = (WEB_ORDNER / m.group(1)).read_text(encoding="utf-8")
        return "<script>\n" + js.replace("</script", "<\\/script") + "</script>"

    html = re.sub(r'<link rel="stylesheet" href="(css/[^"]+)">', css_einbetten, html)
    html = re.sub(r'<script src="(js/[^"]+)"></script>', js_einbetten, html)
    return html


class _StillerHandler(http.server.SimpleHTTPRequestHandler):
    """Liefert die Dateien aus web/ aus, ohne jede Anfrage in die Konsole zu schreiben."""

    def log_message(self, *args) -> None:  # noqa: D401
        pass


def server_starten(port: int = 0, host: str = "127.0.0.1") -> tuple[http.server.ThreadingHTTPServer, str]:
    """Startet einen lokalen Webserver für den Planer in einem Hintergrund-Thread.

    port=0 wählt automatisch einen freien Port. Rückgabe: (server, url).
    Beenden mit ``server.shutdown()``. Der Server ist nur auf diesem Rechner erreichbar (127.0.0.1).
    """
    handler = functools.partial(_StillerHandler, directory=str(WEB_ORDNER))
    server = http.server.ThreadingHTTPServer((host, port), handler)
    threading.Thread(target=server.serve_forever, daemon=True, name="streckenplaner").start()
    return server, f"http://{host}:{server.server_address[1]}/"


def im_browser_oeffnen(port: int = 0) -> tuple[http.server.ThreadingHTTPServer, str]:
    """Startet den Server und öffnet den Planer im Standard-Browser."""
    server, url = server_starten(port)
    webbrowser.open(url)
    return server, url


def im_fenster_oeffnen(titel: str = "Carrera Streckenplaner", breite: int = 1400, hoehe: int = 950) -> None:
    """Öffnet den Planer in einem eigenen Desktop-Fenster. Braucht ``pip install pywebview``.

    Blockiert, bis das Fenster geschlossen wird.
    """
    try:
        import webview  # type: ignore
    except ImportError as fehler:
        raise RuntimeError("Für ein eigenes Fenster bitte zuerst 'pip install pywebview' ausführen.") from fehler
    server, url = server_starten()
    try:
        webview.create_window(titel, url, width=breite, height=hoehe)
        webview.start()
    finally:
        server.shutdown()


def _main() -> None:
    p = argparse.ArgumentParser(description="Carrera Streckenplaner starten")
    p.add_argument("--port", type=int, default=0, help="Port des lokalen Servers (Standard: automatisch)")
    p.add_argument("--fenster", action="store_true", help="in eigenem Fenster öffnen (braucht pywebview)")
    p.add_argument("--export", metavar="DATEI", help="ganzen Planer als eine HTML-Datei speichern und beenden")
    a = p.parse_args()

    if a.export:
        Path(a.export).write_text(html_komplett(), encoding="utf-8")
        print("gespeichert:", a.export)
        return
    if a.fenster:
        im_fenster_oeffnen()
        return
    server, url = im_browser_oeffnen(a.port)
    print("Streckenplaner läuft unter", url, "– beenden mit Strg+C")
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    _main()
