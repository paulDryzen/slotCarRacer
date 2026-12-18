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
| `--data D:\Carrera\data` | anderer Datenordner (z. B. auf einem Netzlaufwerk) |

Echte Daten liegen in `data/carrera.db`. Zum Sichern einfach die Datei kopieren.

## Rennen

1. Unter **Fahrer**, **Autos**, **Strecken** eure Daten anlegen. Jedes Auto bekommt den Regler, auf den es
   codiert ist. Die Farbe in allen Anzeigen kommt vom Regler bzw. Auto, nur der Fahrer wechselt.
2. Unter **Rennen** je Regler den Fahrer wählen.
3. **Rennen starten**. Speed und Bremse werden vorher an die Bahn gesendet.

Modi: Rundenrennen, Zeitrennen und „Ich bin zu blöd zum Fahren“ (die drei langsamsten Runden je Fahrer
zählen nicht). Bei einem **Fehlstart** startet nach 30 s automatisch ein neuer Countdown.
Speed, Bremse und Tank lassen sich mit **Alle Autos** auf einmal setzen, ebenso die letzte Kalibrierung.

### Live-Ansicht

Zeitentafel wie in der Formel 1: Abstand zum Führenden, Intervall zum Vordermann, Überholpfeile,
lila = schnellste Runde im Rennen, grün = persönliche Bestzeit. Der Ring zeigt die **geschätzte**
Position (die CU meldet Autos nur an der Ziellinie und an Check Lanes), bei Strecken aus dem Planer in
dessen Darstellung.

Mit **Check Lane** (30371, bis zu zwei) gibt es Sektorzeiten: lila = schnellster Sektor im Rennen,
grün = eigene Bestzeit, gelb = langsamer, blass = vorige Runde. Die Reihenfolge der Check Lanes ermittelt die
App selbst, ihre Nummer ist egal. An der Check Lane springt der Punkt im Ring auf die echte Position.

- **Kommentator** (eigener Reiter): Stimme (Standard: die des Browsers, offline), Tempo, Tonhöhe, Häufigkeit, Effekte und alle
  Sprüche. Abflüge, Führungswechsel, Start und Ziel kommen sofort. **Ton** oben rechts schaltet je Gerät stumm.
  Wer möchte, wählt dort eine Online-Stimme. Sie braucht Internet und schickt jeden neuen Satz samt Namen an
  Microsoft, über `edge-tts` und damit über eine inoffizielle Schnittstelle: Nutzung auf eigenes Risiko. Dann werden für die Fahrer in den Reglern die Sätze beim Start der App und bei
  Änderungen im Hintergrund vorbereitet (4 Fahrer: rund 200 Clips, Stand unter **Kommentator**).
  Sätze mit Zeit oder Abstand entstehen erst im Rennen. Alles liegt in `data/audio/cache`. Fällt der Dienst aus,
  spricht die Browser-Stimme. ElevenLabs-Stimmen lassen sich außerhalb der App vorbereiten und in denselben
  Cache legen (`backend/voice.py`); fehlende Sätze spricht dann die Ersatzstimme.
- **Autobilder** liegen in `data/autos`; beim Auto steht im Feld „Bild-URL“ z. B. `/autos/mein-auto.jpg`
  (Querformat 2:1 passt am besten).
- **TV-Modus**: Vollbild ohne Menü, zum Aufnehmen. Zurück mit `Esc`. Abflüge dann per Taste `1`–`6`.
- Angesagt wird der „Ansage-Name“ (unter **Fahrer** änderbar, falls ein Name anders klingen soll).

Unfälle: automatisch, wenn eine Runde länger als Schnitt × 1,6 dauert, oder per Button bzw. Taste `1`–`6`.

## Streckenplaner und Schienen

Der Reiter **Planer** erzeugt maßstäbliche Streckenlayouts, die geschlossen sind und in den Raum passen
(Rechteck oder L-Form, bis zu 3 Brücken), mit Bauanleitung als PDF oder HTML. Auf Wunsch werden beide
Spuren möglichst gleich lang (Acht oder Kreuzung an passender Stelle). Check Lanes im Bestand setzt der
Generator so, dass sie die Runde in gleich lange Sektoren teilen. Jede erzeugte Strecke wird
gespeichert; unter **Strecken** lassen sie sich durchsuchen, mit ★ als Favorit markieren und für Rennen übernehmen.

Unter **Schienen** steht der eigene Bestand: das Set als Grundlage, weitere Schienen mit Artikelnummer, Anzahl,
Notiz und Foto (am Tablet direkt mit der Kamera). Jede Schiene zählt als eines der 17 Planer-Teile mit gleichen
Maßen, oder als „nicht planbar“ (Zubehör). Der Planer plant mit der Summe je Teil. Bekannte Carrera-Nummern
füllen Name und Typ selbst aus.

Der Streckenplaner (`streckenplaner/`) stammt vom Sohn des Autors und wurde für die App erweitert.

## Kamera

Unter **Kamera** zeigt die App eine Webcam mit Overlays: Positionen, Runde oder Restzeit, Flagge, Startampel,
schnellste Runde, Sieger und den Text des Kommentators. **Vollbild** geht auch aus dem laufenden Rennen.

- Rennen werden automatisch aufgenommen (Start mit dem Countdown, Ende kurz nach dem Ergebnis), dazu „Jetzt
  aufnehmen“ von Hand. Die Videos liegen in `data/videos` und stehen in der **Statistik** beim jeweiligen Rennen.
- Bei einem Abflug läuft ein **Replay** als Bild im Bild und wird als eigenes Video gespeichert.
- Ohne Kamera gibt es ein Testbild mit der Strecke und den Autos.

## Autos angleichen (Kalibrierung)

1. Strecke unter **Rennen** wählen.
2. Unter **Kalibrierung** Fahrer und Regler wählen. Jeder Regler fährt mit seinem fest zugeordneten Auto
   (unter **Autos → Regler-Belegung**). Erste Messung: alle auf höchster Stufe.
3. Ein Regler nach dem anderen fährt. Die erste Überfahrt startet die Uhr. Ausreißer (> 1,25 × Median) zählen nicht.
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
- Die Datenbank wird einmal am Tag beim Start nach `data/backups` gesichert (14 Tage).
- Rennen werden beim Ende gespeichert. Wird die App vorher geschlossen, ist das laufende Rennen weg.
- Kamera nur im Browser des PCs, an dem sie steckt (`http://localhost`), nicht am Tablet. Ton und Kommentator
  sind nicht in den Videos. Das Fenster darf nicht minimiert werden. Rund 20 MB je Minute bei 720p.
- Der Planer kann nur Schienen mit bekannten Maßen einbauen (keine Spurwechselkurven, Schikanen usw.).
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
backend/           db, hardware (BLE + Simulation), engine (Rennlogik), tuning, stats, parts (Schienen), app (API)
frontend/          Oberfläche ohne Build-Schritt (camera.js, parts.js, planer-bridge.js für den Planer)
streckenplaner/    Streckenplaner (Web-Anwendung, läuft unter /planer/)
tests/
```

Eine `.exe` ohne Python-Installation ist vorbereitet (Pfade), aber noch nicht gebaut.

## Lizenz

MIT, siehe [LICENSE](LICENSE).

Die Bibliotheken werden bei der Installation geladen und haben eigene Lizenzen, unter anderem
[carreralib](https://github.com/tkem/carreralib) (MIT), FastAPI (MIT), Bleak (MIT), SQLAlchemy (MIT),
Uvicorn (BSD-3-Clause) und [edge-tts](https://github.com/rany2/edge-tts) (LGPL-3.0).
