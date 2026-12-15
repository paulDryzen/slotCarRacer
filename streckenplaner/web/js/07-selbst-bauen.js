"use strict";
/*
 * 07-selbst-bauen.js
 *
 * Modus "Selbst bauen": Teile ansetzen, Strecke verschieben/drehen, Rückgängig,
 * "Strecke prüfen", "Strecke vollenden" und Optimierungsvorschläge.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- own layout builder ---------- */
const BUILD_KEY = 'carrera-planer-build-v1';
const B = {
  on: false,
  loaded: false,
  list: [],
  start: null,
  dir: 1,
  sel: -1,
  hover: null,
  undo: [],
  redo: [],
  report: null,
  proposal: null,
  pl: null
};
const ADJ_IDS = ['std', 'quarter', 'third'].filter(id => T[id]);
const norm180 = a => ((a % 360) + 540) % 360 - 180;
const turnOf = list => list.reduce((s, p) => s + (T[p.id].kind === 'C' ? p.sign * T[p.id].ang : 0), 0);
const buildCx = () => ({
  inv: effInv(),
  own: state.inv,
  cut: roomCut(),
  W: state.W,
  D: state.D,
  buf: state.buf,
  tol: state.tol,
  flat: state.flat,
  allSw: false
});

function defaultStart() { // on the near wall, outside a cut-out corner
  const c = roomCut();
  let a = 0,
    b = state.W;
  if (c && c.corner[0] === 'b') {
    if (c.corner[1] === 'l') a = c.w;
    else b = state.W - c.w;
  }
  return {
    x: Math.round(a + (b - a) * 0.3),
    y: state.buf + HW + 6,
    h: 0
  };
}
/* pieces that stick out of the room or into the cut-out, as laid now */
function roomCheck(samples, cx) {
  const off = HW + cx.buf,
    C = cutGeo(cx.W, cx.D, cx.cut),
    bad = new Set();
  for (const q of samples) {
    const nx = -sind(q.h) * off,
      ny = cosd(q.h) * off;
    for (const s of [1, -1]) {
      const X = q.x + s * nx,
        Y = q.y + s * ny;
      if (X < -0.05 || Y < -0.05 || X > cx.W + 0.05 || Y > cx.D + 0.05 || (C && cutDepth(C, X, Y) > 0.05)) bad.add(q.pi);
    }
  }
  return bad;
}
const rngNow = () => mulberry32((Math.random() * 4294967296) >>> 0);
const sideTxt = s => s > 0 ? 'links' : 'rechts';

function freeCounts(list) {
  const f = effInv();
  list.forEach(p => f[p.id]--);
  return f;
}
/* lays out a piece list from a start pose in room coordinates */
function placeList(list, start) {
  const pieces = list.map(p => Object.assign({}, p));
  const geo = computeGeometry(pieces),
    c = cosd(start.h),
    s = sind(start.h);
  const tf = o => {
    const X = o.x * c - o.y * s + start.x,
      Y = o.x * s + o.y * c + start.y;
    o.x = X;
    o.y = Y;
    o.h = o.h + start.h;
  };
  geo.samples.forEach(tf);
  pieces.forEach(tf);
  let end = {
    x: start.x,
    y: start.y,
    h: start.h
  };
  if (pieces.length) {
    const q = pointOn(pieces[pieces.length - 1], 1);
    end = {
      x: q.x,
      y: q.y,
      h: q.h
    };
  }
  return {
    pieces,
    samples: geo.samples,
    total: geo.total,
    end
  };
}

function bboxOf(samples, off) {
  let a = 1e9,
    b = -1e9,
    c = 1e9,
    d = -1e9;
  for (const q of samples) {
    const nx = -sind(q.h) * off,
      ny = cosd(q.h) * off;
    for (const s of [1, -1]) {
      const X = q.x + s * nx,
        Y = q.y + s * ny;
      if (X < a) a = X;
      if (X > b) b = X;
      if (Y < c) c = Y;
      if (Y > d) d = Y;
    }
  }
  return {
    x: a,
    y: c,
    w: b - a,
    d: d - c
  };
}

function conflictPieces(samples, total, cx) {
  const N = samples.length,
    cl = 2 * HW + cx.buf,
    cl2 = cl * cl,
    minArc = Math.max(45, cl * 1.8),
    out = new Set();
  for (let i = 0; i < N; i++) {
    const A = samples[i];
    for (let j = i + 1; j < N; j++) {
      const Q = samples[j],
        ds = Q.s - A.s;
      if (ds < minArc || total - ds < minArc) continue;
      const dx = A.x - Q.x,
        dy = A.y - Q.y;
      if (dx * dx + dy * dy < cl2) {
        out.add(A.pi);
        out.add(Q.pi);
      }
    }
  }
  return out;
}

function buildStatus(pl) {
  const gap = Math.hypot(pl.end.x - B.start.x, pl.end.y - B.start.y),
    dh = norm180(pl.end.h - B.start.h);
  return {
    gap,
    dh,
    closed: B.list.length > 1 && gap <= state.tol + 0.01 && Math.abs(dh) <= 2
  };
}

function persistBuild() {
  try {
    localStorage.setItem(BUILD_KEY, JSON.stringify({
      list: B.list.map(p => ({
        id: p.id,
        sign: p.sign || 0
      })),
      start: B.start,
      dir: B.dir
    }));
  } catch (e) {}
}

function loadBuild() {
  B.loaded = true;
  try {
    const o = JSON.parse(localStorage.getItem(BUILD_KEY) || 'null');
    if (o && Array.isArray(o.list) && o.list.every(p => p && T[p.id]) && o.start && [o.start.x, o.start.y, o.start.h].every(v => isFinite(v))) {
      B.list = o.list.map(p => T[p.id].kind === 'C' ? {
        id: p.id,
        sign: p.sign < 0 ? -1 : 1
      } : {
        id: p.id
      });
      B.start = {
        x: +o.start.x,
        y: +o.start.y,
        h: +o.start.h
      };
      B.dir = o.dir < 0 ? -1 : 1;
      return;
    }
  } catch (e) {}
  B.list = state.inv.cu > 0 ? [{
    id: 'cu'
  }] : [];
  B.start = defaultStart();
}
const snapB = () => ({
  list: B.list.map(p => ({
    id: p.id,
    sign: p.sign
  })),
  start: Object.assign({}, B.start),
  sel: B.sel
});

function restoreB(s) {
  B.list = s.list;
  B.start = s.start;
  B.sel = Math.min(s.sel, B.list.length - 1);
  B.report = null;
  B.proposal = null;
  persistBuild();
  renderBuild();
}

function mutate(fn, msg) {
  B.undo.push(snapB());
  if (B.undo.length > 300) B.undo.shift();
  B.redo = [];
  fn();
  B.report = null;
  B.proposal = null;
  persistBuild();
  renderBuild();
  setAct(msg || '', msg ? 'ok' : undefined);
}

function undoB() {
  if (!B.undo.length) return;
  B.redo.push(snapB());
  restoreB(B.undo.pop());
  setAct('Rückgängig gemacht.');
}

function redoB() {
  if (!B.redo.length) return;
  B.undo.push(snapB());
  restoreB(B.redo.pop());
  setAct('Wiederhergestellt.');
}

