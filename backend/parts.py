"""The track pieces the planner can lay out, and known Carrera article numbers.

PLAN_TYPES mirrors TYPES in streckenplaner/web/js/01-daten-und-zustand.js (id, geometry,
default count of the Mix 'n Race Volume 4 set). Every piece in the inventory points to one
of these ids, or to "" when the planner cannot use it (accessories, pit lane, ...). The
planner gets the sum per id as its parts list.
"""

PLAN_TYPES = [
    {"id": "std", "group": "Geraden", "name": "Standardgerade", "art": "20509", "default": 13,
     "kind": "S", "len": 34.5},
    {"id": "cu", "group": "Geraden", "name": "Control Unit (Anschlussgerade)", "art": "30352", "default": 1,
     "max": 1, "kind": "S", "len": 34.5, "cu": True},
    {"id": "quarter", "group": "Geraden", "name": "1/4-Gerade", "art": "20612", "default": 2,
     "kind": "S", "len": 8.625},
    {"id": "third", "group": "Geraden", "name": "1/3-Gerade", "art": "20611", "default": 0,
     "kind": "S", "len": 11.5},
    {"id": "x", "group": "Geraden", "name": "Kreuzung", "art": "20517", "default": 0,
     "kind": "S", "len": 34.5, "cross": True},
    {"id": "cl", "group": "Geraden", "name": "Check Lane (Zwischenzeit)", "art": "30371", "default": 0,
     "max": 2, "kind": "S", "len": 34.5},
    {"id": "dw", "group": "Weichen", "name": "Doppelweiche", "art": "30347", "default": 1,
     "kind": "W", "len": 69, "side": "both"},
    {"id": "wl", "group": "Weichen", "name": "Weiche links", "art": "30343", "default": 1,
     "kind": "W", "len": 69, "side": "left"},
    {"id": "wr", "group": "Weichen", "name": "Weiche rechts", "art": "30345", "default": 1,
     "kind": "W", "len": 69, "side": "right"},
    {"id": "c1", "group": "Kurven", "name": "Kurve 1/60°", "art": "20571", "default": 2,
     "kind": "C", "r": 29.7, "ang": 60},
    {"id": "c1s", "group": "Kurven", "name": "Kurve 1/30°", "art": "20577", "default": 0,
     "kind": "C", "r": 29.7, "ang": 30},
    {"id": "c2", "group": "Kurven", "name": "Kurve 2/30°", "art": "20572", "default": 24,
     "kind": "C", "r": 49.5, "ang": 30},
    {"id": "c3", "group": "Kurven", "name": "Kurve 3/30°", "art": "20573", "default": 0,
     "kind": "C", "r": 69.3, "ang": 30},
    {"id": "c4", "group": "Kurven", "name": "Kurve 4/15°", "art": "20578", "default": 0,
     "kind": "C", "r": 89.1, "ang": 15},
    {"id": "b2", "group": "Steilkurven", "name": "Steilkurve 2/30°", "art": "20575", "default": 0,
     "kind": "C", "r": 49.5, "ang": 30, "bank": True},
    {"id": "b3", "group": "Steilkurven", "name": "Steilkurve 3/30°", "art": "20576", "default": 0,
     "kind": "C", "r": 69.3, "ang": 30, "bank": True},
    {"id": "b4", "group": "Steilkurven", "name": "Steilkurve 4/15°", "art": "20579", "default": 0,
     "kind": "C", "r": 89.1, "ang": 15, "bank": True},
]
TYPE_IDS = {t["id"] for t in PLAN_TYPES}

# Article numbers the form fills in by itself: name and what the planner makes of it
KNOWN = [
    *({"art": t["art"], "name": t["name"], "plan_type": t["id"]} for t in PLAN_TYPES),
    {"art": "30360", "name": "Adapter Unit (Anschlussgerade)", "plan_type": "std"},
    {"art": "30344", "name": "BlackBox (Anschlussgerade)", "plan_type": "cu"},
    {"art": "30356", "name": "Pit Lane (Boxengasse)", "plan_type": ""},
    {"art": "30341", "name": "Erweiterung PitStop-Lane", "plan_type": ""},
    {"art": "30362", "name": "Spurwechselkurve links innen", "plan_type": ""},
    {"art": "30363", "name": "Spurwechselkurve links außen", "plan_type": ""},
    {"art": "30364", "name": "Spurwechselkurve rechts innen", "plan_type": ""},
    {"art": "30365", "name": "Spurwechselkurve rechts außen", "plan_type": ""},
    {"art": "30373", "name": "Schikane", "plan_type": ""},
    {"art": "30350", "name": "Engstelle links (digital)", "plan_type": ""},
    {"art": "30351", "name": "Engstelle rechts (digital)", "plan_type": ""},
    {"art": "20516", "name": "Engstelle (analog)", "plan_type": ""},
    {"art": "20587", "name": "Überfahrt", "plan_type": ""},
    {"art": "20613", "name": "Haarnadelkurve", "plan_type": ""},
    {"art": "30361", "name": "Tank Adapter Unit", "plan_type": ""},
    {"art": "30368", "name": "Einspur-Adapterschiene", "plan_type": ""},
    {"art": "30370", "name": "Multilane", "plan_type": ""},
]


def totals(parts) -> dict:
    """Pieces per planner type, capped where the planner allows only so many."""
    out = {t["id"]: 0 for t in PLAN_TYPES}
    for part in parts:
        if part.plan_type in out:
            out[part.plan_type] += part.count
    for t in PLAN_TYPES:
        if "max" in t:
            out[t["id"]] = min(out[t["id"]], t["max"])
    return out
