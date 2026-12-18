"use strict";
/*
 * 01-daten-und-zustand.js
 *
 * Grundlagen: Maße der Schienen (TYPES), Teilekatalog, Programmzustand (state),
 * Speichern im Browser, Zusatzschienen, Raumform (Rechteck/L) und Zufallszahlen.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

const HW = 9.9,
  LANE = 4.95,
  RAMP = 90,
  D2R = Math.PI / 180;
const cosd = a => Math.cos(a * D2R),
  sind = a => Math.sin(a * D2R);
const TYPES = [{
  id: 'std',
  grp: 'g',
  name: 'Standardgerade',
  code: 'D',
  kind: 'S',
  len: 34.5,
  def: 13,
  slot: 0,
  art: '20509',
  pack: 4,
  exMax: 8
}, {
  id: 'cu',
  grp: 'g',
  name: 'Control Unit',
  sub: 'Anschlussgerade · zählt als D',
  code: 'CU',
  kind: 'S',
  len: 34.5,
  def: 1,
  max: 1,
  slot: 0,
  art: '30352'
}, {
  id: 'quarter',
  grp: 'g',
  name: '1/4-Gerade',
  code: 'G',
  kind: 'S',
  len: 8.625,
  def: 2,
  slot: 2,
  art: '20612',
  pack: 2,
  exMax: 4
}, {
  id: 'third',
  grp: 'g',
  name: '1/3-Gerade',
  code: '1/3',
  kind: 'S',
  len: 11.5,
  def: 0,
  ext: true,
  slot: 1,
  art: '20611',
  pack: 2,
  exMax: 4
}, {
  id: 'x',
  grp: 'g',
  name: 'Kreuzung',
  code: 'X',
  kind: 'S',
  len: 34.5,
  def: 0,
  ext: true,
  slot: 0,
  cross: true,
  art: '20517',
  pack: 2,
  exMax: 1,
  sub: '34,5 cm · die Spuren tauschen die Seite'
}, {
  id: 'cl', // Slotcar Manager: Check Lane, a straight with a sensor for split times
  grp: 'g',
  name: 'Check Lane',
  sub: 'Zwischenzeit · zählt als D',
  code: 'CL',
  kind: 'S',
  len: 34.5,
  def: 0,
  max: 2,
  slot: 0,
  art: '30371'
}, {
  id: 'dw',
  grp: 'w',
  name: 'Doppelweiche',
  code: 'C',
  kind: 'W',
  len: 69,
  def: 1,
  slot: 3,
  art: '30347',
  pack: 1,
  exMax: 1
}, {
  id: 'wl',
  grp: 'w',
  name: 'Weiche links',
  code: 'WL',
  kind: 'W',
  len: 69,
  def: 1,
  slot: 3,
  art: '30343',
  pack: 1,
  exMax: 1
}, {
  id: 'wr',
  grp: 'w',
  name: 'Weiche rechts',
  code: 'WR',
  kind: 'W',
  len: 69,
  def: 1,
  slot: 3,
  art: '30345',
  pack: 1,
  exMax: 1
}, {
  id: 'c1',
  grp: 'c',
  name: 'Kurve 1/60°',
  code: 'E',
  kind: 'C',
  r: 29.7,
  ang: 60,
  def: 2,
  art: '20571',
  pack: 3,
  exMax: 3
}, {
  id: 'c1s',
  grp: 'c',
  name: 'Kurve 1/30°',
  code: 'E30',
  kind: 'C',
  r: 29.7,
  ang: 30,
  def: 0,
  ext: true,
  art: '20577',
  pack: 6,
  exMax: 6
}, {
  id: 'c2',
  grp: 'c',
  name: 'Kurve 2/30°',
  code: 'F',
  kind: 'C',
  r: 49.5,
  ang: 30,
  def: 24,
  art: '20572',
  pack: 6,
  exMax: 6
}, {
  id: 'c3',
  grp: 'c',
  name: 'Kurve 3/30°',
  code: 'K3',
  kind: 'C',
  r: 69.3,
  ang: 30,
  def: 0,
  ext: true,
  art: '20573',
  pack: 6,
  exMax: 6
}, {
  id: 'c4',
  grp: 'c',
  name: 'Kurve 4/15°',
  code: 'K4',
  kind: 'C',
  r: 89.1,
  ang: 15,
  def: 0,
  ext: true,
  art: '20578',
  pack: 12,
  exMax: 12
}, {
  id: 'b2',
  grp: 'c',
  name: 'Steilkurve 2/30°',
  code: 'SF',
  kind: 'C',
  r: 49.5,
  ang: 30,
  def: 0,
  ext: true,
  bank: true,
  art: '20575',
  pack: 6,
  exMax: 6
}, {
  id: 'b3',
  grp: 'c',
  name: 'Steilkurve 3/30°',
  code: 'SK3',
  kind: 'C',
  r: 69.3,
  ang: 30,
  def: 0,
  ext: true,
  bank: true,
  art: '20576',
  pack: 6,
  exMax: 6
}, {
  id: 'b4',
  grp: 'c',
  name: 'Steilkurve 4/15°',
  code: 'SK4',
  kind: 'C',
  r: 89.1,
  ang: 15,
  def: 0,
  ext: true,
  bank: true,
  art: '20579',
  pack: 6,
  exMax: 6
}, ];
/* Carrera pieces for this track system that the planner cannot lay out (shown in the catalogue for completeness) */
const CAT_INFO = [{
  art: '30362–30365',
  name: 'Spurwechselkurven (links/rechts, innen↔außen)',
  why: 'Kurve mit Spurwechsel, Radius 1. Die genauen Maße sind nicht veröffentlicht, deshalb plant das Tool sie nicht ein.'
}, {
  art: '30356',
  name: 'Pit Lane (Boxengasse)',
  why: 'Einspurige Nebenstrecke neben der Fahrbahn, braucht eine eigene Planung.'
}, {
  art: '30341',
  name: 'Erweiterung PitStop-Lane',
  why: 'Einspurige Gerade, nur für die Boxengasse.'
}, {
  art: '30373',
  name: 'Schikane',
  why: 'Spezielles Fahrbahnteil, Maße nicht veröffentlicht.'
}, {
  art: '30350 / 30351',
  name: 'Engstelle links / rechts (digital)',
  why: 'Verengt auf eine Spur, Maße nicht veröffentlicht.'
}, {
  art: '20516',
  name: 'Engstelle (analog)',
  why: 'Verengt auf eine Spur, nicht für die Digital-Weichenlogik geplant.'
}, {
  art: '20587',
  name: 'Überfahrt',
  why: 'Brücke zum Spurlängenausgleich über 4 Geraden. Gleiche Wirkung hat die planbare Kreuzung.'
}, {
  art: '20613',
  name: 'Haarnadelkurve',
  why: 'Spitzkehren-Set, Maße nicht veröffentlicht.'
}, {
  art: '30360',
  name: 'Adapter Unit',
  why: 'Anschlussgerade für Zubehör (34,5 cm). Zählt wie eine Standardgerade, trag sie bei Bedarf dort ein.'
}, {
  art: '30368 / 30361',
  name: 'Einspur-Adapterschiene, Tank Adapter Unit',
  why: 'Zubehör für die Boxengasse.'
}, {
  art: '30370',
  name: 'Multilane',
  why: 'Startaufstellung für bis zu 6 Autos, kein Streckenteil im engeren Sinn.'
}, {
  art: '30344',
  name: 'BlackBox',
  why: 'Ersatz für die Control Unit. Sie wird wie die Control Unit geplant.'
}, ];
const T = Object.fromEntries(TYPES.map(t => [t.id, t]));
TYPES.forEach(t => {
  if (t.kind === 'C') t.len = t.r * t.ang * D2R;
});
const GROUPS = [
  ['g', 'Geraden'],
  ['w', 'Weichen'],
  ['c', 'Kurven']
];
const SLOT_LEN = [34.5, 11.5, 8.625, 69];
const ROTS = [0, 15, 30, 45, 60, 75],
  RC = ROTS.map(cosd),
  RS = ROTS.map(sind);
