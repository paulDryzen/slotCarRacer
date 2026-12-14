# Anleitung

Vom leeren PC bis zum ersten Rennen. Zum Ausprobieren braucht ihr keine Bahn.

## 1. Was ihr braucht

| Zum Ausprobieren | Für die echte Bahn zusätzlich |
|---|---|
| Windows 10 oder 11 | Carrera Digital 124 oder 132 mit Control Unit |
| Python 3.11 oder neuer | Carrera AppConnect |
| Edge, Chrome oder Firefox | Bluetooth am PC |

> Die App ist bisher mit der Simulation getestet, noch nicht im Rennbetrieb an einer echten Bahn.

## 2. Installieren

1. Python von [python.org](https://www.python.org/downloads/) installieren. Dabei den Haken bei
   **Add python.exe to PATH** setzen.
2. Auf der GitHub-Seite **Code → Download ZIP** wählen und entpacken (oder das Repo mit `git clone` holen).
3. Im entpackten Ordner mit der rechten Maustaste **Im Terminal öffnen** wählen.
4. Diese beiden Befehle nacheinander ausführen:

```powershell
python -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Das ist nur einmal nötig.

## 3. Starten und beenden

Ohne Bahn, mit simulierten Autos:

```powershell
.\.venv\Scripts\python.exe main.py --demo
```

Mit Bahn:

```powershell
.\.venv\Scripts\python.exe main.py
```

Der Browser öffnet sich auf `http://localhost:8000`. Beenden mit dem Knopf **Beenden** oben rechts oder mit
`Strg+C` im Terminal.

Simulation und echte Bahn haben getrennte Daten. Ihr könnt also in der Simulation alles ausprobieren, ohne
die echte Statistik zu verändern.

## 4. Einrichten

Beim ersten Start gibt es Platzhalter. Die könnt ihr bearbeiten oder löschen.

- **Fahrer:** Name, Farbe und optional ein **Ansage-Name**. Den spricht der Kommentator, falls der Name
  anders klingen soll als er geschrieben wird.
- **Autos:** Marke, Name, Startnummer sowie Speed, Bremse und Tank.
- **Strecken:** Name und Länge in Metern. Rekorde werden je Strecke geführt.

### Fotos der Autos

1. Die Bilder in den Ordner `data\autos` kopieren (entsteht beim ersten Start). Querformat 2:1 passt am besten.
2. Unter **Autos** beim Auto **Bearbeiten** wählen und bei **Bild-URL** z. B. `/autos/mein-auto.jpg` eintragen.

## 5. Ein Rennen fahren

1. Unter **Rennen** Strecke und Modus wählen: Rundenrennen oder Zeitrennen.
2. Je Regler den Haken setzen und Fahrer und Auto wählen. Die Reihenfolge muss zur Codierung der Autos passen.
3. **Rennen starten**. Speed und Bremse werden vorher an die Bahn gesendet, dann läuft die Startampel.

Während des Rennens:

| Knopf / Taste | Wirkung |
|---|---|
| **Pause / Start** | Bahn anhalten und weiterfahren |
| **Werten** | Rennen vorzeitig beenden und speichern |
| **Abbrechen** | Rennen verwerfen |
| **TV-Modus** | Große Ansicht ohne Menü, zurück mit `Esc` |
| `1` bis `6` | Abflug für diesen Regler melden |

In der Zeitentafel ist **lila** die schnellste Runde des Rennens und **grün** die persönliche Bestzeit.
Der Ring zeigt eine **geschätzte** Position, denn die Bahn meldet Autos nur an der Ziellinie. Dauert eine Runde
deutlich länger als der Schnitt, zählt die App das als Abflug. Die Schwelle steht bei **Unfall ab × Schnitt**.

## 6. Autos angleichen

Manche Autos sind schneller als andere. So findet ihr passende Speed-Werte:

1. Unter **Rennen** die Strecke wählen.
2. Unter **Kalibrierung** Fahrer, Regler und Autos wählen und **Kalibrierung starten**. Bei der ersten Messung
   fahren alle Autos auf der höchsten Stufe.
3. Immer nur ein Auto auf die Bahn stellen, **Auto steht bereit** drücken und die Runden fahren.
4. Am Ende **Vorschlag bei den Autos speichern**.
5. Zur Kontrolle noch einmal mit „gespeicherter Wert je Auto“ messen. Ab dann rechnet die App mit der
   gemessenen Wirkung einer Stufe.

Wichtig: derselbe Fahrer und derselbe Regler für alle Autos, sonst ist der Vergleich wertlos.

## 7. Kommentator

Der Kommentator spricht beim Start, bei Abflügen, Führungswechseln, Bestzeiten und im Ziel, dazwischen in
Abständen eine kurze Zusammenfassung.

- **Ton hören:** einmal in die Seite klicken, sonst bleibt der Browser stumm. Oben rechts unter **Ton** lässt
  sich die Sprachausgabe je Gerät abschalten.
- **Stimme:** Standard ist die Stimme eures Browsers. Sie funktioniert ohne Internet.
- **Eigene Sprüche:** Unter **Kommentator** steht ein Spruch pro Zeile. Mit **Anhören** probieren, mit
  **Speichern** übernehmen.
- **Platzhalter:** `{name}` Fahrer, `{other}` der andere Fahrer, `{pos}` Position, `{count}` Anzahl Abflüge,
  `{left}` Restrunden, `{track}` Strecke, `{gap}` Abstand, `{time}` Rundenzeit. Welche wo gelten, steht über
  dem jeweiligen Feld.

### Online-Stimmen (freiwillig)

Unter **Kommentator → Stimme** lassen sich natürlicher klingende Stimmen wählen. Dafür gilt:

- Sie laufen über `edge-tts`, eine **inoffizielle** Schnittstelle zu Microsoft. Sie kann jederzeit ausfallen,
  die Nutzung ist auf eigenes Risiko.
- Jeder neue Satz **samt Fahrernamen** wird dafür an Microsoft geschickt.
- Die App bereitet die Sätze für die Fahrer in den Reglern im Hintergrund vor und speichert sie in
  `data\audio\cache`.

## 8. Statistik

Unter **Statistik** stehen Rennen, Streckenrekorde sowie Auswertungen je Fahrer und Auto. Jedes Rennen lässt
sich als CSV oder JSON herunterladen.

## 9. Tablet als zweite Anzeige

```powershell
.\.venv\Scripts\python.exe main.py --lan
```

Dann am Tablet `http://<IP-Adresse-des-PCs>:8000` öffnen. Die IP-Adresse zeigt `ipconfig`. Es gibt **kein
Passwort**, also nur im eigenen Heimnetz benutzen.

## 10. Daten sichern

Alles Eigene liegt im Ordner `data`: Fahrer, Rennen, Sprüche und Autofotos. Zum Sichern oder Umziehen den
ganzen Ordner kopieren, am besten bei beendeter App.

## 11. Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| Meldung, dass der Port belegt ist | Die App läuft noch. Dort **Beenden**, oder mit `--port 8080` starten. |
| „Bahn nicht verbunden“ | Offizielle Carrera-App schließen (der AppConnect nimmt nur eine Verbindung an), Bluetooth einschalten, AppConnect prüfen. Maus über die Anzeige zeigt den Fehler. |
| Bahn wird nicht gefunden | Adresse direkt angeben: `main.py --address AA:BB:CC:DD:EE:FF` |
| Kein Ton | Einmal in die Seite klicken, unter **Ton** die Sprachausgabe einschalten, Lautstärke prüfen. |
| Online-Stimme schweigt | Internet prüfen. Fällt der Dienst aus, spricht die Browser-Stimme. |
| `python` wird nicht gefunden | Python neu installieren und den PATH-Haken setzen, danach das Terminal neu öffnen. |

### Erste Prüfung an der echten Bahn

- [ ] Oben steht „Bahn verbunden“.
- [ ] **Bahn Start/Stop** schaltet die Startampel.
- [ ] Beim Rennstart läuft die Ampel in App und Control Unit gleich, danach zählen Runden.
- [ ] Regler 1 in der App ist Regler 1 an der Bahn.
- [ ] **Werte auf Bahn übertragen**: Speed 3 gegen Speed 10 ist beim Fahren deutlich spürbar.
- [ ] Ist Speed 15 schneller als 10? Wenn ja, unter **Kalibrierung** die höchste Speed-Stufe auf 15 stellen.
- [ ] Mit Wireless-Reglern gehen keine Runden verloren oder werden doppelt gezählt.
