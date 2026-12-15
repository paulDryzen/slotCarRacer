# Carrera Streckenplaner

Ein Planungswerkzeug für die Carrera-Rennbahn **Digital 124, Set „Mix 'n Race Volume 4“ (20023632)**.
Es erzeugt maßstabsgetreue Streckenlayouts, die garantiert geschlossen sind und in den eigenen Raum passen.
Dazu kommen Bauanleitungen als PDF und HTML sowie ein simuliertes Testrennen mit KI-Fahrern.

Das Programm ist eine Web-Anwendung (HTML, CSS, JavaScript) und läuft komplett lokal im Browser,
ohne Server-Logik und ohne Installation. Das Python-Modul `streckenplaner.py` macht es in Python-Programmen nutzbar.

---

## Was das Programm kann

### 1. Strecken generieren
- Du gibst ein, welche Schienen du hast. Der Set-Bestand ist voreingestellt: 13 Standardgeraden,
  2 1/4-Geraden, Control Unit, Doppelweiche, Weiche links und rechts, 2 Kurven 1/60° und 24 Kurven 2/30°.
- Außerdem gibst du den Platz an: **Rechteck** oder **L-förmiger Raum** mit Breite, Tiefe, Aussparung und
  der fehlenden Ecke. Dazu kommen Randpuffer und Schließtoleranz.
- Der Generator liefert **10 verschiedene Varianten**, jede als kleine Vorschau. Ein Klick zeigt eine
  Variante groß im Plan.
- Jede Variante ist geprüft:
  - Sie schließt innerhalb der Toleranz (Standard ±3 cm, Winkel exakt).
  - Keine Schienen überschneiden sich, außer an höchstens einer Brücke mit 90 cm Rampen.
  - Sie passt samt Randpuffer in den Raum, beim L-Raum auch nicht in die Aussparung.
- Einstellbar:
  - Abwechslung, möglichst lange oder kompakte Strecke
  - mit oder ohne Überführung
  - alle Weichen einbauen

### 2. Zusatzschienen
- Ein Katalog listet alle Carrera-Schienen, die zu dieser Bahn passen, mit Artikelnummer und Packungsgröße.
  Die Teile passen auf Evolution, Digital 124 und Digital 132.
- Mit „Zusatzschienen einplanen“ darf der Generator Teile verwenden, die nicht im Set sind.
- Jedes Teil lässt sich abwählen, und du kannst begrenzen, wie viele davon höchstens dazukommen dürfen.
- Teile, die du dazukaufen musst, sind **rot markiert**: im Plan, in der Bauabfolge, in den Vorschaubildern
  und in der Anleitung. Eine **Einkaufsliste** zeigt Artikelnummern und Packungszahl.

### 3. Plan, Tauschen und Bauanleitung
- Der Plan ist maßstäblich, mit 10-cm-Raster, Randstreifen, Fahrtrichtung, Brücke, Weichen und Start/Ziel.
- Klickst du eine Schiene an, kannst du sie gegen eine andere tauschen oder ersetzen.
- Layouts lassen sich speichern, exportieren und importieren.
- Die Bauanleitung gibt es als **PDF** oder **HTML**. Sie enthält Eckdaten, die Teileliste, einen
  Übersichtsplan mit nummerierten Bauschritten und für jeden Schritt ein Bild.

### 4. Selbst bauen
- Du setzt Teile von Hand an. **R** dreht die Richtung der nächsten Kurve.
- Die ganze Strecke lässt sich **mit der Maus ziehen** oder mit den Pfeiltasten verschieben.
  **Q** und **E** drehen sie um 15°.
- Rückgängig und Wiederholen funktionieren mit Strg+Z und Strg+Y.
- **„Strecke prüfen“** testet, ob die Strecke geschlossen ist, ob sich Schienen überschneiden, ob sie in den
  Raum passt und ob die Teile reichen. Wenn nicht, schlägt das Tool eine kleine Optimierung vor, die die
  Form beibehält.
- **„Strecke vollenden“** schlägt ein passendes Endstück vor.
- Vorschläge erscheinen erst ausgegraut und werden nur nach Bestätigung übernommen.