const STORE = 'carrera-planer-v1';
const $ = s => document.querySelector(s);
const fmt = (n, d = 1) => n.toLocaleString('de-DE', {
  minimumFractionDigits: d,
  maximumFractionDigits: d
});

/* ---------- state ---------- */
const defaults = () => Object.fromEntries(TYPES.map(t => [t.id, t.def]));
const exDefaults = () => ({
  on: false,
  allow: Object.fromEntries(TYPES.filter(t => t.exMax).map(t => [t.id, true])),
  max: Object.fromEntries(TYPES.filter(t => t.exMax).map(t => [t.id, t.exMax]))
});
const state = {
  inv: defaults(),
  W: 400,
  D: 250,
  buf: 5,
  tol: 3,
  flat: false,
  allSw: true,
  even: false,
  labels: true,
  pref: 'mix',
  batch: null,
  shape: 'rect',
  cw: 150,
  cd: 100,
  corner: 'tr',
  ex: exDefaults(),
  showOwnExt: false,
  hist: [],
  hi: -1
};
const SAVE_KEYS = ['W', 'D', 'buf', 'tol', 'flat', 'allSw', 'even', 'labels', 'pref', 'shape', 'cw', 'cd', 'corner'];
try {
  const s = JSON.parse(localStorage.getItem(STORE) || 'null');
  if (s) {
    Object.assign(state.inv, s.inv || {});
    SAVE_KEYS.forEach(k => {
      if (s[k] !== undefined) state[k] = s[k];
    });
    if (s.ex && typeof s.ex === 'object') {
      state.ex.on = !!s.ex.on;
      Object.assign(state.ex.allow, s.ex.allow || {});
      Object.assign(state.ex.max, s.ex.max || {});
    }
  }
} catch (e) {}

