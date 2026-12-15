"use strict";
/*
 * 08-gespeicherte-layouts.js
 *
 * Layouts speichern, laden, löschen, exportieren und importieren
 * (im Browser-Speicher oder, als Claude-Artifact, im Claude-Konto).
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- saved layouts ---------- */
const SAVED_KEY = 'carrera-planer-saved-v1';
const store = {
  kind: 'pending',
  items: [],
  col: null,
  ready: false,
  saving: false
};
let dlNs = null;
const r3 = v => Math.round(v * 1000) / 1000;
const esc = s => String(s).replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
} [c]));
const current = () => state.hi >= 0 ? state.hist[state.hi] : null;

function setAct(msg, kind) {
  const s = $('#actStatus');
  s.textContent = msg || '';
  s.classList.toggle('err', kind === true || kind === 'err');
  s.classList.toggle('ok', kind === 'ok');
}

function defaultName(lay) {
  const nb = bridgesOf(lay).length;
  return (nb > 1 ? 'Kurs mit ' + nb + ' Brücken' : lay.fig8 ? 'Acht' : nb ? 'Kurs mit Brücke' : 'Rundkurs') + ' ' + fmt(lay.total / 100, 1) + ' m · ' + (lay.cut ? 'L ' : '') + fmt(lay.W, 0) + '×' + fmt(lay.D, 0);
}

function serialize(lay, name, id) {
  const b = lay.bridge,
    r3b = x => ({
      sUp: r3(x.sUp),
      sLow: r3(x.sLow),
      x: r3(x.x),
      y: r3(x.y),
      angle: r3(x.angle),
      P: r3(x.P),
      R: r3(x.R)
    });
  return {
    id,
    v: 1,
    name,
    createdAt: new Date().toISOString(),
    W: lay.W,
    D: lay.D,
    buf: lay.buf,
    cut: lay.cut ? {
      w: lay.cut.w,
      d: lay.cut.d,
      corner: lay.cut.corner
    } : null,
    total: r3(lay.total),
    err: r3(lay.err),
    eh: r3(lay.eh || 0),
    outer: {
      x: r3(lay.outer.x),
      y: r3(lay.outer.y),
      w: r3(lay.outer.w),
      d: r3(lay.outer.d)
    },
    trackOnly: {
      w: r3(lay.trackOnly.w),
      d: r3(lay.trackOnly.d)
    },
    laneL: r3(lay.laneL),
    laneR: r3(lay.laneR),
    fig8: !!lay.fig8,
    sig: lay.sig,
    seed: lay.seed == null ? null : lay.seed,
    bridge: b ? {
      sUp: r3(b.sUp),
      sLow: r3(b.sLow),
      x: r3(b.x),
      y: r3(b.y),
      angle: r3(b.angle),
      P: r3(b.P),
      R: r3(b.R)
    } : null,
    bridges: bridgesOf(lay).map(r3b),
    pieces: lay.pieces.map(p => ({
      id: p.id,
      sign: p.sign || 0,
      x: r3(p.x),
      y: r3(p.y),
      h: r3(p.h),
      s0: r3(p.s0),
      s1: r3(p.s1),
      elev: r3(p.elev || 0)
    }))
  };
}