### 5. Testrennen
- 2 bis 6 KI-Fahrer fahren gegeneinander, jeder mit eigenem Charakter (Blitz, Profi, Draufgänger, …).
- Simuliert werden Kurvenhaftung (niedrig, normal oder mit Magnet), Bremsen, Spurwechsel an den Weichen,
  Überholen, Abflüge und Auffahrunfälle. Auf der Kreuzung können Autos zusammenstoßen, Steilkurven haften besser.
- Die Schnellanalyse fährt 10 Rennen im Zeitraffer. Sie zeigt Gefahrenstellen mit Begründung,
  Überholstellen und Rundenzeiten.

---

## Ordnerstruktur

```
streckenplaner/
├── README.md               diese Erklärung
├── streckenplaner.py       Python-Modul zum Starten und Einbinden
├── aufteilen.py            erzeugt web/ neu aus der Ein-Datei-Version
└── web/
    ├── index.html          Seitenaufbau (alle Bedienelemente)
    ├── css/style.css       Aussehen, helles und dunkles Farbschema
    └── js/                 Programmlogik, wird in dieser Reihenfolge geladen
        ├── 01-daten-und-zustand.js   Schienenmaße, Teilekatalog, Zustand, Speichern, Raumform
        ├── 02-streckengenerator.js   Kurvenfolgen würfeln, Geraden per Simulated Annealing verteilen
        ├── 03-geometrie.js           Schienen aneinanderlegen, Überschneidungen, Brücke, Raum einpassen
        ├── 04-generieren.js          Knopf „Neue Strecke generieren“, Auswahl der 10 Varianten
        ├── 05-darstellung.js         Stückliste, Katalog, Zeichnen des Plans, Kennzahlen
        ├── 06-schienen-tauschen.js   Schienen im Plan tauschen und ersetzen
        ├── 07-selbst-bauen.js        Modus „Selbst bauen“ mit Prüfen, Vollenden, Optimieren
        ├── 08-gespeicherte-layouts.js Speichern, Laden, Export, Import
        ├── 09-bauanleitung.js        Anleitung als HTML und PDF (eigener PDF-Erzeuger)
        ├── 10-testrennen.js          Rennsimulation mit KI-Fahrern
        └── 11-bedienung.js           Verknüpft Knöpfe und Tasten, startet das Programm
```

Die JS-Dateien sind normale `<script>`-Dateien ohne Build-Schritt. Sie teilen sich einen gemeinsamen
Namensraum, deshalb ist die Reihenfolge in `index.html` wichtig.

---

## Starten

**Ohne Python:** `web/index.html` per Doppelklick im Browser öffnen. Chrome, Edge und Firefox funktionieren.

**Mit Python** (3.8 oder neuer, keine Zusatzpakete nötig):

```bash
python streckenplaner.py                  # öffnet den Planer im Standard-Browser
python streckenplaner.py --port 8765      # mit festem Port
python streckenplaner.py --export planer.html   # alles in EINE HTML-Datei schreiben
python streckenplaner.py --fenster        # eigenes Fenster, braucht: pip install pywebview
```

## In ein eigenes Python-Programm einbauen

```python
import streckenplaner

# a) Im Browser öffnen
server, url = streckenplaner.im_browser_oeffnen()

# b) Nur den lokalen Webserver starten (läuft im Hintergrund-Thread)
server, url = streckenplaner.server_starten(port=8765)   # -> "http://127.0.0.1:8765/"
# ... eigene Oberfläche zeigt url an ...
server.shutdown()

# c) Die ganze Anwendung als einen HTML-Text holen (CSS und JS eingebettet)
html = streckenplaner.html_komplett()
```

Beispiele für Variante c:

```python
# PyQt / PySide
from PySide6.QtWebEngineWidgets import QWebEngineView
view = QWebEngineView()
view.setHtml(html)

# pywebview
import webview
webview.create_window("Streckenplaner", html=html)
webview.start()

# Jupyter Notebook
from IPython.display import HTML, display
display(HTML(html))   # besser in einem iframe, da die Seite eigenes CSS mitbringt
```

**Hinweis zu Downloads:** PDF, HTML-Anleitung und Export nutzen den Download des Browsers. In eingebetteten
Ansichten wie Qt WebEngine oder pywebview musst du Downloads eventuell selbst freischalten. Bei Qt geht das
über das Signal `QWebEngineProfile.downloadRequested`. Im normalen Browser funktioniert alles direkt.

---

## Wie der Generator arbeitet (kurz)

