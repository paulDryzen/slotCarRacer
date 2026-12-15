"use strict";
/*
 * 06-schienen-tauschen.js
 *
 * Schienen im fertigen Plan anklicken, tauschen oder ersetzen.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- swapping / replacing pieces ---------- */
const edit = {
  lay: null,
  sel: -1,
  partners: null,
  repl: []
};
let planGeom = null;
const STRAIGHT_IDS = TYPES.filter(t => t.kind !== 'C' && t.id !== 'cu').map(t => t.id);
const CURVE_IDS = TYPES.filter(t => t.kind === 'C').map(t => t.id);
const isStraight = p => T[p.id].kind !== 'C' && p.id !== 'cu';

function pieceName(p) {
  const ty = T[p.id];
  return ty.name + (ty.kind === 'C' ? (p.sign > 0 ? ' links' : ' rechts') : '') + ' (' + ty.code + ')';
}

function editCx(lay) {
  return {
    inv: effInv(),
    own: state.inv,
    cut: lay.cut || null,
    W: lay.W,
    D: lay.D,
    buf: lay.buf,
    tol: Math.max(state.tol, (lay.err || 0) + 0.01),
    flat: state.flat && !lay.bridge,
    allSw: false
  };
}

function groupCodes(ids) {
  const m = new Map();
  ids.forEach(id => m.set(id, (m.get(id) || 0) + 1));
  return [...m].map(([id, k]) => (k > 1 ? k + ' × ' : '') + T[id].code).join(' + ');
}
/* multisets of ids (at most maxN pieces) whose measure adds up to target */
function combos(ids, target, measure, maxN) {
  const out = [];
  (function rec(start, acc, sum) {
    if (acc.length && Math.abs(sum - target) < 0.05) {
      out.push(acc.slice());
      return;
    }
    if (acc.length >= maxN || sum > target + 0.05) return;
    for (let k = start; k < ids.length; k++) {
      acc.push(ids[k]);
      rec(k, acc, sum + measure(ids[k]));
      acc.pop();
    }
  })(0, [], 0);
  return out;
}

function computeEdit() {
  const lay = current();
  edit.partners = new Map();
  edit.repl = [];
  if (!lay || edit.lay !== lay || edit.sel < 0 || edit.sel >= lay.pieces.length) {
    edit.sel = -1;
    return;
  }
  const P = lay.pieces,
    n = P.length,
    i = edit.sel,
    cx = editCx(lay);
  const base = P.map(p => ({
      id: p.id,
      sign: p.sign
    })),
    same = (a, b) => a.id === b.id && (a.sign || 0) === (b.sign || 0);
  // 1) swap with another piece of the plan
  for (let j = 0; j < n; j++) {
    if (j === i || same(P[i], P[j])) continue;
    const list = base.slice();
    list[i] = base[j];
    list[j] = base[i];
    const r = finalizePieces(list, cx, {
      fig8: lay.fig8,
      prefH: k => P[k].h
    });
    if (r.lay) edit.partners.set(j, {
      lay: r.lay,
      ci: r.ci
    });
  }
  // 2) replace this piece (alone or together with a neighbour) by free parts of the same length / angle
  if (P[i].id === 'cu') return;
  const straight = isStraight(P[i]),
    wins = [
      [i, i]
    ];
  const fits = k => k >= 0 && k < n && (straight ? isStraight(P[k]) : (T[P[k].id].kind === 'C' && P[k].sign === P[i].sign));
  if (fits(i - 1)) wins.push([i - 1, i]);
  if (fits(i + 1)) wins.push([i, i + 1]);
  const inv = effInv(),
    free = {};
  TYPES.forEach(t => free[t.id] = Math.max(0, inv[t.id] - (lay.used[t.id] || 0)));
  const seen = new Set();
  for (const [a, b] of wins) {
    const orig = P.slice(a, b + 1).map(p => p.id);
    const target = orig.reduce((s, id) => s + (straight ? T[id].len : T[id].ang), 0);
    const ids = straight ? STRAIGHT_IDS : CURVE_IDS;
    for (const cand of combos(ids, target, id => straight ? T[id].len : T[id].ang, 4)) {
      if (cand.slice().sort().join() === orig.slice().sort().join()) continue;
      if (orig.length > 1 && cand.some(id => orig.includes(id))) continue; // only a single swap plus reordering
      const need = {};
      cand.forEach(id => need[id] = (need[id] || 0) + 1);
      const back = {};
      orig.forEach(id => back[id] = (back[id] || 0) + 1);
      if (Object.keys(need).some(id => need[id] > free[id] + (back[id] || 0))) continue;
      const repl = cand.map(id => ({
        id,
        sign: straight ? undefined : P[i].sign
      }));
      const list = base.slice(0, a).concat(repl, base.slice(b + 1));
      const delta = repl.length - (b - a + 1);
      const r = finalizePieces(list, cx, {
        fig8: lay.fig8,
        prefH: k => k < a ? P[k].h : k > b + delta ? P[k - delta].h : null
      });
      if (!r.lay || seen.has(r.lay.sig)) continue;
      seen.add(r.lay.sig);
      edit.repl.push({
        lay: r.lay,
        ci: r.ci,
        a,
        label: groupCodes(orig) + ' → ' + groupCodes(cand),
        title: orig.map(id => T[id].name).join(' + ') + ' ersetzen durch ' + cand.map(id => T[id].name).join(' + ')
      });
    }
  }
}