function save() {
  try {
    const o = {
      inv: state.inv,
      ex: state.ex
    };
    SAVE_KEYS.forEach(k => o[k] = state[k]);
    localStorage.setItem(STORE, JSON.stringify(o));
  } catch (e) {}
}
/* own parts plus the extra parts the generator may buy (if that mode is on) */
function effInv() {
  const e = {
    ...state.inv
  };
  if (state.ex.on)
    for (const t of TYPES)
      if (t.exMax && state.ex.allow[t.id]) e[t.id] += Math.max(0, state.ex.max[t.id] | 0);
  return e;
}
/* pieces of a layout that are not covered by the own parts list */
function buyList(used) {
  return TYPES.map(t => ({
    t,
    n: Math.max(0, (used[t.id] || 0) - (state.inv[t.id] || 0))
  })).filter(b => b.n > 0);
}
const buyCount = used => buyList(used).reduce((s, b) => s + b.n, 0);
/* indices of the pieces beyond the own parts list (counted from the Control Unit on): these have to be bought */
function buyMarks(pieces) {
  const left = {
      ...state.inv
    },
    s = new Set();
  pieces.forEach((p, i) => {
    if ((left[p.id] || 0) > 0) left[p.id]--;
    else s.add(i);
  });
  return s;
}
/* room: W × D, optionally an L (a corner cut out). corner: t/b = far/near wall in the plan, l/r = left/right */
function roomCut() {
  return state.shape === 'L' ? {
    w: state.cw,
    d: state.cd,
    corner: state.corner
  } : null;
}

function cutGeo(W, D, cut) {
  if (!cut) return null;
  const right = cut.corner[1] === 'r',
    top = cut.corner[0] === 't';
  return {
    x0: right ? W - cut.w : 0,
    x1: right ? W : cut.w,
    y0: top ? D - cut.d : 0,
    y1: top ? D : cut.d,
    sx: right ? 1 : -1,
    sy: top ? 1 : -1,
    ix: right ? W - cut.w : cut.w,
    iy: top ? D - cut.d : cut.d
  };
}

function roomPoly(W, D, C) {
  if (!C) return [
    [0, 0],
    [W, 0],
    [W, D],
    [0, D]
  ];
  const right = C.sx > 0,
    top = C.sy > 0,
    cx = C.ix,
    cy = C.iy;
  return top && right ? [
      [0, 0],
      [W, 0],
      [W, cy],
      [cx, cy],
      [cx, D],
      [0, D]
    ] : top ? [
      [0, 0],
      [W, 0],
      [W, D],
      [cx, D],
      [cx, cy],
      [0, cy]
    ] :
    right ? [
      [0, 0],
      [cx, 0],
      [cx, cy],
      [W, cy],
      [W, D],
      [0, D]
    ] : [
      [cx, 0],
      [W, 0],
      [W, D],
      [0, D],
      [0, cy],
      [cx, cy]
    ];
}
const CORNER_TXT = {
  tr: 'oben rechts',
  tl: 'oben links',
  br: 'unten rechts',
  bl: 'unten links'
};

function roomText(W, D, cut, short) {
  const base = fmt(W, 0) + ' × ' + fmt(D, 0) + ' cm';
  return cut ? (short ? 'L ' + base : 'L-Form ' + base + ', ohne ' + fmt(cut.w, 0) + ' × ' + fmt(cut.d, 0) + ' cm ' + CORNER_TXT[cut.corner] + ' im Plan') : base;
}
/* how far a point reaches into the cut-out corner (0 = outside) */
const cutDepth = (C, x, y) => {
  const a = C.sx * (x - C.ix),
    b = C.sy * (y - C.iy);
  return a > 0 && b > 0 ? Math.min(a, b) : 0;
};

function segCutDepth(C, ax, ay, bx, by) {
  const A1 = C.sx * (ax - C.ix),
    A2 = C.sy * (ay - C.iy),
    B1 = C.sx * (bx - ax),
    B2 = C.sy * (by - ay);
  let d = Math.max(0, Math.min(A1, A2), Math.min(A1 + B1, A2 + B2));
  if (Math.abs(B1 - B2) > 1e-9) {
    const t = (A2 - A1) / (B1 - B2);
    if (t > 0 && t < 1) d = Math.max(d, Math.min(A1 + t * B1, A2 + t * B2));
  }
  return d;
}

/* ---------- rng helpers ---------- */
function mulberry32(a) {
  return function() {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const ri = (rng, a, b) => a + Math.floor(rng() * (b - a + 1));
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];

function shuffle(rng, a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
