"""Default commentator sentences. Editable in the app (page "Kommentator").

Most sentences name nobody: every name placeholder multiplies the clips that
have to be generated ({name} by the number of drivers, {name} with {other} by
all pairs). Names are kept for the moments where it matters.

Placeholders: {name} {other} {pos} {count} {left} {sector} {track} {gap} {time}.
Sentences with {gap} or {time} cannot be prepared in advance.
"""


def _block(text: str) -> list[str]:
    return [line.strip() for line in text.strip().splitlines()]


DEFAULT_LINES = {
    "countdown": _block("""
        Achtung, die Ampel! Finger an den Drücker und bitte diesmal ohne Ausreden.
        Gleich geht's los! Wer jetzt noch nervös ist, hat allen Grund dazu.
        Ampel an! Versicherungen wurden leider keine abgeschlossen.
        Alle bereit? Egal, es geht trotzdem los.
        Tief durchatmen. Gleich wird aus Familie Konkurrenz!
        Die Startaufstellung steht. Die guten Vorsätze noch nicht.
        Letzte Chance, das Auto richtig herum auf die Bahn zu stellen!
        Ruhe im Wohnzimmer! Hier wird Geschichte geschrieben.
    """),
    "start": _block("""
        Und looos! Die Strecke ist freigegeben!
        Grün! Grün! Grün! Ab jetzt zählt keine Entschuldigung mehr!
        Die Meute ist los! Möge die Leitplanke mit euch sein!
        Sie sind unterwegs! Und noch liegen alle auf der Bahn, ein Wunder!
        Start frei! Wer bremst, verliert, und wer nicht bremst, auch!
        Abfahrt! Freundschaften ruhen bis zur Zielflagge.
        Los geht's! Vollgas und keine Gnade!
        Der Start ist durch! Niemand hat geheult. Noch nicht.
    """),
    "false_start": _block("""
        Fehlstart! Da konnte es wieder jemand nicht erwarten.
        Fehlstart! Die Ampel ist keine Empfehlung, Leute!
        Zurück auf Anfang! Manche Daumen haben ihren eigenen Willen.
        Fehlstart! Rot bedeutet Rot, auch im Wohnzimmer.
    """),
    "lead": _block("""
        {name} hat {other} abgezogen und liegt vorne!
        Tschüss {other}! {name} übernimmt und winkt nicht mal!
        Führungswechsel! Da hat wohl jemand kurz aufs Handy geschaut.
        Neue Spitze! Gleich ist bestimmt wieder das Auto schuld.
        Was für ein Manöver! Wir haben eine neue Nummer eins!
        Die Führung wechselt! Einer grinst, einer schwitzt.
    """),
    "overtake": _block("""
        Überholt! Höflich war das nicht.
        Da macht jemand freundlicherweise Platz. Dankeschön!
        Und zack, vorbei! Ging einfacher als gedacht.
        Außen rum! Frechheit siegt.
        Positionstausch! Einer freut sich, einer sucht Ausreden.
        Vorbeigeschoben! Den Rückspiegel hätte man gebraucht.
    """),
    "comeback": _block("""
        Die Aufholjagd läuft! Eben noch Letzter, jetzt geht's nach vorne!
        Totgesagte fahren länger! Da kommt jemand zurück.
        Da hat wohl jemand den Turbo gefunden!
        Das Feld wird von hinten aufgerollt! Alle mal zittern!
    """),
    "crash": _block("""
        {name} liegt im Kiesbett! Welch Überraschung.
        Abflug {name}! Die Kurve war aber auch wirklich sehr plötzlich da.
        Abflug! Freiwillig sah das nicht aus.
        Schwerkraft getestet. Ergebnis: funktioniert!
        Gas geben kann jeder, bremsen ist die Kunst!
        Eine Abkürzung quer durchs Wohnzimmer!
        Bumm! Da wollte jemand schauen, was hinter der Leitplanke ist.
        Da fliegt die Kiste! Bestimmt war da ein Krümel.
        Die Strecke ist der schwarze Teil!
        Einsatz für die Streckenposten!
    """),
    "crash_again": _block("""
        Schon wieder! Das wird langsam zum Hobby.
        Mal wieder im Aus. Überraschung: keine.
        Und noch ein Abflug! Gibt es dafür eigentlich Bonuspunkte?
        Der Teppich freut sich über den Stammgast.
        Abflüge werden hier gesammelt wie Briefmarken.
    """),
    "crash_leader": _block("""
        Drama an der Spitze! Der Führende fliegt ab!
        Nein! Nein! Nein! Die Führung einfach weggeworfen!
        In Führung liegend ins Kiesbett. Das tat allen weh, außer den anderen.
        Was für ein Geschenk! Die Spitze verabschiedet sich und alle sagen danke!
    """),
    "slow": _block("""
        Da macht jemand Kaffeepause auf der Strecke.
        Akku leer oder nur die Motivation?
        Schongang eingelegt. Sehr materialschonend!
        Eine Runde zum Vergessen.
    """),
    "best": _block("""
        Bestzeit für {name}! Wo kommt das denn her?
        Neue Bestzeit! Dopingkontrolle bitte!
        Lila Runde! Da hat jemand heimlich geübt.
        Wahnsinn! So schnell war heute noch niemand!
        Eine Fabelzeit, direkt in den Teppich gebrannt!
    """),
    "sector": _block("""
        Lila Sektor! Da brennt der Teppich.
        Zwischenzeit in Lila! Wenn das so weitergeht, fällt die Bestzeit.
        Schnellster Sektor im ganzen Rennen! Jetzt bloß nicht in der nächsten Kurve abfliegen.
        Die Check Lane glüht! So schnell war da noch keiner durch.
        Sektor {sector} in Bestzeit! Das sah verdammt gut aus.
        Lila im Sektor {sector}! Die Konkurrenz schaut ganz genau hin.
        {name} mit dem schnellsten Sektor! Da geht noch was.
        {name} fährt lila! Mal sehen, ob die ganze Runde hält.
    """),
    "record": _block("""
        Streckenrekord! {name} schreibt Geschichte!
        Rekord! Rekord! Da fährt jemand, als gäbe es kein Morgen!
        Holt die Geschichtsbücher raus! Neuer Streckenrekord!
        Streckenrekord! Wer hat denn da am Auto geschraubt?
    """),
    "gap": _block("""
        An der Spitze bleibt alles beim Alten. Die Verfolger sind herzlich eingeladen.
        Vorne wird gefahren, dahinter wird gehofft.
        Noch ist nichts entschieden! Wer verliert zuerst die Nerven?
        Die Spitze hält, die Verfolger lauern. Oder träumen. Schwer zu sagen.
        Hinten bitte aufwachen, das Gaspedal ist rechts!
    """),
    "dominance": _block("""
        Die Spitze fährt in einer eigenen Liga. Der Rest in einer anderen.
        Das ist kein Rennen mehr, das ist eine Vorführung!
        Vorne ist so weit weg, ihr braucht ein Fernglas!
        Vorne könnte man Kaffee holen und würde trotzdem gewinnen.
    """),
    "battle": _block("""
        Das ist eng! Am Heck klebt jemand wie Kaugummi!
        Nur ein Wimpernschlag Abstand! Nerven behalten!
        Nicht umdrehen! Da ist jemand direkt hinter dir!
        Was für ein Zweikampf! Das gibt Gesprächsstoff beim Abendessen!
        Stoßstange an Stoßstange! Hier schenkt sich keiner was!
        Einer drückt, einer schwitzt. Wunderschön!
    """),
    "lapped": _block("""
        Überrundet! Aber dabei sein ist ja alles.
        Da fährt jemand eine gemütliche Sonntagsfahrt, eine Runde zurück.
        Eine Runde Rückstand. Offiziell nennt man das Taktik.
        Blaue Flaggen! Bitte Platz machen für die Erwachsenen.
    """),
    "wild": _block("""
        So viele Abflüge! Die Treuekarte wird gestempelt.
        Die Streckenposten kennen manche schon mit Vornamen.
        Hier wird mehr Teppich gefahren als Bahn.
        Die Flugstunden summieren sich!
    """),
    "clean": _block("""
        Da fährt jemand noch ohne Abflug. Wird das etwa erwachsenes Fahren?
        Fehlerfrei unterwegs. Das ist fast schon verdächtig.
        Fährt wie auf Schienen. Ach so, das soll ja so sein.
    """),
    "halfway": _block("""
        Halbzeit! Noch kann sich alles drehen, vor allem die Autos!
        Die Hälfte ist geschafft! Wer jetzt hinten liegt, sollte langsam anfangen.
        Halbzeit auf der Bahn! Die Daumen glühen!
        Bergfest! Ab jetzt zählen die Nerven.
    """),
    "left": _block("""
        Noch {left} Runden! Jetzt bloß nicht nachdenken!
        {left} Runden noch! Die Spannung ist kaum auszuhalten!
        Die Runden werden knapp! Zeit für Heldentaten oder Abflüge.
        Endspurt! Alles ist möglich, sogar für die hinteren Plätze!
    """),
    "filler": _block("""
        Was für ein Rennen! Die Nachbarn fragen schon, was hier los ist.
        Konzentration pur. Oder sind alle nur eingeschlafen?
        Die Reifen qualmen! Gut, eigentlich nicht, aber fast.
        Hier schenkt sich keiner was. Nicht mal ein Lächeln.
        Experten sagen: Wer öfter auf der Bahn bleibt, ist schneller.
        Die Regie meldet: großes Kino im Wohnzimmer!
        Man hört nur das Surren der Motoren und leises Fluchen.
        Alle Fahrer behaupten später, ihr Regler habe geklemmt.
    """),
    "fuel": _block("""
        {name}, der Tank ist leer! Boxengasse, aber zackig!
        Tankwarnung! Gleich wird geschoben.
        Da fährt jemand nur noch mit guter Hoffnung. Ab an die Box!
    """),
    "last_lap": _block("""
        Zielflagge! Wer jetzt abfliegt, muss das Jahre lang hören!
        Die Zielflagge weht! Nerven, wo seid ihr?
        Letzte Meter! Jetzt oder nie!
        Die karierte Flagge! Bitte nicht kurz vor dem Ziel noch Unsinn machen!
    """),
    "forgive": _block("""
        Und jetzt wird gestrichen! Alle Ausrutscher sind vergessen.
        Die drei schlechtesten Runden verschwinden. Was für ein Glück für euch!
        Gnade vor Recht: Die langsamsten Runden zählen nicht!
    """),
    "win": _block("""
        Und {name} gewinnt! Was für eine Show! Kniet nieder!
        Sieg für {name}! Das wird jetzt wochenlang erzählt!
        Champion {name}! Der Abwasch wird heute von den anderen erledigt.
    """),
    "photo_finish": _block("""
        Fotofinish! So knapp war es noch nie!
        Um Haaresbreite! Da hätte kein Blatt dazwischen gepasst!
        Was für ein Herzschlagfinale! Ich brauche eine Pause!
    """),
    "runners_up": _block("""
        Platz zwei für {name}. Der erste Verlierer, aber ein sehr hübscher!
    """),
    "third": _block("""
        Bronze für {name}! Hauptsache aufs Foto.
    """),
    "loser": _block("""
        Rote Laterne für {name}. Das Auto war schuld, ganz bestimmt!
    """),
    "crasher": _block("""
        Bruchpilot des Rennens ist {name}. Die Leitplanke bedankt sich für den Besuch!
    """),
}
