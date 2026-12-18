"use strict";
/*
 * 11-bedienung.js
 *
 * Verknüpft Knöpfe, Eingabefelder und Tastatur mit den Funktionen und startet das Programm.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- wiring ---------- */
function initInputs() {
  $('#inW').value = state.W;
  $('#inD').value = state.D;
  $('#inBuf').value = state.buf;
  $('#inTol').value = state.tol;
  $('#inPref').value = state.pref;
  $('#inFlat').checked = state.flat;
  $('#inSw').checked = state.allSw;
  $('#inEven').checked = state.even;
  $('#inLbl').checked = state.labels;
  setShapeUI(roomCut() || {
    w: state.cw,
    d: state.cd,
    corner: state.corner,
    off: true
  });
}
/* puts a room shape into the inputs; cut null = rectangle (keeps the last L sizes) */
function setShapeUI(cut) {
  const L = !!cut && !cut.off;
  $('#shRect').setAttribute('aria-pressed', String(!L));
  $('#shL').setAttribute('aria-pressed', String(L));
  if (cut) {
    $('#inCw').value = cut.w;
    $('#inCd').value = cut.d;
    $('#inCorner').value = cut.corner;
  }
  $('#lFields').hidden = !L;
}

function roomChanged() {
  readInputs();
  if (B.on) {
    B.report = null;
    B.proposal = null;
    renderBuild();
  } else if (!current()) draw();
  setStatus(state.shape === 'L' ? 'L-Form: ' + roomText(state.W, state.D, roomCut()) + '. Mit „Neue Strecke generieren“ neu berechnen.' : 'Rechteckiger Raum. Mit „Neue Strecke generieren“ neu berechnen.');
}
$('#shRect').addEventListener('click', () => {
  setShapeUI(null);
  roomChanged();
});
$('#shL').addEventListener('click', () => {
  setShapeUI({
    w: $('#inCw').value,
    d: $('#inCd').value,
    corner: $('#inCorner').value
  });
  roomChanged();
});
['#inCw', '#inCd', '#inCorner'].forEach(s => $(s).addEventListener('change', () => {
  roomChanged();
  $('#inCw').value = state.cw;
  $('#inCd').value = state.cd;
}));
['#inCw', '#inCd'].forEach(s => $(s).addEventListener('keydown', e => {
  if (e.key === 'Enter') generate();
}));
['#inW', '#inD'].forEach(s => $(s).addEventListener('change', () => {
  readInputs();
  drawRoomIcon();
}));
$('#ownExt').addEventListener('click', () => {
  state.showOwnExt = !state.showOwnExt;
  renderParts();
  updateUsed(current());
});
$('#exOn').addEventListener('change', () => {
  state.ex.on = $('#exOn').checked;
  save();
  renderCatalog();
  if (B.on) renderBuild();
  setStatus(state.ex.on ? 'Zusatzschienen sind erlaubt. Die nächste generierte Strecke darf sie verwenden.' : 'Nur noch Teile aus deiner Stückliste.');
});
$('#exList').addEventListener('change', e => {
  const c = e.target.closest('input[data-ex]');
  if (!c) return;
  state.ex.allow[c.dataset.ex] = c.checked;
  save();
  renderCatalog();
  if (B.on) renderBuild();
});
$('#exList').addEventListener('click', e => {
  const b = e.target.closest('button[data-exid]');
  if (!b || b.disabled) return;
  const id = b.dataset.exid;
  state.ex.max[id] = Math.max(0, Math.min(99, (state.ex.max[id] | 0) + (+b.dataset.d)));
  save();
  b.parentElement.querySelector('output').textContent = state.ex.max[id];
  updateExMeta();
  if (B.on) renderBuild();
});
document.addEventListener('click', e => {
  const b = e.target.closest('.stepper button[data-id]');
  if (!b) return;
  const id = b.dataset.id,
    t = T[id],
    d = +b.dataset.d;
  state.inv[id] = Math.max(0, Math.min(t.max || 99, state.inv[id] + d));
  $('#cnt-' + id).textContent = state.inv[id];
  updateInvMeta();
  save();
  if (!B.on) showCurrent();
  renderVariants(); // red purchase marks follow the parts list
  setStatus('Bestand geändert. Mit „Neue Strecke generieren“ neu berechnen.');
});
$('#resetInv').addEventListener('click', () => {
  state.inv = defaults();
  save();
  renderParts();
  updateUsed(state.hi >= 0 ? state.hist[state.hi] : null);
  if (!B.on) showCurrent();
  renderVariants();
  setStatus('Set-Bestand von Mix ’n Race Volume 4 wiederhergestellt.');
});
$('#genBtn').addEventListener('click', generate);
$('#prev').addEventListener('click', () => {
  if (state.hi > 0) {
    state.hi--;
    showCurrent();
  }
});
$('#next').addEventListener('click', () => {
  if (state.hi < state.hist.length - 1) {
    state.hi++;
    showCurrent();
  }
});
$('#inLbl').addEventListener('change', () => {
  state.labels = $('#inLbl').checked;
  save();
  draw();
});
['#inW', '#inD', '#inBuf', '#inTol'].forEach(s => $(s).addEventListener('keydown', e => {
  if (e.key === 'Enter') generate();
}));
let rz;
window.addEventListener('resize', () => {
  clearTimeout(rz);
  rz = setTimeout(draw, 80);
});
$('#cv').addEventListener('click', planClick);
$('#variants').addEventListener('click', e => {
  const b = e.target.closest('.vcard');
  if (b) pickVariant(+b.dataset.vi);
});
$('#swapBar').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]');
  if (!b || b.disabled) return;
  const a = b.dataset.act;
  if (a === 'close') selectPiece(-1);
  else if (a === 'swap') doSwap(+b.dataset.j);
  else if (a === 'repl') doReplace(+b.dataset.k);
  else if (a === 'undo' && state.hi > 0) {
    state.hi--;
    showCurrent();
    setAct('');
  }
});
document.addEventListener('keydown', e => {
  if (!B.on && e.key === 'Escape' && edit.sel >= 0 && edit.lay === current()) selectPiece(-1);
});
// race wiring
$('#rcStart').addEventListener('click', startRace);
$('#rcPause').addEventListener('click', () => {
  stopRaceLoop();
  renderLeaderboard();
});
$('#rcReset').addEventListener('click', resetRace);
$('#rcBatch').addEventListener('click', runBatch);
['#rcCars', '#rcLaps', '#rcGrip'].forEach(s => $(s).addEventListener('change', () => {
  if (!RACE.running && !RACE.batch && (!RACE.R || RACE.R.t === 0 || RACE.R.phase === 'done')) resetRace();
}));
$('#raceBtn').addEventListener('click', () => {
  $('#racePanel').scrollIntoView({
    behavior: 'smooth',
    block: 'start'
  });
  if (!RACE.running) {
    if (RACE.R && RACE.R.phase === 'done') resetRace();
    startRace();
  }
});
let rzr;
window.addEventListener('resize', () => {
  clearTimeout(rzr);
  rzr = setTimeout(() => {
    if (!B.on && RACE.lay) {
      raceBg();
      drawRace();
    }
  }, 120);
});
// builder wiring
$('#modeGen').addEventListener('click', () => {
  if (B.on) setMode(false);
});
$('#modeBuild').addEventListener('click', () => {
  if (!B.on) setMode(true);
});
$('#bPal').addEventListener('click', e => {
  const b = e.target.closest('.pbtn');
  if (b && !b.disabled) insertPiece(b.dataset.id);
});
$('#bPal').addEventListener('mouseover', e => {
  const b = e.target.closest('.pbtn'),
    id = b && !b.disabled ? b.dataset.id : null;
  if (id !== B.hover) {
    B.hover = id;
    drawBuild();
  }
});
$('#bPal').addEventListener('mouseleave', () => {
  if (B.hover) {
    B.hover = null;
    drawBuild();
  }
});
$('#bDirL').addEventListener('click', () => {
  B.dir = 1;
  persistBuild();
  renderBuild();
});
$('#bDirR').addEventListener('click', () => {
  B.dir = -1;
  persistBuild();
  renderBuild();
});
$('#bUndo').addEventListener('click', undoB);
$('#bRedo').addEventListener('click', redoB);
$('#bDel').addEventListener('click', deleteB);
$('#bCenter').addEventListener('click', centerB);
$('#bRot').addEventListener('click', () => rotateB(90));
$('#bRotL').addEventListener('click', () => rotateB(15));
$('#bRotR').addEventListener('click', () => rotateB(-15));
$('#cv').addEventListener('pointerdown', buildPointerDown);
$('#cv').addEventListener('pointermove', buildPointerMove);
$('#cv').addEventListener('pointerup', buildPointerUp);
$('#cv').addEventListener('pointercancel', buildPointerUp);
$('#bFromPlan').addEventListener('click', fromPlan);
$('#bClear').addEventListener('click', clearB);
$('#bTest').addEventListener('click', runTest);
$('#bComplete').addEventListener('click', () => doComplete(false));
$('#bReport').addEventListener('click', e => {
  const b = e.target.closest('button[data-b]');
  if (!b) return;
  if (b.dataset.b === 'accept') acceptProposal();
  else if (b.dataset.b === 'other') doComplete(true);
  else if (b.dataset.b === 'discard') {
    B.proposal = null;
    renderBuild();
    setAct('Vorschlag verworfen.');
  } else if (b.dataset.b === 'commit') commitBuild();
});
['#inW', '#inD', '#inBuf', '#inTol', '#inFlat'].forEach(s => $(s).addEventListener('change', () => {
  if (B.on) {
    readInputs();
    B.report = null;
    B.proposal = null;
    renderBuild();
  }
}));
document.addEventListener('click', e => {
  if (B.on && e.target.closest('.stepper button[data-id]')) renderBuild();
});
document.addEventListener('keydown', e => {
  if (!B.on) return;
  const tg = e.target;
  if (tg && (tg.tagName === 'INPUT' || tg.tagName === 'SELECT' || tg.tagName === 'TEXTAREA' || tg.isContentEditable)) return;
  const k = e.key,
    mod = e.ctrlKey || e.metaKey;
  if (mod && (k === 'z' || k === 'Z') && !e.shiftKey) {
    e.preventDefault();
    undoB();
  } else if (mod && (k === 'y' || k === 'Y' || ((k === 'z' || k === 'Z') && e.shiftKey))) {
    e.preventDefault();
    redoB();
  } else if (!mod && !e.altKey && (k === 'r' || k === 'R')) {
    e.preventDefault();
    flipKey();
  } else if (k === 'Delete' || k === 'Backspace') {
    e.preventDefault();
    deleteB();
  } else if (!mod && k.startsWith('Arrow')) {
    e.preventDefault();
    const st = e.shiftKey ? 25 : e.altKey ? 1 : 5;
    nudgeB(k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, k === 'ArrowUp' ? st : k === 'ArrowDown' ? -st : 0);
  } else if (!mod && !e.altKey && (k === 'q' || k === 'Q')) {
    e.preventDefault();
    rotateB(15);
  } else if (!mod && !e.altKey && (k === 'e' || k === 'E')) {
    e.preventDefault();
    rotateB(-15);
  } else if (k === 'Escape') {
    if (B.proposal) {
      B.proposal = null;
      renderBuild();
    } else if (B.sel >= 0) {
      B.sel = -1;
      renderBuild();
    }
  }
});
const redrawAll = () => {
  draw();
  renderVariants();
};
try {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawAll);
} catch (e) {}
new MutationObserver(redrawAll).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme']
});
if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);

$('#saveBtn').addEventListener('click', saveCurrent);
$('#saveName').addEventListener('keydown', e => {
  if (e.key === 'Enter') saveCurrent();
});
$('#guideBtn').addEventListener('click', () => {
  const l = current();
  downloadGuide(l, l && (l.savedName || $('#saveName').value.trim()), 'pdf');
});
$('#guideHtmlBtn').addEventListener('click', () => {
  const l = current();
  downloadGuide(l, l && (l.savedName || $('#saveName').value.trim()), 'html');
});
$('#exportBtn').addEventListener('click', exportAll);
$('#importFile').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  if (f) importFile(f);
  e.target.value = '';
});
let rzs;
window.addEventListener('resize', () => {
  clearTimeout(rzs);
  rzs = setTimeout(() => {
    if (store.ready) renderSaved();
  }, 150);
});

initInputs();
renderParts();
renderSaved();
showCurrent();
initStore();
generate();