function insertPiece(id) {
  if (freeCounts(B.list)[id] <= 0) {
    setAct('Keine freie „' + T[id].name + '“ mehr. Erhöhe die Anzahl oben in der Stückliste.', true);
    return;
  }
  const p = T[id].kind === 'C' ? {
    id,
    sign: B.dir
  } : {
    id
  };
  mutate(() => {
    const at = B.sel >= 0 ? B.sel + 1 : B.list.length;
    B.list.splice(at, 0, p);
    B.sel = B.sel >= 0 ? at : -1;
  });
}

function flipKey() {
  const s = B.sel >= 0 ? B.list[B.sel] : null;
  if (s && T[s.id].kind === 'C') {
    const i = B.sel;
    mutate(() => {
      B.list[i] = {
        id: s.id,
        sign: -s.sign
      };
    }, 'Kurve gedreht, jetzt nach ' + sideTxt(-s.sign) + '.');
  } else {
    B.dir = -B.dir;
    persistBuild();
    renderBuild();
  }
}

function deleteB() {
  if (!B.list.length) return;
  const i = B.sel >= 0 ? B.sel : B.list.length - 1,
    nm = pieceName(B.list[i]);
  mutate(() => {
    B.list.splice(i, 1);
    B.sel = B.sel >= 0 ? Math.min(i - 1, B.list.length - 1) : -1;
  }, nm + ' entfernt.');
}

function centeredStart(list, start) {
  const pl = placeList(list, start);
  if (!pl.samples.length) return defaultStart();
  const cut = roomCut();
  if (cut) {
    const f = placeL(edgePts(pl.samples, HW + state.buf), {
      W: state.W,
      D: state.D
    }, 0, cutGeo(state.W, state.D, cut));
    if (f) return {
      x: start.x + f.tx,
      y: start.y + f.ty,
      h: start.h
    };
  }
  const bb = bboxOf(pl.samples, HW + state.buf);
  return {
    x: start.x + (state.W - bb.w) / 2 - bb.x,
    y: start.y + (state.D - bb.d) / 2 - bb.y,
    h: start.h
  };
}

function centerB() {
  mutate(() => {
    B.start = centeredStart(B.list, B.start);
  }, roomCut() ? 'Strecke in die L-Fläche gelegt.' : 'Strecke mittig in die Fläche gelegt.');
}
/* turns the whole track about its middle; 90° steps also re-centre it */
function rotateB(deg) {
  deg = deg || 90;
  const pl = placeList(B.list, B.start),
    N = pl.samples.length; // pivot: centre of the track, so ↺ then ↻ lands exactly where it was
  const cx0 = N ? pl.samples.reduce((a, q) => a + q.x, 0) / N : B.start.x,
    cy0 = N ? pl.samples.reduce((a, q) => a + q.y, 0) / N : B.start.y;
  const dx = B.start.x - cx0,
    dy = B.start.y - cy0,
    c = cosd(deg),
    s = sind(deg);
  const st = {
    x: cx0 + dx * c - dy * s,
    y: cy0 + dx * s + dy * c,
    h: ((B.start.h + deg) % 360 + 360) % 360
  };
  mutate(() => {
    B.start = Math.abs(deg) === 90 ? centeredStart(B.list, st) : st;
  }, 'Strecke um ' + Math.abs(deg) + '° ' + (deg > 0 ? 'gegen den' : 'im') + ' Uhrzeigersinn gedreht.');
}
/* moves the whole track (start pose); key repeats share one undo step */
function nudgeB(dx, dy) {
  const now = performance.now();
  if (!(B.lastNudge && now - B.lastNudge < 1200)) {
    B.undo.push(snapB());
    if (B.undo.length > 300) B.undo.shift();
    B.redo = [];
  }
  B.lastNudge = now;
  B.start = {
    x: B.start.x + dx,
    y: B.start.y + dy,
    h: B.start.h
  };
  B.report = null;
  B.proposal = null;
  persistBuild();
  renderBuild();
  setAct('Strecke verschoben (' + fmt(B.start.x, 0) + ' / ' + fmt(B.start.y, 0) + ' cm). Mit gedrückter Maus ziehen geht auch.');
}
let bDrag = null;

function buildPointerDown(e) {
  if (!B.on || e.button !== 0 || !planGeom) return;
  bDrag = {
    x: e.clientX,
    y: e.clientY,
    start: Object.assign({}, B.start),
    snap: snapB(),
    moved: false,
    id: e.pointerId
  };
}