function deserialize(rec) {
  if (!rec || !Array.isArray(rec.pieces) || !rec.pieces.length || !rec.outer || !rec.trackOnly) return null;
  if (!rec.pieces.every(p => p && T[p.id] && [p.x, p.y, p.h, p.s0, p.s1].every(v => isFinite(v)))) return null;
  const pieces = rec.pieces.map(p => ({
    id: p.id,
    sign: p.sign || undefined,
    x: +p.x,
    y: +p.y,
    h: +p.h,
    s0: +p.s0,
    s1: +p.s1,
    elev: +p.elev || 0,
    len: T[p.id].len
  }));
  const samples = [];
  pieces.forEach((p, pi) => {
    const steps = Math.max(2, Math.ceil(p.len / 3));
    for (let i = 0; i < steps; i++) {
      const q = pointOn(p, i / steps);
      samples.push({
        x: q.x,
        y: q.y,
        h: q.h,
        s: p.s0 + p.len * i / steps,
        pi
      });
    }
  });
  const used = {};
  TYPES.forEach(t => used[t.id] = 0);
  pieces.forEach(p => used[p.id]++);
  const b = rec.bridge && isFinite(rec.bridge.sUp) ? {
    sUp: +rec.bridge.sUp,
    sLow: +rec.bridge.sLow,
    x: +rec.bridge.x,
    y: +rec.bridge.y,
    angle: +rec.bridge.angle,
    P: +rec.bridge.P,
    R: +rec.bridge.R
  } : null;
  const bridges = Array.isArray(rec.bridges) && rec.bridges.length ? rec.bridges.filter(x => x && isFinite(x.sUp)).map(x => ({
    sUp: +x.sUp,
    sLow: +x.sLow,
    x: +x.x,
    y: +x.y,
    angle: +x.angle,
    P: +x.P,
    R: +x.R
  })) : b ? [b] : [];
  const cut = rec.cut && isFinite(rec.cut.w) && isFinite(rec.cut.d) && CORNER_TXT[rec.cut.corner] ? {
    w: +rec.cut.w,
    d: +rec.cut.d,
    corner: rec.cut.corner
  } : null;
  return {
    pieces,
    samples,
    total: +rec.total,
    err: +rec.err || 0,
    eh: +rec.eh || 0,
    bridge: bridges[0] || null,
    bridges,
    W: +rec.W,
    D: +rec.D,
    buf: +rec.buf || 0,
    cut,
    outer: {
      x: +rec.outer.x,
      y: +rec.outer.y,
      w: +rec.outer.w,
      d: +rec.outer.d
    },
    trackOnly: {
      w: +rec.trackOnly.w,
      d: +rec.trackOnly.d
    },
    used,
    laneL: +rec.laneL || 0,
    laneR: +rec.laneR || 0,
    fig8: !!rec.fig8,
    sig: String(rec.sig || pieces.map(p => p.id + (p.sign || '')).join(',')),
    seed: isFinite(rec.seed) && rec.seed !== null ? +rec.seed : null,
    savedId: rec.id,
    savedName: String(rec.name || 'Layout').slice(0, 60)
  };
}

function loadLocal() {
  store.kind = 'local';
  try {
    const a = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    store.items = Array.isArray(a) ? a : [];
  } catch (e) {
    store.items = [];
    store.memOnly = true;
  }
  store.ready = true;
  renderSaved();
  updateActions();
}

function persistLocal() {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(store.items));
    return true;
  } catch (e) {
    return false;
  }
}
async function initStore() {
  const cl = window.claude;
  if (!cl || typeof cl.use !== 'function') {
    loadLocal();
    return;
  }
  cl.use('downloads').then(d => {
    dlNs = d;
  }).catch(() => {});
  let settled = false;
  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      loadLocal();
    }
  }, 10000);
  try {
    const [db, user] = await Promise.all([cl.use('db'), cl.use('user')]);
    const uid = user ? await user.id() : null;
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (!db || !uid) {
      loadLocal();
      return;
    }
    store.kind = 'db';
    store.col = db.collection('data/users/' + uid);
    renderSaved();
    const slow = setTimeout(() => {
      if (!store.ready) $('#savedList').innerHTML = '<div class="empty">Deine gespeicherten Layouts sind gerade nicht erreichbar. Die Seite versucht es weiter.</div>';
    }, 10000);
    store.col.onSnapshot(snap => {
      if (!snap.metadata.fromCache) clearTimeout(slow);
      store.items = snap.docs.map(d => Object.assign({}, d.data(), {
        id: d.id
      }));
      store.ready = true;
      renderSaved();
      updateActions();
    }, err => {
      clearTimeout(slow);
      setAct('Gespeicherte Layouts konnten nicht geladen werden (' + (err && err.code || 'Fehler') + '). Neue Layouts werden in diesem Browser gespeichert.', true);
      loadLocal();
    });
  } catch (e) {
    if (!settled) {
      settled = true;
      clearTimeout(timer);
      loadLocal();
    }
  }
}

