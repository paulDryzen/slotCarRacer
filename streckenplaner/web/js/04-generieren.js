"use strict";
/*
 * 04-generieren.js
 *
 * Knopf "Neue Strecke generieren": liest die Eingaben, sammelt viele gültige Layouts
 * und wählt daraus 10 verschiedene Varianten aus.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- generation driver ---------- */
let busy = false;

function readInputs() {
  const num = (id, def, min, max) => {
    const v = parseFloat($(id).value.replace(',', '.'));
    return isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  };
  state.W = num('#inW', 400, 60, 3000);
  state.D = num('#inD', 250, 60, 3000);
  state.buf = num('#inBuf', 5, 0, 30);
  state.tol = num('#inTol', 3, 0.5, 6);
  state.pref = $('#inPref').value;
  state.flat = $('#inFlat').checked;
  state.allSw = $('#inSw').checked;
  state.even = $('#inEven').checked;
  state.labels = $('#inLbl').checked;
  state.shape = $('#shL').getAttribute('aria-pressed') === 'true' ? 'L' : 'rect';
  state.corner = $('#inCorner').value;
  state.cw = num('#inCw', 150, 20, Math.max(20, state.W - 60));
  state.cd = num('#inCd', 100, 20, Math.max(20, state.D - 60));
  save();
  drawRoomIcon();
}
/* small preview of the room shape next to the inputs */
function drawRoomIcon() {
  const el = $('#roomIcon');
  if (!el) return;
  const W = state.W,
    D = state.D,
    k = Math.min(64 / W, 44 / D),
    w = W * k,
    d = D * k,
    x0 = (70 - w) / 2,
    y0 = (50 - d) / 2,
    C = state.shape === 'L' ? cutGeo(W, D, roomCut()) : null;
  const pts = roomPoly(W, D, C);
  el.innerHTML = `<svg viewBox="0 0 70 50" aria-hidden="true"><polygon points="${pts.map(([x,y])=>(x0+x*k).toFixed(1)+','+(y0+(D-y)*k).toFixed(1)).join(' ')}" fill="var(--room)" stroke="var(--muted)" stroke-width="1.2"/></svg>`;
  $('#lFields').hidden = state.shape !== 'L';
}

function setStatus(msg, err) {
  const s = $('#status');
  s.textContent = msg;
  s.classList.toggle('err', !!err);
}