function buildPointerMove(e) {
  const d = bDrag;
  if (!d) return;
  const dx = e.clientX - d.x,
    dy = e.clientY - d.y;
  if (!d.moved) {
    if (Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    try {
      e.currentTarget.setPointerCapture(d.id);
    } catch (err) {}
    e.currentTarget.classList.add('dragging');
  }
  const sc = planGeom.scale;
  B.start = {
    x: d.start.x + dx / sc,
    y: d.start.y - dy / sc,
    h: d.start.h
  };
  B.report = null;
  B.proposal = null;
  drawBuild();
  renderBuildInfo();
  $('#bReport').innerHTML = '';
}

function buildPointerUp(e) {
  const d = bDrag;
  bDrag = null;
  if (!d || !d.moved) return;
  e.currentTarget.classList.remove('dragging');
  B.start = {
    x: Math.round(B.start.x),
    y: Math.round(B.start.y),
    h: B.start.h
  };
  B.undo.push(d.snap);
  if (B.undo.length > 300) B.undo.shift();
  B.redo = [];
  B.dragEnd = performance.now();
  persistBuild();
  renderBuild();
  setAct('Strecke verschoben. Mit „Rückgängig“ geht sie zurück.');
}

function fromPlan() {
  const lay = current();
  if (!lay) {
    setAct('Es gibt noch keinen Bauplan.', true);
    return;
  }
  const p0 = lay.pieces[0];
  mutate(() => {
    B.list = lay.pieces.map(p => T[p.id].kind === 'C' ? {
      id: p.id,
      sign: p.sign
    } : {
      id: p.id
    });
    B.start = {
      x: p0.x,
      y: p0.y,
      h: p0.h
    };
    B.sel = -1;
  }, 'Bauplan geladen. Du kannst ihn jetzt frei umbauen.');
}

function clearB() {
  mutate(() => {
    B.list = state.inv.cu > 0 ? [{
      id: 'cu'
    }] : [];
    B.start = defaultStart();
    B.sel = -1;
  }, 'Neu begonnen. Mit „Rückgängig“ holst du die alte Strecke zurück.');
}

function buildClick(e) {
  if (B.dragEnd && performance.now() - B.dragEnd < 350) return;
  const i = hitPiece(e, B.pl && B.pl.samples);
  B.sel = (i < 0 || i === B.sel) ? -1 : i;
  B.hover = null;
  renderBuild();
}

function drawBuild() {
  const cv = $('#cv'),
    pl = placeList(B.list, B.start);
  B.pl = pl;
  const R = B.report,
    bridge = R && R.bridge ? R.bridge : null;
  const lay = {
    pieces: pl.pieces,
    samples: pl.samples,
    total: pl.total,
    bridge,
    bridges: R && R.bridges ? R.bridges : bridge ? [bridge] : [],
    buf: state.buf,
    W: state.W,
    D: state.D,
    cut: roomCut()
  };
  pl.pieces.forEach(p => {
    p.elev = bridge ? elevationAt((p.s0 + p.s1) / 2, lay) : 0;
  });
  const o = {
    cssW: cv.parentElement.clientWidth,
    maxH: Math.max(300, window.innerHeight * 0.72),
    col: colors(),
    labels: state.labels,
    dpr: window.devicePixelRatio || 1,
    W: state.W,
    D: state.D,
    box: false,
    sel: B.sel,
    buy: buyMarks(pl.pieces)
  };
  const P = B.proposal;
  if (P) {
    const ppl = placeList(P.list, B.start);
    if (P.kind === 'complete') o.ghost = ppl.pieces.slice(B.list.length);
    else {
      o.ghost = ppl.pieces;
      o.ghostMark = P.list.map((p, i) => p._new ? i : -1).filter(i => i >= 0);
      o.fade = 0.3;
      o.removed = P.removed;
    }
  } else {
    if (R && R.bad) o.bad = R.bad;
    const pose = B.sel >= 0 && pl.pieces[B.sel] ? pointOn(pl.pieces[B.sel], 1) : pl.end;
    o.end = {
      x: pose.x,
      y: pose.y,
      h: pose.h
    };
    if (B.hover && T[B.hover]) o.preview = placeList([{
      id: B.hover,
      sign: T[B.hover].kind === 'C' ? B.dir : undefined
    }], o.end).pieces[0];
  }
  planGeom = renderPlan(cv, lay, o);
}

function renderBuild() {
  if (!B.on) return;
  $('#planTitle').textContent = 'Eigenes Layout bauen';
  const free = freeCounts(B.list);
  const inv = effInv(),
    cnt = {};
  B.list.forEach(p => cnt[p.id] = (cnt[p.id] || 0) + 1);
  $('#bPal').innerHTML = TYPES.filter(t => inv[t.id] > 0 || cnt[t.id]).map(t => {
    const f = free[t.id],
      curve = t.kind === 'C',
      ownFree = Math.max(0, state.inv[t.id] - (cnt[t.id] || 0)),
      buy = f > 0 && ownFree === 0;
    return `<button type="button" class="pbtn ${curve&&B.dir<0?'right':''} ${buy?'buy':''}" data-id="${t.id}" ${f>0?'':'disabled'} title="${esc(t.name)} ansetzen${curve?' (nach '+sideTxt(B.dir)+')':''}${buy?' – Zusatzteil, nicht in deiner Stückliste':''}">${iconSVG(t)}<span><b>${t.code}</b> ${esc(t.name)}${curve?' '+(B.dir>0?'↺':'↻'):''}<small>${ownFree>0?'frei '+ownFree:'frei 0'}${f>ownFree?' · +'+(f-ownFree)+' Zukauf':''}</small></span></button>`;
  }).join('');
  $('#bDirL').setAttribute('aria-pressed', String(B.dir > 0));
  $('#bDirR').setAttribute('aria-pressed', String(B.dir < 0));
  $('#bUndo').disabled = !B.undo.length;
  $('#bRedo').disabled = !B.redo.length;
  $('#bDel').disabled = !B.list.length;
  const s = B.sel >= 0 ? B.list[B.sel] : null;
  $('#bHint').innerHTML = s ? `Ausgewählt: <b>${esc(pieceName(s))}</b> (Schiene ${B.sel+1}). Neue Teile kommen dahinter.${T[s.id].kind==='C'?' <kbd>R</kbd> dreht diese Kurve.':''} <kbd>Entf</kbd> entfernt sie, <kbd>Esc</kbd> hebt die Auswahl auf.` :
    'Klicke ein Teil an, um es am gelben Pfeil anzusetzen. <kbd>R</kbd> wechselt die Richtung der nächsten Kurve. Ein Klick auf eine Schiene wählt sie aus. <b>Strecke verschieben:</b> mit der Maus ziehen oder Pfeiltasten (<kbd>Shift</kbd> = 25 cm). <kbd>Q</kbd>/<kbd>E</kbd> drehen um 15°.';
  drawBuild();
  renderBuildInfo();
  renderReport();
}

function renderBuildInfo() {
  const pl = B.pl,
    st = buildStatus(pl),
    n = B.list.length,
    nHave = TYPES.reduce((a, t) => a + state.inv[t.id], 0);
  const bb = pl.samples.length ? bboxOf(pl.samples, HW + state.buf) : {
      x: 0,
      y: 0,
      w: 0,
      d: 0
    },
    cx = buildCx();
  const fits = bb.w <= state.W + 0.05 && bb.d <= state.D + 0.05 && (!cx.cut || !pl.samples.length || !!fitRoom(pl.samples, cx));
  const out = fits && pl.samples.length > 0 && roomCheck(pl.samples, cx).size > 0;
  const used = {};
  B.list.forEach(p => used[p.id] = (used[p.id] || 0) + 1);
  const nb = buyCount(used);
  $('#lgBuy').hidden = !nb;
  $('#stats').innerHTML = [
    ['Gesamtlänge', fmt(pl.total / 100, 2), 'm', 'Kurven zusammen ' + turnOf(B.list) + '°'],
    ['Teile verbaut', n, 'von ' + nHave, nb ? nb + ' Zusatzteil' + (nb > 1 ? 'e' : '') + ' nötig' : TYPES.filter(t => t.kind === 'W').reduce((a, t) => a + B.list.filter(p => p.id === t.id).length, 0) + ' Weichen', nb ? 'warn' : ''],
    st.closed ? ['Strecke', 'zu', '', 'Lücke ' + fmt(st.gap, 1) + ' cm · Winkel ' + fmt(Math.abs(st.dh), 1) + '°', 'good'] :
    ['Lücke zum Start', fmt(st.gap, 0), 'cm', Math.abs(st.dh) > 0.5 ? 'Winkel ' + fmt(Math.abs(st.dh), 0) + '° daneben' : 'Richtung passt'],
    ['Außenmaße inkl. Puffer', fmt(bb.w, 0) + ' × ' + fmt(bb.d, 0), 'cm', out ? 'ragt über den Rand: ziehen oder „Zentrieren“' : fits ? 'passt in ' + roomText(state.W, state.D, cx.cut, true) : cx.cut ? 'passt nicht in die L-Fläche' : 'größer als ' + roomText(state.W, state.D, null), fits ? (out ? 'warn' : '') : 'bad'],
  ].map(([k, v, u, d, c]) => `<div class="stat ${c||''}"><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div><div class="d">${d}</div></div>`).join('');
  $('#chips').innerHTML = n ? chipsHTML({
    pieces: pl.pieces
  }) : '<span class="sep">Noch keine Schienen.</span>';
}

function renderReport() {
  const R = B.report,
    P = B.proposal;
  let h = '';
  if (R) {
    h += '<ul class="checks">' + R.checks.map(([k, t, d]) => `<li class="${k}"><span class="ic">${k==='ok'?'✓':k==='bad'?'✕':'!'}</span><span><b>${t}:</b> <span class="t">${esc(d)}</span></span></li>`).join('') + '</ul>';
    if (R.ok) h += '<div class="verdict ok">Die Strecke funktioniert. <button class="btn primary" type="button" data-b="commit">In den Bauplan übernehmen</button></div><div class="hint">Im Bauplan kannst du sie speichern und als PDF-Anleitung herunterladen.</div>';
    else if (R.overInv) h += '<div class="verdict bad">So geht es noch nicht. Entferne Teile oder erhöhe die Anzahl in der Stückliste.</div>';
    else if (R.hint === 'open') h += '<div class="verdict bad">Die Strecke ist noch offen. „Strecke vollenden“ schlägt dir ein passendes Endstück vor.</div>';
    else if (R.hint === 'search') h += '<div class="verdict bad">So geht es noch nicht. Ich suche eine kleine Änderung, die deine Form beibehält …</div>';
    else if (R.hint === 'noopt') h += '<div class="verdict bad">So geht es noch nicht, und es gibt keine kleine Änderung, die das behebt. Entferne die letzten Schienen und nutze „Strecke vollenden“.</div>';
    else if (P) h += '<div class="verdict bad">So geht es noch nicht. Darunter steht ein Vorschlag, der deine Form beibehält.</div>';
  }
  if (P) {
    h += `<div class="proposal"><div class="ph">${P.kind==='complete'?'Vorschlag zum Vollenden':'Vorschlag zur Optimierung'} <span>· im Plan ausgegraut, noch nicht übernommen</span></div>
      <ul>${P.changes.map(c=>'<li>'+esc(c)+'</li>').join('')}</ul>${P.note?'<div class="hint">'+esc(P.note)+'</div>':''}
      <div class="brow"><button class="btn primary" type="button" data-b="accept">Vorschlag übernehmen</button>${P.kind==='complete'?'<button class="btn" type="button" data-b="other">Anderer Vorschlag</button>':''}<button class="btn" type="button" data-b="discard">Verwerfen</button></div></div>`;
  }
  $('#bReport').innerHTML = h;
}

function runTest() {
  readInputs();
  const cx = buildCx(),
    pl = placeList(B.list, B.start),
    st = buildStatus(pl),
    checks = [],
    bad = new Set();
  const used = {};
  B.list.forEach(p => used[p.id] = (used[p.id] || 0) + 1);
  const inv = effInv(),
    over = TYPES.filter(t => (used[t.id] || 0) > inv[t.id]),
    buys = buyList(used);
  checks.push(over.length ? ['bad', 'Teile', over.map(t => used[t.id] + ' × ' + t.code + ' verbaut, aber nur ' + inv[t.id] + (state.ex.on ? ' erlaubt (Stückliste + Zusatzschienen)' : ' in der Stückliste')).join(' · ')] :
    buys.length ? ['warn', 'Teile', 'dazu kaufen: ' + buys.map(b => b.n + ' × ' + b.t.name + ' (' + b.t.art + ')').join(', ')] :
    ['ok', 'Teile', 'alles aus deiner Stückliste (' + B.list.length + ' Schienen)']);
  checks.push(st.closed ? ['ok', 'Geschlossen', 'Lücke ' + fmt(st.gap, 1) + ' cm, Winkel ' + fmt(Math.abs(st.dh), 1) + '°'] :
    ['bad', 'Geschlossen', 'noch offen: ' + fmt(st.gap, 0) + ' cm Lücke' + (Math.abs(st.dh) > 2 ? ', Winkel ' + fmt(Math.abs(st.dh), 0) + '° daneben' : '') + ' (erlaubt ±' + fmt(state.tol, 1) + ' cm)']);
  const cuP = pl.pieces.find(p => p.id === 'cu'),
    cuS = cuP ? (cuP.s0 + cuP.s1) / 2 : null;
  const chk = pl.samples.length ? checkTrack(pl.samples, pl.total, cx, cuS) : {
    ok: true,
    bridge: null
  };
  const nbr = chk.ok && chk.bridges ? chk.bridges.length : chk.bridge ? 1 : 0;
  if (chk.ok) checks.push(['ok', 'Überschneidungen', nbr > 1 ? nbr + ' Kreuzungen mit gültigen Brücken (Rampen je etwa 90 cm)' : nbr ? 'eine Kreuzung mit gültiger Brücke (Rampen je etwa 90 cm)' : 'keine']);
  else {
    conflictPieces(pl.samples, pl.total, cx).forEach(i => bad.add(i));
    checks.push(['bad', 'Überschneidungen', cx.flat ? 'Schienen überschneiden sich, Brücken sind ausgeschaltet („Ohne Überführungen“)' :
      'Schienen überschneiden sich ohne gültige Brücke (höchstens eine Kreuzung, Winkel ab 28°, Platz für 90 cm Rampen, Control Unit nicht auf der Rampe)'
    ]);
  }
  const off = HW + cx.buf,
    bb = pl.samples.length ? bboxOf(pl.samples, off) : {
      w: 0,
      d: 0
    };
  const outP = pl.samples.length ? roomCheck(pl.samples, cx) : new Set(),
    inside = outP.size === 0;
  const here = bb.w <= cx.W + 0.05 && bb.d <= cx.D + 0.05 && (!cx.cut || !pl.samples.length || !!fitAt(pl.samples, cx, 0));
  const rot = !inside && !here && pl.samples.length && fitRoom(pl.samples, cx),
    room = roomText(cx.W, cx.D, cx.cut);
  if (inside) checks.push(['ok', 'Fläche', 'passt: ' + fmt(bb.w, 0) + ' × ' + fmt(bb.d, 0) + ' cm in ' + room]);
  else if (here) checks.push(['warn', 'Fläche', 'passt in ' + room + ', liegt aber noch ' + (cx.cut ? 'über dem Rand oder in der Aussparung' : 'über dem Rand') + '. Ziehen, „Zentrieren“ oder das Übernehmen legt sie richtig hin.']);
  else if (rot) checks.push(['warn', 'Fläche', 'passt nur gedreht. Beim Übernehmen wird die Strecke automatisch ausgerichtet.']);
  else {
    checks.push(['bad', 'Fläche', cx.cut ? 'passt in keiner Drehung in ' + room + ' (' + fmt(bb.w, 0) + ' × ' + fmt(bb.d, 0) + ' cm)' : fmt(bb.w, 0) + ' × ' + fmt(bb.d, 0) + ' cm, größer als ' + room]);
    outP.forEach(i => bad.add(i));
  }
  checks.push(cuP ? ['ok', 'Control Unit', 'verbaut, Start/Ziel liegt flach'] : ['warn', 'Control Unit', 'keine verbaut. Für Digital 124 brauchst du die Anschlussschiene.']);
  const ok = !checks.some(c => c[0] === 'bad');
  B.report = {
    checks,
    ok,
    bad: [...bad],
    bridge: chk.ok ? chk.bridge : null,
    bridges: chk.ok ? chk.bridges || [] : [],
    overInv: over.length > 0
  };
  B.proposal = null;
  if (!ok && !over.length) {
    if (!st.closed && (st.gap > 90 || Math.abs(st.dh) > 90)) B.report.hint = 'open';
    else {
      B.report.hint = 'search';
      renderBuild();
      const rep = B.report;
      setTimeout(() => {
        if (B.report !== rep) return;
        const P = solveOptimize(cx);
        rep.hint = P ? '' : 'noopt';
        B.proposal = P;
        renderBuild();
      }, 30);
      return;
    }
  }
  renderBuild();
}

function doComplete(other) {
  readInputs();
  if (!other || !B.shown) B.shown = new Set();
  if (B.proposal && B.proposal.lay) B.shown.add(B.proposal.lay.sig);
  if (buildStatus(placeList(B.list, B.start)).closed) {
    setAct('Die Strecke ist schon geschlossen. Mit „Strecke prüfen“ siehst du, ob alles passt.');
    return;
  }
  $('#bBusy').textContent = 'Suche ein passendes Endstück …';
  $('#bComplete').disabled = true;
  setTimeout(() => {
    const prev = B.proposal,
      r = solveCompletion();
    $('#bBusy').textContent = '';
    $('#bComplete').disabled = false;
    B.report = null;
    if (r && r.list) {
      B.proposal = r;
      setAct('');
    } else if (other && prev) {
      B.proposal = prev;
      setAct('Keinen weiteren Vorschlag gefunden. Der bisherige bleibt stehen.');
    } else {
      B.proposal = null;
      setAct(r && r.fail === 'parts' ? 'Es sind keine freien Teile mehr übrig. Erhöhe die Anzahl in der Stückliste.' :
        'Kein Endstück gefunden, das mit deinen freien Teilen schließt, sich nicht überschneidet und in die Fläche passt. Entferne die letzten Schienen oder vergrößere die Fläche.', true);
    }
    renderBuild();
  }, 30);
}

function proposalNote(lay, ci, n) {
  const q = lay.pieces[(n - ci) % n],
    turned = Math.abs(norm180(q.h - B.start.h)) > 0.5;
  return 'Danach: ' + fmt(lay.total / 100, 2) + ' m mit ' + n + ' Schienen. Beim Übernehmen wird die Strecke ' + (turned ? 'gedreht und ' : '') + 'mittig in die Fläche gelegt.';
}

function acceptProposal() {
  const P = B.proposal;
  if (!P) return;
  const n = P.lay.pieces.length,
    q = P.lay.pieces[(n - P.ci) % n];
  mutate(() => {
      B.list = P.list.map(p => T[p.id].kind === 'C' ? {
        id: p.id,
        sign: p.sign
      } : {
        id: p.id
      });
      B.start = {
        x: q.x,
        y: q.y,
        h: ((q.h % 360) + 360) % 360
      };
      B.sel = -1;
    },
    P.kind === 'complete' ? 'Endstück übernommen.' : 'Optimierung übernommen.');
  runTest();
}

function commitBuild() {
  readInputs();
  const cx = buildCx(),
    pl = placeList(B.list, B.start);
  const fin = finalizePieces(B.list, cx, {
    fig8: Math.round(turnOf(B.list)) === 0,
    prefH: k => pl.pieces[k].h
  });
  if (!fin.lay) {
    setAct('Die Strecke ließ sich nicht übernehmen (' + ({
      closure: 'nicht geschlossen',
      angle: 'Winkel passt nicht',
      overlap: 'Überschneidung',
      room: 'passt nicht in die Fläche'
    } [fin.fail] || fin.fail) + '). Bitte neu prüfen.', true);
    return;
  }
  const lay = fin.lay;
  lay.custom = true;
  lay.seed = null;
  state.hist = state.hist.slice(0, state.hi + 1);
  state.hist.push(lay);
  if (state.hist.length > 30) state.hist.shift();
  state.hi = state.hist.length - 1;
  $('#saveName').value = '';
  setMode(false);
  setAct('Dein Layout ist jetzt im Bauplan. Hier kannst du es speichern oder die Anleitung herunterladen.', 'ok');
}

function setMode(build) {
  B.on = build;
  document.body.classList.toggle('building', build);
  $('#modeGen').setAttribute('aria-pressed', String(!build));
  $('#modeBuild').setAttribute('aria-pressed', String(build));
  if (build) {
    stopRaceLoop();
    readInputs();
    if (!B.loaded) loadBuild();
    setAct('');
    renderBuild();
  } else {
    B.hover = null;
    showCurrent();
  }
}

/* completion: curves for the missing turn + straights solved into the gaps */
function discretize(Ls, U, Rx, Ry, sTypes, free, tol) {
  const G = Ls.length,
    cnt = Ls.map(() => ({})),
    tot = {};
  sTypes.forEach(id => tot[id] = 0);
  const main = sTypes.includes('std') ? 'std' : sTypes[0];
  for (let g = 0; g < G; g++) {
    let k = Math.max(0, Math.round(Ls[g] / T[main].len));
    k = Math.min(k, free[main] - tot[main]);
    cnt[g][main] = k;
    tot[main] += k;
  }
  const lenOf = g => sTypes.reduce((s, id) => s + (cnt[g][id] || 0) * T[id].len, 0);
  const err = () => {
    let ex = -Rx,
      ey = -Ry;
    for (let g = 0; g < G; g++) {
      const L = lenOf(g);
      ex += L * U[g][0];
      ey += L * U[g][1];
    }
    return Math.hypot(ex, ey);
  };
  let e = err();
  for (let it = 0; it < 60 && e > tol * 0.4; it++) {
    let best = null,
      bestE = e;
    for (let g = 0; g < G; g++)
      for (const id of sTypes)
        for (const dl of [1, -1]) {
          const c = cnt[g][id] || 0;
          if (dl < 0 && c <= 0) continue;
          if (dl > 0 && tot[id] >= free[id]) continue;
          cnt[g][id] = c + dl;
          const e2 = err();
          cnt[g][id] = c;
          if (e2 < bestE - 1e-6) {
            bestE = e2;
            best = [g, id, dl];
          }
        }
    if (!best) break;
    const [g, id, dl] = best;
    cnt[g][id] = (cnt[g][id] || 0) + dl;
    tot[id] += dl;
    e = bestE;
  }
  return e <= tol ? cnt : null;
}

function runsText(seq) {
  const out = [];
  for (const p of seq) {
    const k = p.id + (p.sign || ''),
      l = out[out.length - 1];
    if (l && l.k === k) l.n++;
    else out.push({
      k,
      p,
      n: 1
    });
  }
  return out.map(r => (r.n > 1 ? r.n + ' × ' : '') + T[r.p.id].code + (T[r.p.id].kind === 'C' ? ' ' + sideTxt(r.p.sign) : '')).join(' › ');
}

function solveCompletion() {
  const cx = buildCx(),
    list = B.list,
    S = B.start,
    pl = placeList(list, S),
    E = pl.end,
    free = freeCounts(list);
  const built = turnOf(list),
    d = norm180(S.h - E.h);
  let turns = [d, d - 360, d + 360].filter(t => Math.abs(t) <= 360.5).filter(t => {
    const tot = Math.round(built + t);
    return Math.abs(tot) === 360 || (!cx.flat && tot === 0);
  });
  if (!turns.length) turns = [d];
  const cTypes = CURVE_IDS.filter(id => free[id] > 0),
    sTypes = ADJ_IDS.filter(id => free[id] > 0);
  if (!sTypes.length && !cTypes.length) return {
    fail: 'parts'
  };
  const rng = rngNow(),
    t0 = performance.now(),
    cands = [];
  while (performance.now() - t0 < 1500 && cands.length < 14) {
    const Tt = pick(rng, turns),
      s = Tt > 0 ? 1 : Tt < 0 ? -1 : (rng() < 0.5 ? 1 : -1);
    const cs = [],
      uc = {};
    let rem = Math.abs(Tt),
      okc = true;
    while (rem > 0.5) {
      const opts = cTypes.filter(id => T[id].ang <= rem + 0.01 && (uc[id] || 0) < free[id]);
      if (!opts.length) {
        okc = false;
        break;
      }
      const w = opts.map(id => id === 'c2' ? 6 : id === 'c1' ? (rng() < 0.5 ? 3 : 1) : 2);
      let x = rng() * w.reduce((a, b) => a + b, 0),
        id = opts[0];
      for (let k = 0; k < opts.length; k++) {
        x -= w[k];
        if (x <= 0) {
          id = opts[k];
          break;
        }
      }
      cs.push({
        id,
        sign: s
      });
      uc[id] = (uc[id] || 0) + 1;
      rem -= T[id].ang;
    }
    if (!okc) continue;
    if (rng() < 0.4) { // an S-bend gives extra sideways offset
      const opts = cTypes.filter(id => free[id] - (uc[id] || 0) >= 2);
      if (opts.length) {
        const id = pick(rng, opts);
        cs.splice(Math.floor(rng() * (cs.length + 1)), 0, {
          id,
          sign: -s
        });
        cs.splice(Math.floor(rng() * (cs.length + 1)), 0, {
          id,
          sign: s
        });
        uc[id] = (uc[id] || 0) + 2;
      }
    }
    const cut = cs.map((c, k) => k < cs.length - 1 && (cs[k + 1].sign !== c.sign || rng() < 0.22));
    let x = 0,
      y = 0,
      h = E.h;
    const dirs = [h],
      gapAfter = [];
    cs.forEach((c, k) => {
      const q = pointOn({
        id: c.id,
        sign: c.sign,
        x,
        y,
        h,
        len: T[c.id].len
      }, 1);
      x = q.x;
      y = q.y;
      h = q.h;
      if (k === cs.length - 1 || cut[k]) {
        dirs.push(h);
        gapAfter[k] = dirs.length - 1;
      } else gapAfter[k] = -1;
    });
    const G = dirs.length,
      U = dirs.map(a => [cosd(a), sind(a)]),
      Rx = S.x - E.x - x,
      Ry = S.y - E.y - y,
      Ls = new Array(G).fill(0);
    let solved = false;
    if (G === 1) {
      Ls[0] = Rx * U[0][0] + Ry * U[0][1];
      solved = Ls[0] >= -0.5;
    } else
      for (let at = 0; at < 8 && !solved; at++) {
        const a = Math.floor(rng() * G),
          b = Math.floor(rng() * G);
        if (a === b) continue;
        const cr = U[a][0] * U[b][1] - U[a][1] * U[b][0];
        if (Math.abs(cr) < 0.3) continue;
        let rx = Rx,
          ry = Ry;
        for (let g = 0; g < G; g++) {
          Ls[g] = 0;
          if (g === a || g === b) continue;
          const r = rng();
          Ls[g] = r < 0.6 ? 0 : r < 0.85 ? 34.5 : 69;
          rx -= Ls[g] * U[g][0];
          ry -= Ls[g] * U[g][1];
        }
        const La = (rx * U[b][1] - ry * U[b][0]) / cr,
          Lb = (U[a][0] * ry - U[a][1] * rx) / cr;
        if (La < -0.5 || Lb < -0.5) continue;
        Ls[a] = La;
        Ls[b] = Lb;
        solved = true;
      }
    if (!solved) continue;
    const cnt = discretize(Ls, U, Rx, Ry, sTypes, free, cx.tol);
    if (!cnt) continue;
    const seq = [],
      pushG = g => {
        for (const id of ADJ_IDS)
          for (let k = 0; k < (cnt[g][id] || 0); k++) seq.push({
            id
          });
      };
    pushG(0);
    cs.forEach((c, k) => {
      seq.push({
        id: c.id,
        sign: c.sign
      });
      if (gapAfter[k] >= 0) pushG(gapAfter[k]);
    });
    if (!seq.length) continue;
    const full = list.map(p => ({
      id: p.id,
      sign: p.sign
    })).concat(seq.map(p => Object.assign({
      _new: true
    }, p)));
    const fpl = placeList(full, S);
    const fin = finalizePieces(full, cx, {
      fig8: Math.round(turnOf(full)) === 0,
      prefH: k => fpl.pieces[k].h
    });
    if (!fin.lay || cands.some(c => c.lay.sig === fin.lay.sig) || (B.shown && B.shown.has(fin.lay.sig))) continue;
    cands.push({
      list: full,
      lay: fin.lay,
      ci: fin.ci,
      seq,
      score: seq.length + 0.4 * fin.lay.err + rng() * 0.6
    });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.score - b.score);
  const c = cands[0];
  return {
    kind: 'complete',
    list: c.list,
    lay: c.lay,
    ci: c.ci,
    removed: [],
    changes: ['Ansetzen: ' + runsText(c.seq)],
    note: proposalNote(c.lay, c.ci, c.list.length)
  };
}

/* optimisation: keep curves and order, only add/remove straights (and fix a small angle gap at an existing bend) */
function curveFixBases(orig, m, free) {
  const s = m > 0 ? 1 : -1,
    A = Math.abs(m),
    out = [],
    bends = [];
  orig.forEach((p, k) => {
    if (T[p.id].kind !== 'C') return;
    const l = bends[bends.length - 1];
    if (l && l.b === k - 1 && orig[l.a].sign === p.sign) l.b = k;
    else bends.push({
      a: k,
      b: k,
      sign: p.sign
    });
  });
  for (const ct of CURVE_IDS) {
    const k = Math.round(A / T[ct].ang);
    if (k < 1 || k > 3 || Math.abs(k * T[ct].ang - A) > 0.5) continue;
    if (free[ct] >= k)
      for (const bd of bends)
        if (bd.sign === s) {
          const ins = [];
          for (let j = 0; j < k; j++) ins.push({
            id: ct,
            sign: s,
            _new: true
          });
          out.push({
            list: orig.slice(0, bd.b + 1).concat(ins, orig.slice(bd.b + 1)),
            removed: [],
            desc: ['+ ' + k + ' × ' + T[ct].code + ' ' + sideTxt(s) + ' am Bogen ab Schiene ' + (bd.a + 1)]
          });
        }
    for (const bd of bends)
      if (bd.sign === -s) {
        const idx = [];
        for (let j = bd.b; j >= bd.a; j--)
          if (orig[j].id === ct) idx.push(j);
        if (idx.length < k || bd.b - bd.a + 1 <= k) continue;
        const rm = new Set(idx.slice(0, k));
        out.push({
          list: orig.filter((p, j) => !rm.has(j)),
          removed: [...rm],
          desc: ['− ' + k + ' × ' + T[ct].code + ' ' + sideTxt(-s) + ' aus dem Bogen ab Schiene ' + (bd.a + 1)]
        });
      }
  }
  return out.slice(0, 16);
}

function straightAnneal(base, S, cx, rng) {
  const L = base.list,
    n = L.length,
    pl = placeList(L, S),
    free = freeCounts(L);
  const types = ADJ_IDS.filter(id => free[id] + L.filter(p => p.id === id).length > 0);
  if (!types.length) return [];
  const gaps = [];
  let rs = 0;
  for (let k = 0; k <= n; k++) {
    if (k < n && T[L[k].id].kind !== 'C') continue;
    const h = k < n ? pl.pieces[k].h : pl.end.h,
      rem = {};
    types.forEach(t => rem[t] = []);
    for (let j = rs; j < k; j++)
      if (rem[L[j].id]) rem[L[j].id].push(j);
    const prevC = rs > 0 ? L[rs - 1] : null,
      nextC = k < n ? L[k] : null;
    gaps.push({
      ins: k,
      ux: cosd(h),
      uy: sind(h),
      rem,
      inBend: k === rs && !!prevC && !!nextC && prevC.sign === nextC.sign
    });
    rs = k + 1;
  }
  const G = gaps.length,
    e0x = pl.end.x - S.x,
    e0y = pl.end.y - S.y,
    off = HW + cx.buf;
  const step = Math.max(1, Math.floor(pl.samples.length / 70)),
    px = [],
    py = [],
    pg = [];
  for (let i = 0; i < pl.samples.length; i += step) {
    const q = pl.samples[i];
    px.push(q.x);
    py.push(q.y);
    let g = 0;
    while (g < G && gaps[g].ins <= q.pi) g++;
    pg.push(g);
  }
  const d = gaps.map(() => ({})),
    tot = {},
    Ox = new Float64Array(G + 1),
    Oy = new Float64Array(G + 1);

  function evalS() {
    let ex = e0x,
      ey = e0y,
      ch = 0,
      bend = 0;
    for (let g = 0; g < G; g++) {
      let D = 0;
      for (const t of types) {
        const v = d[g][t] || 0;
        if (v) {
          D += v * T[t].len;
          ch += Math.abs(v);
          if (v > 0 && gaps[g].inBend) bend += v;
        }
      }
      ex += D * gaps[g].ux;
      ey += D * gaps[g].uy;
      Ox[g + 1] = Ox[g] + D * gaps[g].ux;
      Oy[g + 1] = Oy[g] + D * gaps[g].uy;
    }
    const err = Math.hypot(ex, ey);
    let ov = 1e9;
    for (let r = 0; r < 6; r++) {
      let a = 1e9,
        b = -1e9,
        c = 1e9,
        dd = -1e9;
      for (let i = 0; i < px.length; i++) {
        const X = px[i] + Ox[pg[i]],
          Y = py[i] + Oy[pg[i]],
          u = X * RC[r] + Y * RS[r],
          v = Y * RC[r] - X * RS[r];
        if (u < a) a = u;
        if (u > b) b = u;
        if (v < c) c = v;
        if (v > dd) dd = v;
      }
      const w = b - a + 2 * off,
        hh = dd - c + 2 * off,
        o = Math.min(Math.max(0, w - cx.W) + Math.max(0, hh - cx.D), Math.max(0, w - cx.D) + Math.max(0, hh - cx.W));
      if (o < ov) ov = o;
    }
    return {
      err,
      ov,
      ch,
      cost: 40 * Math.max(0, err - cx.tol * 0.7) + 2 * err + 25 * ov + 5 * ch + 6 * bend
    };
  }
  const keyOf = () => d.map(o => types.map(t => o[t] || 0).join('.')).join('/');
  const out = [],
    seen = new Set(),
    iters = 1400;
  for (let rst = 0; rst < 4; rst++) {
    for (let g = 0; g < G; g++) d[g] = {};
    types.forEach(t => tot[t] = 0);
    let cur = evalS();
    for (let it = 0; it < iters && out.length < 150; it++) {
      const temp = 12 * Math.pow(0.08 / 12, it / iters);
      const g = Math.floor(rng() * G),
        t = types[Math.floor(rng() * types.length)],
        dl = rng() < 0.5 ? 1 : -1,
        v = d[g][t] || 0;
      if (v + dl < -gaps[g].rem[t].length) continue;
      if (dl > 0 && tot[t] + 1 > free[t]) continue;
      d[g][t] = v + dl;
      tot[t] += dl;
      const nx = evalS();
      if (nx.cost <= cur.cost || rng() < Math.exp((cur.cost - nx.cost) / temp)) {
        cur = nx;
        if (nx.err <= cx.tol * 0.95 && nx.ov <= 0.01 && nx.ch > 0) {
          const key = keyOf();
          if (!seen.has(key)) {
            seen.add(key);
            out.push({
              key,
              cost: nx.cost,
              snap: d.map(o => Object.assign({}, o))
            });
          }
        }
      } else {
        d[g][t] = v;
        tot[t] -= dl;
      }
    }
  }
  return out.map(o => {
    const rm = new Set(),
      ins = new Map(),
      desc = base.desc.slice();
    o.snap.forEach((dg, g) => {
      const parts = [];
      for (const t of types) {
        const v = dg[t] || 0;
        if (v < 0) {
          gaps[g].rem[t].slice(gaps[g].rem[t].length + v).forEach(j => rm.add(j));
          parts.push('− ' + (-v) + ' × ' + T[t].code);
        } else if (v > 0) {
          const arr = ins.get(gaps[g].ins) || [];
          for (let k = 0; k < v; k++) arr.push({
            id: t,
            _new: true
          });
          ins.set(gaps[g].ins, arr);
          parts.push('+ ' + v + ' × ' + T[t].code);
        }
      }
      if (parts.length) {
        const k = gaps[g].ins;
        desc.push(parts.join(', ') + (k >= n ? ' in der Geraden am Ende (vor dem Start)' : ' in der Geraden vor Schiene ' + ((L[k]._i != null ? L[k]._i : k) + 1)));
      }
    });
    const list = [];
    for (let k = 0; k <= n; k++) {
      if (ins.has(k)) list.push(...ins.get(k));
      if (k < n && !rm.has(k)) list.push(L[k]);
    }
    return {
      key: o.key + '|' + base.desc.join(),
      cost: o.cost + (base.desc.length ? 8 : 0),
      list,
      desc,
      removed: (base.removed || []).concat([...rm].map(j => L[j]._i).filter(v => v != null))
    };
  });
}

function solveOptimize(cx) {
  const list = B.list,
    S = B.start,
    pl0 = placeList(list, S),
    free0 = freeCounts(list),
    m = norm180(S.h - pl0.end.h);
  const orig = list.map((p, i) => ({
    id: p.id,
    sign: p.sign,
    _i: i
  }));
  let bases = [];
  if (Math.abs(m) < 1) bases.push({
    list: orig,
    desc: [],
    removed: []
  });
  else if (Math.abs(m) <= 90) bases = curveFixBases(orig, m, free0);
  if (!bases.length) return null;
  const rng = rngNow(),
    t0 = performance.now(),
    found = [];
  for (const b of bases) {
    if (performance.now() - t0 > 2500) break;
    found.push(...straightAnneal(b, S, cx, rng));
  }
  found.sort((a, b) => a.cost - b.cost);
  const seen = new Set();
  for (const r of found) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    if (seen.size > 60) break;
    const fpl = placeList(r.list, S);
    const fin = finalizePieces(r.list, cx, {
      fig8: Math.round(turnOf(r.list)) === 0,
      prefH: k => fpl.pieces[k].h
    });
    if (fin.lay) return {
      kind: 'opt',
      list: r.list,
      lay: fin.lay,
      ci: fin.ci,
      changes: r.desc,
      removed: r.removed,
      note: proposalNote(fin.lay, fin.ci, r.list.length)
    };
  }
  return null;
}