1. **Kurvenfolge:** Zuerst wird eine Folge von Bögen gewürfelt. Möglich sind ein Rundkurs mit einzelnen
   Gegenkurven, ein symmetrischer Kurs, eine Form mit fünf Links- und einer Rechtskurve für L-Räume oder eine
   Acht mit Brücke. Alle Kurven liegen im 15°/30°-Raster, deshalb schließt der Winkel immer exakt.
2. **Geraden verteilen:** Ein Simulated-Annealing-Verfahren verteilt Standardgeraden, 1/4- und 1/3-Geraden
   und Weichen auf die Lücken zwischen den Bögen. Es minimiert dabei:
   - den Schließfehler
   - das Überstehen über den Raum (für mehrere Drehungen, beim L-Raum auch die Eindringtiefe in die Aussparung)
   - fehlende Weichen
   - zugekaufte Teile
3. **Prüfen und einpassen:** Die fertige Strecke wird Schiene für Schiene gelegt. Danach prüft das Tool
   Überschneidungen (höchstens eine Kreuzung als Brücke mit Rampen), dreht die Strecke in die beste Lage und
   setzt die Control Unit auf ein flaches Stück.
4. **Auswahl:** Aus etwa 30 gültigen Layouts werden 10 möglichst verschiedene ausgewählt.

Maße, mit denen gerechnet wird:
- Schienenbreite 19,8 cm, Spurabstand 9,9 cm
- Standardgerade 34,5 cm, Weichen 69 cm
- Kurve 1: r = 29,7 cm, Kurve 2: 49,5 cm, Kurve 3: 69,3 cm, Kurve 4: 89,1 cm (jeweils Mitte der Schiene)

## Gespeicherte Daten

Im normalen Browser speichert der Planer alles im `localStorage`:

| Schlüssel | Inhalt |
| --- | --- |
| `carrera-planer-v1` | Eingaben, Stückliste, Zusatzschienen |
| `carrera-planer-saved-v1` | gespeicherte Layouts |
| `carrera-planer-build-v1` | Stand im Modus „Selbst bauen“ |

Als Claude-Artifact landen gespeicherte Layouts stattdessen im Claude-Konto.

## Grenzen

- Spurwechselkurven, Boxengasse, Schikane, Engstellen und Haarnadelkurve plant das Tool nicht ein, weil ihre
  genauen Maße nicht veröffentlicht sind. Sie stehen nur zur Info im Katalog.
- Steilkurven werden mit demselben Grundriss wie normale Kurven gleicher Größe gerechnet.
- Packungsgrößen stammen von Händlerangaben (Stand Dezember 2026) und können sich ändern.
- Die Rennsimulation ist ein vereinfachtes Modell. Sie zeigt Tendenzen, keine exakten Rundenzeiten.

## Code ändern

`web/` ist die lesbare Fassung. Du kannst direkt dort weiterarbeiten.

Die Ein-Datei-Version `../carrera-streckenplaner.html` ist die, die als Artifact veröffentlicht ist.
Wird sie geändert, erzeugt `python aufteilen.py` den Ordner `web/` neu daraus.

Dabei rückt `aufteilen.py` den Code sauber ein, wenn die Pakete `jsbeautifier` und `cssbeautifier`
installiert sind (`pip install jsbeautifier cssbeautifier`). Ohne sie bleiben die Zeilen so dicht wie im Original.

## Quellen für das Schienensortiment

- [Komarek: Schienen Evolution](https://www.kfz-komarek.at/slotshop/schienen/exclusiv-evolution/)
- [Komarek: Schienen Digital 124/132](https://www.kfz-komarek.at/slotshop/schienen/d124-d132/)
- [myRacer: Digital-124-Weichen](https://www.myracer.de/DIGITAL-124/D124-Weichen:::129_202.html)
- [myRacer: Evolution-Kurven](https://www.myracer.de/EVOLUTION/EVO-Kurven:::1_15_107.html)
- [slotfun: Weiche links 30343](https://www.slotfun.de/Schienen-Zubehoer-Carrera/Digital-132/124-Zubehoer/Spurwechsler-digital/Carrera-Digital-132-124-Weiche-links-30343::3914.html)
- [digitalracing: Steilkurve 4/15°](https://www.digitalracing.de/Schienen-Zubehoer/Carrera-Schienenteile-1-24/Carrera-Evolution-Digital-124-132-Steilkurve-4-15-GRAD-6-teilig::615.html)