function selectPiece(idx) {
  edit.lay = current();
  edit.sel = idx;
  computeEdit();
  draw();
  renderSwap();
}

function applyEdit(res, newSel, msg) {
  const old = current(),
    lay = res.lay;
  lay.seed = old.seed;
  lay.edited = true;
  lay.baseName = old.savedName || old.baseName || null;
  lay.custom = !!old.custom;
  state.hist = state.hist.slice(0, state.hi + 1);
  state.hist.push(lay);
  if (state.hist.length > 30) state.hist.shift();
  state.hi = state.hist.length - 1;
  edit.lay = lay;
  edit.sel = newSel;
  computeEdit();
  showCurrent();
  setAct(msg + ' Mit „Rückgängig“ oder ← kommst du zurück.', 'ok');
}

function doSwap(j) {
  const lay = current(),
    res = edit.partners && edit.partners.get(j);
  if (!res) return;
  const i = edit.sel,
    n = lay.pieces.length;
  applyEdit(res, ((j - res.ci) % n + n) % n, pieceName(lay.pieces[i]) + ' und ' + pieceName(lay.pieces[j]) + ' getauscht.');
}

function doReplace(k) {
  const r = edit.repl[k];
  if (!r) return;
  const n = r.lay.pieces.length;
  applyEdit(r, ((r.a - r.ci) % n + n) % n, 'Ersetzt: ' + r.label + '.');
}

function renderSwap() {
  const box = $('#swapBar'),
    lay = current();
  if (!lay) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const on = edit.lay === lay && edit.sel >= 0;
  box.classList.toggle('on', on);
  const undo = lay.edited && state.hi > 0 ? '<button class="link" type="button" data-act="undo">Rückgängig</button>' : '';
  if (!on) {
    box.innerHTML = `<div class="head"><span class="hint"><b>Schienen tauschen:</b> Klicke im Plan auf eine Schiene. Grün markiert der Plan dann alle Schienen, mit denen sie getauscht werden kann.</span>${undo?'<span class="sp">'+undo+'</span>':''}</div>`;
    return;
  }
  const P = lay.pieces,
    i = edit.sel,
    n = P.length,
    prev = (i - 1 + n) % n,
    next = (i + 1) % n,
    cnt = edit.partners.size;
  const nb = (j, txt) => {
    const ok = edit.partners.has(j),
      why = ok ? '' : (P[j].id === P[i].id && (P[j].sign || 0) === (P[i].sign || 0) ? 'Gleiche Schiene, ein Tausch ändert nichts' : 'Dieser Tausch würde die Strecke ungültig machen');
    return `<button class="btn" type="button" data-act="swap" data-j="${j}" ${ok?'':'disabled'} title="${esc(why||pieceName(P[j]))}">${txt}</button>`;
  };
  let h = `<div class="head"><b>${esc(pieceName(P[i]))}</b><span class="mt">Schiene ${i+1} von ${n} ab Control Unit</span><span class="sp">${undo}<button class="link" type="button" data-act="close">Auswahl aufheben</button></span></div>`;
  h += `<div class="row"><span class="lbl">Verschieben</span>${nb(prev,'← mit Vorgänger tauschen')}${nb(next,'mit Nachfolger tauschen →')}</div>`;
  h += `<div class="hint">${cnt?'<span class="ok-dot"></span>'+cnt+(cnt>1?' Schienen sind':' Schiene ist')+' im Plan grün markiert. Klicke eine davon an, um zu tauschen.'
    :T[P[i].id].kind==='C'?'Kein Tausch möglich: Gleiche Kurven ändern nichts, und eine Gerade oder eine Kurve in die andere Richtung an dieser Stelle würde die Strecke aufbrechen.'
    :'Diese Schiene lässt sich mit keiner anderen tauschen, ohne dass die Strecke aufgeht, sich überschneidet oder nicht mehr in die Fläche passt.'}</div>`;
  if (P[i].id !== 'cu') {
    h += `<div class="row"><span class="lbl">Ersetzen</span>${edit.repl.length?edit.repl.map((r,k)=>`<button class="btn" type="button" data-act="repl" data-k="${k}" title="${esc(r.title)}">${esc(r.label)}</button>`).join('')
      :'<span class="hint">Kein passender Ersatz aus den freien Teilen deiner Stückliste.</span>'}</div>`;
  }
  box.innerHTML = h;
}

function hitPiece(e, samples) {
  if (!planGeom || !samples || !samples.length) return -1;
  const rc = e.currentTarget.getBoundingClientRect(),
    G = planGeom;
  const x = (e.clientX - rc.left - G.ox) / G.scale,
    y = G.D - (e.clientY - rc.top - G.pad) / G.scale;
  let best = -1,
    bd = 1e18;
  for (const q of samples) {
    const d = (q.x - x) * (q.x - x) + (q.y - y) * (q.y - y);
    if (d < bd) {
      bd = d;
      best = q.pi;
    }
  }
  const hit = HW + Math.max(2, 6 / G.scale);
  return bd <= hit * hit ? best : -1;
}

function planClick(e) {
  if (B.on) {
    buildClick(e);
    return;
  }
  const lay = current();
  if (!lay || !planGeom) return;
  const best = hitPiece(e, lay.samples);
  const active = edit.lay === lay && edit.sel >= 0;
  if (best < 0) {
    if (active) selectPiece(-1);
    return;
  }
  if (active && edit.partners.has(best)) {
    doSwap(best);
    return;
  }
  selectPiece(active && best === edit.sel ? -1 : best);
}