/* gallery of the variants from the last generation */
function renderVariants() {
  const host = $('#variants'),
    bt = state.batch;
  if (!bt || !bt.list.length) {
    host.hidden = true;
    host.innerHTML = '';
    return;
  }
  host.hidden = false;
  host.innerHTML = '';
  const col = colors(),
    dpr = window.devicePixelRatio || 1,
    cur = current();
  bt.list.forEach((lay, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'vcard';
    b.dataset.vi = i;
    b.setAttribute('aria-pressed', String(cur === lay));
    const nb = buyCount(lay.used),
      shape = bridgesOf(lay).length > 1 ? bridgesOf(lay).length + ' Brücken' : lay.fig8 ? 'Acht' : lay.bridge ? 'Brücke' : 'flach';
    b.setAttribute('aria-label', 'Variante ' + (i + 1) + ': ' + fmt(lay.total / 100, 1) + ' m, ' + shape + (nb ? ', ' + nb + ' Zukauf' : ''));
    const cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    b.appendChild(cv);
    const t = document.createElement('div');
    t.className = 'vt';
    t.innerHTML = `<b>${i+1}</b><span>${fmt(lay.total/100,1)} m</span>`;
    const d = document.createElement('div');
    d.className = 'vd';
    d.innerHTML = shape + ' · ' + lay.pieces.length + ' Teile' + (state.ex.on || nb ? ' · ' + (nb ? `<span class="r">${nb} Zukauf</span>` : '<span class="g">ohne Zukauf</span>') : '');
    b.append(t, d);
    host.appendChild(b);
    renderPlan(cv, lay, {
      cssW: 180,
      maxH: 130,
      col,
      labels: false,
      dpr,
      pad: 3,
      compact: true,
      buy: buyMarks(lay.pieces)
    });
    cv.style.height = 'auto';
  });
}

