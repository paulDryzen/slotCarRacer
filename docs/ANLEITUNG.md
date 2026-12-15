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
- **Autos:** Marke, Name, Startnummer, Speed, Bremse und Tank sowie der **Regler**, auf den das Auto codiert ist.
  Die Farbe des Reglers gilt in allen Anzeigen. **Alle Autos** setzt Werte oder die letzte Kalibrierung für alle.
- **Strecken:** Name und Länge in Metern, oder eine Strecke aus dem Planer übernehmen. Rekorde werden je Strecke geführt.

### Fotos der Autos

1. Die Bilder in den Ordner `data\autos` kopieren (entsteht beim ersten Start). Querformat 2:1 passt am besten.
2. Unter **Autos** beim Auto **Bearbeiten** wählen und bei **Bild-URL** z. B. `/autos/mein-auto.jpg` eintragen.

## 5. Ein Rennen fahren

1. Unter **Rennen** Strecke und Modus wählen: Rundenrennen, Zeitrennen oder „Ich bin zu blöd zum Fahren“
   (die drei langsamsten Runden je Fahrer zählen nicht).
2. Je Regler den Haken setzen und den Fahrer wählen. Das Auto gehört fest zum Regler.
3. **Rennen starten**. Speed und Bremse werden vorher an die Bahn gesendet, dann läuft die Startampel.

Während des Rennens:

| Knopf / Taste | Wirkung |
|---|---|
| **Pause / Start** | Bahn anhalten und weiterfahren |
| **Werten** | Rennen vorzeitig beenden und speichern |
| **Abbrechen** | Rennen verwerfen |
| **TV-Modus** | Große Ansicht ohne Menü, zurück mit `Esc` |
| **Kamera-Vollbild** | Kamerabild mit Rennanzeigen, zurück mit `Esc` |
| `1` bis `6` | Abflug für diesen Regler melden |

In der Zeitentafel ist **lila** die schnellste Runde des Rennens und **grün** die persönliche Bestzeit.
Der Ring zeigt eine **geschätzte** Position, denn die Bahn meldet Autos nur an der Ziellinie. Dauert eine Runde
deutlich länger als der Schnitt, zählt die App das als Abflug. Die Schwelle steht bei **Unfall ab × Schnitt**.

Bei einem **Fehlstart** zeigt die App einen Countdown und startet nach 30 Sekunden automatisch neu
(oder sofort mit **Jetzt neu starten**).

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
sich als CSV oder JSON herunterladen. Gibt es Videos zum Rennen, stehen sie darunter.

## 9. Streckenplaner

Unter **Planer** Raumgröße (Rechteck oder L-Form) eintragen und **Neue Strecke generieren** drücken. Es kommen
mehrere Varianten, die garantiert schließen und in den Raum passen. „Komplex“ bringt viele Kurven und Brücken.
Jede Variante wird gespeichert. Unter **Strecken** findet ihr alle wieder, mit ★ markiert ihr Favoriten.
Aus einer Strecke lassen sich eine Bauanleitung (PDF/HTML) und eine Rennstrecke machen.

## 10. Schienen

Unter **Schienen** steht euer Bestand. Mit − und + ändert ihr die Anzahl, **Schiene hinzufügen** trägt neue ein:
Artikelnummer (bekannte füllen Name und Typ selbst aus), Name, „Im Planer als“, Anzahl, Notiz und ein Foto.
Ohne Foto zeigt die App eine maßstäbliche Zeichnung. Der Planer rechnet mit der Summe je Schienentyp.
Zubehör wie Boxengasse oder Schikane tragt ihr als „Nicht planbar“ ein.

## 11. Kamera

1. Webcam am PC anschließen und die App dort im Browser öffnen (am Tablet geht die Kamera nicht).
2. Unter **Kamera** die Kamera wählen und **Kamera einschalten**. Der Browser fragt einmal nach der Erlaubnis.
3. Rennen werden ab dem Countdown automatisch aufgenommen, Abflüge bekommen ein Replay.

Die Videos liegen in `data\videos`. Ton ist nicht dabei. Das Browserfenster nicht minimieren, solange
aufgenommen wird.

## 12. Tablet als zweite Anzeige

```powershell
.\.venv\Scripts\python.exe main.py --lan
```

Dann am Tablet `http://<IP-Adresse-des-PCs>:8000` öffnen. Die IP-Adresse zeigt `ipconfig`. Es gibt **kein
Passwort**, also nur im eigenen Heimnetz benutzen.

## 13. Daten sichern

Alles Eigene liegt im Ordner `data`: Fahrer, Rennen, Strecken, Sprüche, Autofotos, Schienenfotos und Videos. Zum Sichern oder Umziehen den
ganzen Ordner kopieren, am besten bei beendeter App.

## 14. Wenn etwas nicht klappt

| Problem | Lösung |
|---|---|
| Meldung, dass der Port belegt ist | Die App läuft noch. Dort **Beenden**, oder mit `--port 8080` starten. |
| „Bahn nicht verbunden“ | Offizielle Carrera-App schließen (der AppConnect nimmt nur eine Verbindung an), Bluetooth einschalten, AppConnect prüfen. Maus über die Anzeige zeigt den Fehler. |
| Bahn wird nicht gefunden | Adresse direkt angeben: `main.py --address AA:BB:CC:DD:EE:FF` |
| Kein Ton | Einmal in die Seite klicken, unter **Ton** die Sprachausgabe einschalten, Lautstärke prüfen. |
| Online-Stimme schweigt | Internet prüfen. Fällt der Dienst aus, spricht die Browser-Stimme. |
| Kamera: „darf nicht benutzen“ | In der Adressleiste des Browsers die Kamera erlauben. Die App unter `http://localhost:8000` öffnen. |
| Kamera: „keine Kamera gefunden“ | Kamera einstecken, andere Programme mit Kamera (Videokonferenz) schließen. |
| `python` wird nicht gefunden | Python neu installieren und den PATH-Haken setzen, danach das Terminal neu öffnen. |

### Erste Prüfung an der echten Bahn

- [ ] Oben steht „Bahn verbunden“.
- [ ] **Bahn Start/Stop** schaltet die Startampel.
- [ ] Beim Rennstart läuft die Ampel in App und Control Unit gleich, danach zählen Runden.
- [ ] Regler 1 in der App ist Regler 1 an der Bahn.
- [ ] **Werte auf Bahn übertragen**: Speed 3 gegen Speed 10 ist beim Fahren deutlich spürbar.
- [ ] Ist Speed 15 schneller als 10? Wenn ja, unter **Kalibrierung** die höchste Speed-Stufe auf 15 stellen.
- [ ] Mit Wireless-Reglern gehen keine Runden verloren oder werden doppelt gezählt.
