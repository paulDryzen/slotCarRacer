# Slotcar Manager

Rennen, Autoabstimmung und Statistik für Carrera Digital 124/132, lokal unter Windows.
Die Bahn wird über den **Carrera AppConnect** (Bluetooth) angesprochen, bedient wird im Browser.

> Privates Bastelprojekt. Kein offizielles Produkt und nicht mit dem Hersteller von Carrera verbunden;
> „Carrera“ und die Fahrzeugnamen sind Marken ihrer jeweiligen Inhaber.
>
> Stand: mit der Simulation getestet, **noch nicht an einer echten Bahn**.

Ausführliche Schritt-für-Schritt-Anleitung: **[docs/ANLEITUNG.md](docs/ANLEITUNG.md)**

## Installation

Python 3.11 oder neuer. In PowerShell im Projektordner:

```powershell
python -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

## Start

Ohne Bahn (Simulation):

```powershell
.\.venv\Scripts\python.exe main.py --demo
```

Mit Bahn:

```powershell
.\.venv\Scripts\python.exe main.py
```

Der Browser öffnet sich auf `http://localhost:8000`.
Beenden: Knopf **Beenden** oben rechts (nur am PC) oder `Strg+C` im Terminal.

| Option | Wirkung |
|---|---|
| `--demo` | Simulation, eigene Datenbank `data/demo.db` |
| `--lan` | auch für Tablet im selben WLAN. Ohne Passwort, nur im Heimnetz nutzen. Windows fragt ggf. nach der Firewall-Freigabe |
| `--address AA:BB:CC:DD:EE:FF` | AppConnect direkt ansprechen statt suchen |
| `--port 8080` | anderer Port |

Echte Daten liegen in `data/carrera.db`. Zum Sichern einfach die Datei kopieren.

## Rennen

1. Unter **Fahrer**, **Autos**, **Strecken** eure Daten anlegen.
2. Unter **Rennen** je Regler Fahrer und Auto wählen.
3. **Rennen starten**. Speed und Bremse werden vorher an die Bahn gesendet.

### Live-Ansicht

Zeitentafel wie in der Formel 1: Abstand zum Führenden, Intervall zum Vordermann, Überholpfeile,
lila = schnellste Runde im Rennen, grün = persönliche Bestzeit. Der Ring zeigt die **geschätzte**
Position (die CU meldet Autos nur an der Ziellinie).

- **Kommentator** (eigener Reiter): Stimme (Standard: die des Browsers, offline), Tempo, Tonhöhe, Häufigkeit, Effekte und alle
  Sprüche. Abflüge, Führungswechsel, Start und Ziel kommen sofort. **Ton** oben rechts schaltet je Gerät stumm.
  Wer möchte, wählt dort eine Online-Stimme. Sie braucht Internet und schickt jeden neuen Satz samt Namen an
  Microsoft, über `edge-tts` und damit über eine inoffizielle Schnittstelle: Nutzung auf eigenes Risiko. Dann werden für die Fahrer in den Reglern die Sätze beim Start der App und bei
  Änderungen im Hintergrund vorbereitet (4 Fahrer: rund 200 Clips, Stand unter **Kommentator**).
  Sätze mit Zeit oder Abstand entstehen erst im Rennen. Alles liegt in `data/audio/cache`. Fällt der Dienst aus,
  spricht die Browser-Stimme.
- **Autobilder** liegen in `data/autos`; beim Auto steht im Feld „Bild-URL“ z. B. `/autos/mein-auto.jpg`
  (Querformat 2:1 passt am besten).
- **TV-Modus**: Vollbild ohne Menü, zum Aufnehmen. Zurück mit `Esc`. Abflüge dann per Taste `1`–`6`.
- Angesagt wird der „Ansage-Name“ (unter **Fahrer** änderbar, falls ein Name anders klingen soll).

Unfälle: automatisch, wenn eine Runde länger als Schnitt × 1,6 dauert, oder per Button bzw. Taste `1`–`6`.

## Autos angleichen (Kalibrierung)

1. Strecke unter **Rennen** wählen.
2. Unter **Kalibrierung** Fahrer, Regler und Autos wählen. Erste Messung: alle auf höchster Stufe.
3. Jedes Auto einzeln fahren. Die erste Überfahrt startet die Uhr. Ausreißer (> 1,25 × Median) zählen nicht.
4. Vorschlag speichern.
5. Nochmal mit „gespeicherter Wert je Auto“ messen. Ab dann ist die Wirkung einer Stufe gemessen statt angenommen.

Das langsamste Auto ist die Referenz. Die Stufen sind grob, gleiche Zeiten auf die Tausendstel gibt es nicht.
Bremse wird nicht vorgeschlagen, sie ist unter **Autos** von Hand einstellbar.

## Erster Test an der Bahn

Offizielle Carrera-App vorher schließen: der AppConnect nimmt nur eine Verbindung an.

- [ ] Oben steht „Bahn verbunden“ (Fehlertext: Maus über das Feld halten).
- [ ] **Bahn Start/Stop** schaltet die Startampel.
- [ ] Rennstart: Ampel läuft in App und CU gleich, danach zählen Runden.
- [ ] Regler 1 in der App entspricht Regler 1 an der CU.
- [ ] **Werte auf Bahn übertragen**: Speed 3 gegen 10 ist beim Fahren deutlich spürbar.
- [ ] Ist Speed 15 schneller als Speed 10? Wenn ja, „Höchste Speed-Stufe“ auf 15 stellen. Wenn nein, bei 10 lassen.
- [ ] Wireless-Regler: keine verlorenen oder doppelten Runden.

## Bekannte Grenzen

- Gaswert und Weichentaste liefert die CU nicht. Deshalb gibt es keinen „Chaos-Button“.
- Eingestellte Werte lassen sich nicht aus der CU auslesen. Wer direkt an der CU verstellt, muss neu übertragen.
- Sektorzeiten nur mit Check Lane.
- „Tanken“ schaltet nur Anzeige und Warnung ein. Den Tankmodus selbst stellt man an der CU ein, dafür braucht es die Boxengasse.
- Rennen werden beim Ende gespeichert. Wird die App vorher geschlossen, ist das laufende Rennen weg.
- Sprachausgabe: je Gerät ein-/ausschaltbar. Auf dem Tablet ist sie anfangs aus. Ton gibt es erst nach einem Klick in die Seite.

## Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover tests
```

Kompletter Durchlauf über die HTTP-Schnittstelle (ca. 1 Minute, braucht zusätzlich `httpx`):

```powershell
.\.venv\Scripts\python.exe tests\check_api.py
```

## Aufbau

```
main.py            Start
backend/           db, hardware (BLE + Simulation), engine (Rennlogik), tuning, stats, app (API)
frontend/          Oberfläche ohne Build-Schritt
tests/
```

Eine `.exe` ohne Python-Installation ist vorbereitet (Pfade), aber noch nicht gebaut.

## Lizenz

MIT, siehe [LICENSE](LICENSE).

Die Bibliotheken werden bei der Installation geladen und haben eigene Lizenzen, unter anderem
[carreralib](https://github.com/tkem/carreralib) (MIT), FastAPI (MIT), Bleak (MIT), SQLAlchemy (MIT),
Uvicorn (BSD-3-Clause) und [edge-tts](https://github.com/rany2/edge-tts) (LGPL-3.0).