function markVariant() {
  const cur = current();
  document.querySelectorAll('#variants .vcard').forEach(b => {
    const v = state.batch && state.batch.list[+b.dataset.vi];
    b.setAttribute('aria-pressed', String(!!v && v === cur));
  });
}

function pickVariant(i) {
  const v = state.batch && state.batch.list[i];
  if (!v) return;
  const cur = current();
  if (cur === v) return;
  if (cur && cur.batchId === state.batch.id && !cur.savedName) state.hist[state.hi] = v; // switching variants does not fill the history
  else {
    state.hist = state.hist.slice(0, state.hi + 1);
    state.hist.push(v);
    if (state.hist.length > 30) state.hist.shift();
    state.hi = state.hist.length - 1;
  }
  $('#saveName').value = '';
  setAct('');
  const nb = buyCount(v.used);
  setStatus('Variante ' + (i + 1) + ' von ' + state.batch.list.length + ': ' + fmt(v.total / 100, 2) + ' m' + (nb ? ', braucht ' + nb + ' Zusatzteil' + (nb > 1 ? 'e' : '') + ' (rot markiert).' : '.'));
  showCurrent();
}

function showCurrent() {
  if (B.on) {
    setMode(false);
    return;
  }
  const lay = state.hi >= 0 ? state.hist[state.hi] : null;
  if (edit.lay !== lay) {
    edit.lay = lay;
    edit.sel = -1;
    edit.partners = null;
    edit.repl = [];
  }
  $('#prev').disabled = state.hi <= 0;
  $('#next').disabled = state.hi < 0 || state.hi >= state.hist.length - 1;
  draw();
  updateUsed(lay);
  updateActions();
  renderSavedActive();
  renderSwap();
  raceSync(lay);
  if (state.batch && $('#variants').dataset.bid !== state.batch.id) {
    renderVariants();
    $('#variants').dataset.bid = state.batch.id;
  } else markVariant();
  const st = $('#stats'),
    ch = $('#chips');
  renderBuy(lay);
  $('#lgBuy').hidden = !(lay && buyCount(lay.used));
  if (!lay) {
    st.innerHTML = '';
    ch.innerHTML = '';
    $('#planTitle').textContent = 'Bauplan';
    return;
  }
  $('#planTitle').textContent = 'Bauplan · ' + (lay.savedName ? lay.savedName : lay.baseName ? lay.baseName + ' (bearbeitet)' :
    lay.custom ? 'Eigenes Layout' + (lay.edited ? ' (bearbeitet)' : '') :
    (lay.vi != null && state.batch && lay.batchId === state.batch.id ? 'Variante ' + (lay.vi + 1) + ' von ' + state.batch.list.length : 'Layout ' + (state.hi + 1)) + (lay.seed != null ? ' · Nr. ' + lay.seed.toString(36).toUpperCase() : '') + (lay.edited ? ' · bearbeitet' : ''));
  const nUsed = lay.pieces.length,
    nHave = TYPES.reduce((s, t) => s + state.inv[t.id], 0);
  const nbr = bridgesOf(lay).length,
    shape = nbr > 1 ? 'mit ' + nbr + ' Brücken' : nbr ? (lay.fig8 ? 'Acht mit Brücke' : 'mit Brücke') : 'flach';
  st.innerHTML = [
    ['Außenmaße inkl. Puffer', fmt(lay.outer.w, 0) + ' × ' + fmt(lay.outer.d, 0), 'cm', 'Schienen allein: ' + fmt(lay.trackOnly.w, 0) + ' × ' + fmt(lay.trackOnly.d, 0) + ' cm'],
    ['Gesamtlänge', fmt(lay.total / 100, 2), 'm', laneText(lay)],
    ['Schließfehler', fmt(lay.err, 1), 'cm', 'Winkel ' + fmt(Math.abs(lay.eh), 1) + '° · erlaubt ±' + fmt(state.tol, 1) + ' cm / ±2°', 'good'],
    ['Teile verbaut', nUsed, 'von ' + nHave, (lay.used.dw + lay.used.wl + lay.used.wr) + ' Weichen · ' + shape + (buyCount(lay.used) ? ' · ' + buyCount(lay.used) + ' Zukauf' : ''), buyCount(lay.used) ? 'warn' : ''],
  ].map(([k, v, u, d, c]) => `<div class="stat ${c||''}"><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div><div class="d">${d}</div></div>`).join('');
  ch.innerHTML = chipsHTML(lay);
}
/* shopping list: parts of the layout beyond the own parts list */
function renderBuy(lay) {
  const el = $('#buyBox'),
    b = lay ? buyList(lay.used) : [];
  if (!b.length) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  el.innerHTML = `<div class="bh">Einkaufsliste <span>· diese Teile fehlen in deiner Stückliste, im Plan sind sie rot markiert</span></div>
    <table><tr><th>Teil</th><th>Art.-Nr.</th><th class="n">fehlt</th><th class="n">Packungen</th></tr>
    ${b.map(({t,n})=>` < tr > < td > $ {
    iconSVG(t)
  } < span > < b > $ {
    esc(t.name)
  } < /b> <span class="code">${t.code}</span > < /span></td > < td > $ {
    t.art || '–'
  } < /td><td class="n">${n}</td > < td class = "n" > $ {
    t.pack ? Math.ceil(n / t.pack) + ' × ' + t.pack + ' St.' : '–'
  } < /td></tr > `).join('')}</table>
    <div class="hint">Packungsgrößen laut Händlerangaben. Die Teile passen auf Carrera Evolution, Digital 124 und Digital 132.</div>`;
}

function chipsHTML(lay) {
  const runs = computeRuns(lay),
    buy = buyMarks(lay.pieces);
  return runs.map((r, i) => {
    const ty = T[r.id];
    let nb = 0;
    for (let j = r.from; j < r.to; j++)
      if (buy.has(j)) nb++;
    let txt = (r.n > 1 ? r.n + '× ' : '') + '<b>' + ty.code + '</b>';
    if (ty.kind === 'C') txt += r.sign > 0 ? ' links' : ' rechts';
    if (r.id === 'cu') txt = '<b>CU</b> Start/Ziel';
    if (nb) txt += ' <i>' + (nb === r.n ? 'kaufen' : nb + ' kaufen') + '</i>';
    const cls = (r.id === 'cu' ? 'cu' : ty.kind === 'W' || ty.cross ? 'sw' : '') + (nb ? ' buy' : '');
    return (i ? '<span class="sep">›</span>' : '') + `<span class="chip ${cls} ${r.up?'up':''}" title="${ty.name}${r.up?' · auf Brücke/Rampe':''}${nb?' · '+nb+' davon musst du dazukaufen':''}">${txt}${r.up?' ↑':''}</span>`;
  }).join('');
}