function generate() {
  if (busy) return;
  readInputs();
  const inv = effInv(),
    own = {
      ...state.inv
    },
    cut = roomCut();
  if (!TYPES.some(t => t.kind === 'C' && inv[t.id] > 0)) {
    setStatus('Ohne Kurven lässt sich kein Rundkurs bauen. Bitte mindestens eine Kurvensorte erhöhen.', true);
    return;
  }
  const curveDeg = TYPES.filter(t => t.kind === 'C').reduce((s, t) => s + t.ang * inv[t.id], 0);
  if (curveDeg < 360) {
    setStatus('Die Kurven ergeben zusammen nur ' + curveDeg + '°. Für einen geschlossenen Kurs braucht es mindestens 360°.', true);
    return;
  }
  busy = true;
  const btn = $('#genBtn');
  btn.disabled = true;
  btn.textContent = 'Berechne …';
  const seed = (Math.random() * 4294967296) >>> 0,
    rng = mulberry32(seed);
  const pref = state.pref;
  const base = {
    inv,
    own,
    cut,
    W: state.W,
    D: state.D,
    buf: state.buf,
    tol: state.tol,
    flat: state.flat,
    allSw: state.allSw,
    even: state.even,
    complex: pref === 'complex'
  };
  const cands = [];
  let tries = 0;
  const t0 = performance.now();
  const curSig = state.hi >= 0 ? state.hist[state.hi].sig : null;
  const want = 32,
    NV = 10; // collect a pool, then offer the 10 best/most different
  function slice() {
    const ts = performance.now();
    while (performance.now() - ts < 35 && cands.length < want) {
      tries++;
      const prefW = pref === 'long' ? 1.0 : pref === 'compact' ? -0.6 : (rng() * 1.2);
      const cx = {
        ...base,
        prefW
      };
      const seq = genCurves(rng, cx);
      if (!seq) continue;
      const res = anneal(rng, seq, cx);
      if (!res) continue;
      const lay = buildLayout(rng, seq, res.cnt, cx);
      if (!lay) continue;
      if (lay.sig === curSig || cands.some(c => c.sig === lay.sig)) continue;
      cands.push(lay);
    }
    const el = performance.now() - t0;
    if (el > 900) btn.textContent = 'Berechne … ' + Math.min(cands.length, NV) + '/' + NV;
    if (cands.length >= want || (el > 1800 && cands.length >= NV) || (el > 6000 && cands.length > 0) || el > 9000) finish();
    else setTimeout(slice, 0);
  }

  function finish() {
    busy = false;
    btn.disabled = false;
    btn.textContent = 'Neue Strecke generieren';
    if (!cands.length) {
      setStatus('Kein gültiges Layout für ' + roomText(state.W, state.D, cut) + ' gefunden (' + tries + ' Versuche). ' + (cut ? 'Bei einer L-Form müssen beide Schenkel breit genug für eine Kurve sein (mit Kurve 2/30° etwa 120 cm). Kleinere Aussparung, mehr Fläche oder Zusatzschienen mit engeren Kurven helfen. ' : '') + (state.allSw ? 'Die drei Weichen brauchen zusammen 2,07 m Gerade. Probiere es ohne „Alle Weichen einbauen“, oder vergrößere die Fläche.' : 'Fläche vergrößern, Randpuffer verkleinern' + (state.flat ? ' oder Überführungen erlauben.' : '.')), true);
      return;
    }
    const buyW = c => 1 / (1 + 0.25 * buyCount(c.used)); // prefer layouts that need fewer extra parts
    // Slotcar Manager: how much of the room the track uses (L rooms!), and how intricate it is
    const fillOf = l => {
      if (l.fill != null) return l.fill;
      const C = cutGeo(l.W, l.D, l.cut),
        pts = l.samples.filter((_, i) => i % 3 === 0);
      let all = 0,
        near = 0;
      for (let x = 10; x < l.W; x += 20)
        for (let y = 10; y < l.D; y += 20) {
          if (C && cutDepth(C, x, y) > 0) continue;
          all++;
          if (pts.some(q => (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y) < 3600)) near++;
        }
      return (l.fill = all ? near / all : 1);
    };
    const turns = l => {
      let n = 0,
        last = 0;
      for (const p of l.pieces)
        if (T[p.id].kind === 'C') {
          if (p.sign !== last) n++;
          last = p.sign;
        }
      return n;
    };
    const twist = l => (1 + bridgesOf(l).length) * (1 + turns(l) / 4);
    let order;
    if (pref === 'long') order = cands.slice().sort((a, b) => b.total * fillOf(b) * buyW(b) - a.total * fillOf(a) * buyW(a));
    else if (pref === 'complex') order = cands.map(c => ({
      c,
      k: Math.pow(rng() + 1e-9, 1 / (Math.pow(twist(c), 2) * fillOf(c) * buyW(c)))
    })).sort((a, b) => b.k - a.k).map(o => o.c);
    else if (pref === 'compact') order = cands.slice().sort((a, b) => a.outer.w * a.outer.d / buyW(a) - b.outer.w * b.outer.d / buyW(b));
    else { // variety, but lean towards using more of the set: weighted order without repeats
      order = cands.map(c => ({
        c,
        k: Math.pow(rng() + 1e-9, 1 / (Math.pow(c.total / 100, 2) * Math.pow(fillOf(c), 2) * twist(c) * buyW(c)))
      })).sort((a, b) => b.k - a.k).map(o => o.c);
    }
    // Slotcar Manager: "both lanes about the same length" first, in steps of 10 cm (stable, so the preference above still counts)
    const laneDiff = l => Math.abs(l.laneL - l.laneR);
    if (state.even) order = order.map((c, i) => ({
      c,
      i,
      k: Math.round(laneDiff(c) / 10)
    })).sort((a, b) => a.k - b.k || a.i - b.i).map(o => o.c);
    // different shapes first (another curve sequence), then fill up
    const shape = l => l.pieces.filter(p => T[p.id].kind === 'C').map(p => p.id + (p.sign > 0 ? '+' : '-')).join('') + ('b' + bridgesOf(l).length);
    const picked = [],
      seen = new Set();
    for (const c of order) {
      if (picked.length >= NV) break;
      const k = shape(c);
      if (!seen.has(k) && (!state.even || laneDiff(c) <= laneDiff(order[0]) + 10)) {
        seen.add(k);
        picked.push(c);
      }
    }
    for (const c of order) {
      if (picked.length >= NV) break;
      if (!picked.includes(c)) picked.push(c);
    }
    const bid = seed.toString(36);
    picked.forEach((c, i) => {
      c.seed = seed;
      c.batchId = bid;
      c.vi = i;
    });
    state.batch = {
      id: bid,
      list: picked
    };
    const chosen = picked[0];
    state.hist = state.hist.slice(0, state.hi + 1);
    state.hist.push(chosen);
    if (state.hist.length > 30) state.hist.shift();
    state.hi = state.hist.length - 1;
    $('#saveName').value = '';
    setAct('');
    const nb = buyCount(chosen.used);
    const evenNote = !state.even ? '' : laneDiff(chosen) < 10 ? ' Beide Spuren sind gleich lang (' + laneText(chosen) + ').' :
      ' Gleich lange Spuren waren hier nicht möglich (' + laneText(chosen) + '). Dafür braucht es eine Acht mit Brücke' + (state.flat ? ' (also ohne „flach“)' : '') + ' oder eine Kreuzung (Zusatzteil).';
    setStatus((picked.length < NV ? 'Nur ' + picked.length + ' Variante' + (picked.length > 1 ? 'n' : '') + ' gefunden, mehr passen kaum in die Fläche' : picked.length + ' Varianten zur Auswahl') + ' (' + cands.length + ' gültige aus ' + tries + ' Versuchen). Klicke über dem Plan eine an. Variante 1 wird gezeigt' +
      (state.ex.on ? (nb ? ', sie braucht ' + nb + ' Zusatzteil' + (nb > 1 ? 'e' : '') + ' (rot markiert).' : ', sie kommt ohne Zusatzteile aus.') : '.') + evenNote);
    showCurrent();
  }
  setTimeout(slice, 10);
}