function updateActions() {
  const lay = current(),
    sb = $('#saveBtn'),
    gb = $('#guideBtn');
  gb.disabled = !lay;
  $('#guideHtmlBtn').disabled = !lay;
  if (!store.ready) {
    sb.disabled = true;
    sb.textContent = 'Speicher wird geladen …';
    return;
  }
  const saved = !!lay && store.items.some(i => i.sig === lay.sig);
  sb.disabled = !lay || saved || store.saving;
  sb.textContent = store.saving ? 'Speichere …' : saved ? 'Gespeichert ✓' : 'Layout speichern';
}
async function saveCurrent() {
  const lay = current();
  if (!lay || !store.ready || store.saving) return;
  const name = ($('#saveName').value.trim() || defaultName(lay)).slice(0, 60);
  const id = 'l' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
  const rec = serialize(lay, name, id);
  store.saving = true;
  updateActions();
  try {
    if (store.kind === 'db') {
      const body = Object.assign({}, rec);
      delete body.id;
      await store.col.doc(id).set(body);
    } else {
      store.items.push(rec);
      if (!persistLocal()) store.memOnly = true;
      renderSaved();
    }
    lay.savedId = id;
    lay.savedName = name;
    $('#planTitle').textContent = 'Bauplan · ' + name;
    if (store.memOnly) setAct('„' + name + '“ gemerkt, aber nur bis zum Neuladen: Dieser Browser sperrt den Speicher (z. B. privates Fenster). Sichere es mit „Alle exportieren“.', true);
    else setAct('„' + name + '“ gespeichert.', 'ok');
  } catch (e) {
    const c = e && e.code;
    setAct(c === 'quota_exceeded' ? 'Der Speicher ist voll. Lösche ältere Layouts und versuche es noch einmal.' :
      'Speichern hat nicht geklappt (' + (c || 'unbekannter Fehler') + '). Bitte noch einmal versuchen.', true);
  }
  store.saving = false;
  updateActions();
  renderSavedActive();
}
async function deleteSaved(id) {
  try {
    if (store.kind === 'db') await store.col.doc(id).delete();
    else {
      store.items = store.items.filter(i => i.id !== id);
      persistLocal();
      renderSaved();
    }
    state.hist.forEach(l => {
      if (l.savedId === id) {
        delete l.savedId;
      }
    });
    updateActions();
    setAct('Layout gelöscht.', 'ok');
  } catch (e) {
    setAct('Löschen hat nicht geklappt (' + (e && e.code || 'Fehler') + ').', true);
  }
}

function loadSaved(rec) {
  const lay = deserialize(rec);
  if (!lay) {
    setAct('Dieses gespeicherte Layout ist beschädigt und kann nicht geladen werden.', true);
    return;
  }
  state.hist = state.hist.slice(0, state.hi + 1);
  state.hist.push(lay);
  state.hi = state.hist.length - 1;
  $('#inW').value = lay.W;
  $('#inD').value = lay.D;
  $('#inBuf').value = lay.buf;
  setShapeUI(lay.cut);
  readInputs();
  $('#saveName').value = lay.savedName;
  setStatus('Gespeichertes Layout „' + lay.savedName + '“ geladen.');
  showCurrent();
  $('.plan').scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'start'
  });
}

function renderSaved() {
  const host = $('#savedList');
  $('#savedWhere').textContent = store.kind === 'db' ? 'In deinem Claude-Konto, nur für dich sichtbar' : store.kind === 'local' ? (store.memOnly ? 'Nur bis zum Neuladen, Browser-Speicher gesperrt' : 'In diesem Browser gespeichert') : '';
  if (!store.ready) {
    host.innerHTML = '<div class="empty">Gespeicherte Layouts werden geladen …</div>';
    return;
  }
  const items = [...store.items].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  if (!items.length) {
    host.innerHTML = '<div class="empty">Noch keine Layouts gespeichert. Erzeuge eine Strecke, gib ihr über dem Plan einen Namen und klicke auf „Layout speichern“.</div>';
    return;
  }
  host.innerHTML = '';
  const col = colors(),
    dpr = window.devicePixelRatio || 1;
  for (const rec of items) {
    const lay = deserialize(rec);
    if (!lay) continue;
    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.id = rec.id;
    card.dataset.sig = lay.sig;
    const cv = document.createElement('canvas');
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', 'Vorschau ' + lay.savedName);
    card.appendChild(cv);
    const body = document.createElement('div');
    body.className = 'body';
    const nm = document.createElement('div');
    nm.className = 'nm';
    nm.textContent = lay.savedName;
    const mt = document.createElement('div');
    mt.className = 'mt';
    let date = '';
    try {
      date = new Date(rec.createdAt).toLocaleDateString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch (e) {}
    mt.textContent = fmt(lay.outer.w, 0) + ' × ' + fmt(lay.outer.d, 0) + ' cm · ' + fmt(lay.total / 100, 2) + ' m · ' + lay.pieces.length + ' Teile' + (lay.bridge ? ' · Brücke' : '') + (date ? ' · ' + date : '');
    body.append(nm, mt);
    card.appendChild(body);
    const row = document.createElement('div');
    row.className = 'row';
    const bShow = document.createElement('button');
    bShow.type = 'button';
    bShow.className = 'btn';
    bShow.textContent = 'Anzeigen';
    const bGuide = document.createElement('button');
    bGuide.type = 'button';
    bGuide.className = 'btn';
    bGuide.textContent = 'PDF';
    bGuide.title = 'Bauanleitung als PDF';
    const bHtml = document.createElement('button');
    bHtml.type = 'button';
    bHtml.className = 'btn';
    bHtml.textContent = 'HTML';
    bHtml.title = 'Bauanleitung als HTML';
    const bDel = document.createElement('button');
    bDel.type = 'button';
    bDel.className = 'btn del';
    bDel.textContent = 'Löschen';
    bShow.addEventListener('click', () => loadSaved(rec));
    cv.addEventListener('click', () => loadSaved(rec));
    bGuide.addEventListener('click', () => downloadGuide(lay, lay.savedName, 'pdf'));
    bHtml.addEventListener('click', () => downloadGuide(lay, lay.savedName, 'html'));
    let armed = null;
    bDel.addEventListener('click', () => {
      if (!armed) {
        bDel.classList.add('confirm');
        bDel.textContent = 'Wirklich löschen?';
        armed = setTimeout(() => {
          armed = null;
          bDel.classList.remove('confirm');
          bDel.textContent = 'Löschen';
        }, 4000);
        return;
      }
      clearTimeout(armed);
      armed = null;
      bDel.disabled = true;
      deleteSaved(rec.id);
    });
    row.append(bShow, bGuide, bHtml, bDel);
    card.appendChild(row);
    host.appendChild(card);
    renderPlan(cv, lay, {
      cssW: Math.max(200, card.clientWidth),
      maxH: 190,
      col,
      labels: false,
      dpr,
      pad: 8,
      compact: true,
      buy: buyMarks(lay.pieces)
    });
  }
  renderSavedActive();
}

function renderSavedActive() {
  const lay = current();
  document.querySelectorAll('.card').forEach(c => c.classList.toggle('active', !!lay && c.dataset.sig === lay.sig));
}
