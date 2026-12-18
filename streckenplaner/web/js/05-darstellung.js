"use strict";
/*
 * 05-darstellung.js
 *
 * Anzeige: Stückliste, Zusatzschienen-Katalog, Zeichnen des Plans auf dem Canvas
 * (Schienen, Randstreifen, Weichen, Zukauf-Teile rot) sowie Kennzahlen und Bauabfolge.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- rendering: parts list ---------- */
function iconSVG(t) {
  const a = 'fill="var(--track)"',
    sl = 'stroke="var(--rail)" stroke-width="1.2" fill="none"';
  if (t.kind === 'C') {
    const cx = 4,
      cy = 29,
      ri = t.r < 30 ? 9 : t.r < 50 ? 13 : t.r < 70 ? 16 : 19,
      ro = ri + 10,
      a0 = -90 * D2R,
      a1 = (-90 + Math.min(t.ang * 1.4, 84)) * D2R;
    const P = (r, a) => (cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1);
    const rm1 = ri + 3.5,
      rm2 = ri + 6.5,
      rb = ro - 1.2;
    const bank = t.bank ? `<path stroke="var(--curb)" stroke-width="2.4" fill="none" d="M${P(rb,a0)} A${rb},${rb} 0 0 1 ${P(rb,a1)}"/>` : '';
    return `<svg viewBox="0 0 40 30" aria-hidden="true"><path ${a} d="M${P(ro,a0)} A${ro},${ro} 0 0 1 ${P(ro,a1)} L${P(ri,a1)} A${ri},${ri} 0 0 0 ${P(ri,a0)} Z"/><path ${sl} d="M${P(rm1,a0)} A${rm1},${rm1} 0 0 1 ${P(rm1,a1)} M${P(rm2,a0)} A${rm2},${rm2} 0 0 1 ${P(rm2,a1)}"/>${bank}</svg>`;
  }
  if (t.cross) {
    const x0 = 9,
      len = 22;
    return `<svg viewBox="0 0 40 30" aria-hidden="true"><rect x="${x0}" y="9" width="${len}" height="12" rx="1" ${a}/><path ${sl} d="M${x0},12.5 L${x0+len},17.5 M${x0},17.5 L${x0+len},12.5"/></svg>`;
  }
  const len = t.kind === 'W' ? 36 : t.id === 'quarter' ? 9 : t.id === 'third' ? 12 : 22,
    x0 = (40 - len) / 2;
  let extra = '';
  if (t.id === 'cu') extra = `<rect x="${x0+len/2-2}" y="9" width="4" height="12" fill="var(--curb2)"/><rect x="${x0+len/2-2}" y="9" width="2" height="3" fill="var(--slot)"/><rect x="${x0+len/2}" y="12" width="2" height="3" fill="var(--slot)"/><rect x="${x0+len/2-2}" y="15" width="2" height="3" fill="var(--slot)"/><rect x="${x0+len/2}" y="18" width="2" height="3" fill="var(--slot)"/>`;
  if (t.id === 'cl') extra = `<rect x="${x0+len/2-1}" y="9" width="2" height="12" fill="var(--accent)"/>`; // Slotcar Manager
  if (t.id === 'dw') extra = `<path stroke="var(--accent)" stroke-width="1.4" d="M${x0+8},12.5 L${x0+26},17.5 M${x0+8},17.5 L${x0+26},12.5"/>`;
  if (t.id === 'wl') extra = `<path stroke="var(--accent)" stroke-width="1.4" d="M${x0+8},17.5 L${x0+26},12.5"/>`;
  if (t.id === 'wr') extra = `<path stroke="var(--accent)" stroke-width="1.4" d="M${x0+8},12.5 L${x0+26},17.5"/>`;
  return `<svg viewBox="0 0 40 30" aria-hidden="true"><rect x="${x0}" y="9" width="${len}" height="12" rx="1" ${a}/><path ${sl} d="M${x0},12.5 h${len} M${x0},17.5 h${len}"/>${extra}</svg>`;
}

function specText(t) {
  if (t.kind === 'C') return 'r ' + fmt(t.r) + ' cm · ' + t.ang + '°' + (t.bank ? ' · überhöht' : ' · innen ' + fmt(t.r - HW));
  if (t.kind === 'W') return fmt(t.len) + ' cm (2 × D)';
  if (t.cross) return fmt(t.len) + ' cm · Spuren kreuzen';
  return fmt(t.len, t.len % 1 ? 3 : 1).replace(/0+$/, '').replace(/,$/, ',0') + ' cm';
}

function renderParts() {
  const host = $('#groups');
  host.innerHTML = '';
  const shown = t => !t.ext || state.showOwnExt || state.inv[t.id] > 0;
  for (const [g, label] of GROUPS) {
    const div = document.createElement('div');
    div.className = 'grp';
    div.innerHTML = `<h3>${label}</h3>`;
    for (const t of TYPES.filter(x => x.grp === g && shown(x))) {
      const row = document.createElement('div');
      row.className = 'part';
      row.innerHTML = `${iconSVG(t)}<div class="pname">${t.name}<span class="code">${t.code}</span>${t.ext?'<span class="ext" title="Nicht im Set enthalten">Extra</span>':''}<small>${t.sub?t.sub:specText(t)}</small></div>
        <div class="stepper"><button type="button" data-id="${t.id}" data-d="-1" aria-label="${t.name} verringern">−</button><output id="cnt-${t.id}">${state.inv[t.id]}</output><button type="button" data-id="${t.id}" data-d="1" aria-label="${t.name} erhöhen">+</button></div>
        <div class="used" id="used-${t.id}"></div>`;
      div.appendChild(row);
    }
    host.appendChild(div);
  }
  const hidden = TYPES.filter(t => !shown(t)).length;
  $('#ownExt').textContent = state.showOwnExt ? 'Nicht vorhandene Extra-Teile ausblenden' : '+ Teile eintragen, die du schon zusätzlich hast (' + hidden + ' weitere Sorten)';
  updateInvMeta();
  renderCatalog();
}
/* catalogue of all Carrera pieces for this track: the generator may buy the allowed ones */
function renderCatalog() {
  const ex = state.ex,
    host = $('#exList');
  $('#exOn').checked = ex.on;
  host.classList.toggle('off', !ex.on);
  const plan = TYPES.filter(t => t.exMax);
  const row = t => `<tr class="${ex.allow[t.id]?'':'dis'}"><td><label class="exck"><input type="checkbox" data-ex="${t.id}" ${ex.allow[t.id]?'checked':''} ${ex.on?'':'disabled'} aria-label="${esc(t.name)} erlauben"></label></td>
    <td class="ic">${iconSVG(t)}</td><td><b>${esc(t.name)}</b> <span class="code">${t.code}</span><small>Art.-Nr. ${t.art} · ${esc(t.sub?t.sub:specText(t))}${t.pack?' · Packung '+t.pack+' St.':''}</small></td>
    <td class="exn"><div class="stepper sm"><button type="button" data-exid="${t.id}" data-d="-1" ${ex.on&&ex.allow[t.id]?'':'disabled'} aria-label="Weniger ${esc(t.name)} zukaufen">−</button><output>${ex.max[t.id]}</output><button type="button" data-exid="${t.id}" data-d="1" ${ex.on&&ex.allow[t.id]?'':'disabled'} aria-label="Mehr ${esc(t.name)} zukaufen">+</button></div></td></tr>`;
  host.innerHTML = `<details class="catwrap" ${ex.on?'open':''}><summary>Katalog: alle Carrera-Schienen für diese Bahn (${plan.length} planbar, ${CAT_INFO.length} weitere)</summary><table class="cat"><thead><tr><th></th><th></th><th>Planbar (Haken weg = nie verwenden)</th><th class="exn">höchstens dazu</th></tr></thead>
    <tbody>${GROUPS.map(([g,label])=>`<tr class="gh"><td colspan="4">${label}</td></tr>`+plan.filter(t=>t.grp===g).map(row).join('')).join('')}</tbody></table>
    <details class="noplan"><summary>Weitere Teile für diese Bahn, die das Tool nicht einplant (${CAT_INFO.length})</summary>
    <ul>${CAT_INFO.map(c=>`<li><b>${esc(c.name)}</b> <span class="code">${esc(c.art)}</span><small>${esc(c.why)}</small></li>`).join('')}</ul></details>
    <p class="exnote">Sortiment und Packungsgrößen laut Carrera-Fachhändlern (Stand Dezember 2026). Alle Teile passen auf Evolution, Digital 124 und Digital 132. Steilkurven haben denselben Grundriss wie die normalen Kurven, im Testrennen haften sie besser.</p></details>`;
  updateExMeta();
}

function updateExMeta() {
  const ex = state.ex,
    n = TYPES.filter(t => t.exMax && ex.allow[t.id]).reduce((s, t) => s + (ex.max[t.id] | 0), 0);
  $('#exMeta').textContent = ex.on ? 'an · bis zu ' + n + ' Teile dazu' : 'aus';
}

function updateInvMeta() {
  const inv = state.inv;
  const units = inv.std + inv.cu + (inv.cl || 0) + 2 * (inv.dw + inv.wl + inv.wr);
  const deg = TYPES.filter(t => t.kind === 'C').reduce((s, t) => s + t.ang * inv[t.id], 0);
  const total = TYPES.reduce((s, t) => s + inv[t.id], 0);
  $('#invMeta').textContent = total + ' Teile · ' + units + ' D-Einheiten · ' + deg + '° Kurven';
}

function updateUsed(lay) {
  for (const t of TYPES) {
    const el = $('#used-' + t.id);
    if (!el) continue;
    const have = state.inv[t.id],
      u = lay ? lay.used[t.id] || 0 : 0;
    if (!lay || (have === 0 && !u)) {
      el.innerHTML = '';
      continue;
    }
    el.innerHTML = `<span class="bar"><i style="width:${have?Math.min(100,u/have*100):100}%"></i></span><span>verbaut ${Math.min(u,have)} / ${have}${u>have?' <b class="buy">+'+(u-have)+' Zukauf</b>':''}</span>`;
  }
}

/* ---------- rendering: canvas ---------- */
function colors() {
  const cs = getComputedStyle(document.documentElement);
  const g = k => cs.getPropertyValue(k).trim();
  return {
    room: g('--room'),
    grid: g('--grid'),
    gridS: g('--grid-strong'),
    track: g('--track'),
    trackUp: g('--track-up'),
    rail: g('--rail'),
    slot: g('--slot'),
    edge: g('--edge'),
    buffer: g('--buffer'),
    curb: g('--curb'),
    curb2: g('--curb2'),
    joint: g('--joint'),
    lbg: g('--label-bg'),
    lfg: g('--label-fg'),
    accent: g('--accent'),
    accentInk: g('--accent-ink'),
    muted: g('--muted'),
    ink: g('--ink'),
    line: g('--line'),
    pillar: g('--pillar'),
    ghost: g('--line'),
    ok: g('--ok'),
    warn: g('--warn')
  };
}

function bandPath(g, p, half) {
  const ty = T[p.id];
  if (ty.kind !== 'C') {
    const a = pointOn(p, 0, half),
      b = pointOn(p, 1, half),
      c = pointOn(p, 1, -half),
      d = pointOn(p, 0, -half);
    g.moveTo(a.x, a.y);
    g.lineTo(d.x, d.y);
    g.lineTo(c.x, c.y);
    g.lineTo(b.x, b.y);
    g.closePath();
    return;
  }
  const sg = p.sign,
    r = ty.r,
    ccx = p.x - sg * r * sind(p.h),
    ccy = p.y + sg * r * cosd(p.h);
  const f0 = sg > 0 ? p.h - 90 : p.h + 90,
    f1 = f0 + sg * ty.ang,
    lo = Math.min(f0, f1) * D2R,
    hi = Math.max(f0, f1) * D2R;
  const ro = r + half,
    rn = Math.max(0.01, r - half);
  g.moveTo(ccx + ro * Math.cos(lo), ccy + ro * Math.sin(lo));
  g.arc(ccx, ccy, ro, lo, hi, false);
  g.arc(ccx, ccy, rn, hi, lo, true);
  g.closePath();
}

function linePath(g, p, off, t0, t1) {
  t0 = t0 || 0;
  t1 = t1 === undefined ? 1 : t1;
  const ty = T[p.id];
  const a = pointOn(p, t0, off);
  g.moveTo(a.x, a.y);
  if (ty.kind !== 'C') {
    const b = pointOn(p, t1, off);
    g.lineTo(b.x, b.y);
    return;
  }
  const sg = p.sign,
    r = ty.r,
    ccx = p.x - sg * r * sind(p.h),
    ccy = p.y + sg * r * cosd(p.h);
  const f0 = sg > 0 ? p.h - 90 : p.h + 90;
  g.arc(ccx, ccy, r - sg * off, (f0 + sg * ty.ang * t0) * D2R, (f0 + sg * ty.ang * t1) * D2R, sg < 0);
}

function drawGroup(g, list, col, lay, elevated, px) {
  if (!list.length) return;
  if (!elevated) {
    g.beginPath();
    list.forEach(p => bandPath(g, p, HW + lay.buf));
    g.fillStyle = col.buffer;
    g.fill();
  } else {
    // pillars along the ramp
    g.fillStyle = col.pillar;
    for (const p of list) {
      const n = Math.max(1, Math.round(p.len / 34.5));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        if (elevationAt(p.s0 + p.len * t, lay) < 0.2) continue;
        for (const sd of [1, -1]) {
          const q = pointOn(p, t, sd * (HW + 2.2));
          g.fillRect(q.x - 1.4, q.y - 1.4, 2.8, 2.8);
        }
      }
    }
  }
  g.save();
  if (elevated) {
    g.shadowColor = 'rgba(0,0,0,0.5)';
    g.shadowBlur = 10;
    g.shadowOffsetX = 3;
    g.shadowOffsetY = 4;
  }
  g.beginPath();
  list.forEach(p => bandPath(g, p, HW));
  g.fillStyle = elevated ? col.trackUp : col.track;
  g.fill();
  g.restore();
  // curbs on curve outsides
  const curves = list.filter(p => T[p.id].kind === 'C');
  if (curves.length) {
    g.beginPath();
    curves.forEach(p => linePath(g, p, -p.sign * (HW + 0.9)));
    g.lineWidth = 1.8;
    g.strokeStyle = col.curb2;
    g.setLineDash([]);
    g.stroke();
    g.strokeStyle = col.curb;
    g.setLineDash([3.4, 3.4]);
    g.stroke();
    g.setLineDash([]);
  }
  // banked curves: raised outer part
  const banked = list.filter(p => T[p.id].bank);
  if (banked.length) {
    g.beginPath();
    banked.forEach(p => linePath(g, p, -p.sign * (HW - 2.6)));
    g.lineWidth = 4.2;
    g.strokeStyle = col.rail;
    g.globalAlpha = 0.38;
    g.stroke();
    g.globalAlpha = 1;
  }
  // edge lines
  g.beginPath();
  list.forEach(p => {
    linePath(g, p, HW - 1);
    linePath(g, p, -(HW - 1));
  });
  g.lineWidth = Math.max(0.45, 0.8 / px);
  g.strokeStyle = col.edge;
  g.stroke();
  // rails + slots (a crossing swaps the two lanes)
  g.beginPath();
  list.forEach(p => {
    if (T[p.id].cross) {
      const a = pointOn(p, 0, LANE),
        b = pointOn(p, 1, -LANE),
        c = pointOn(p, 0, -LANE),
        d = pointOn(p, 1, LANE);
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.moveTo(c.x, c.y);
      g.lineTo(d.x, d.y);
    } else {
      linePath(g, p, LANE);
      linePath(g, p, -LANE);
    }
  });
  g.lineWidth = 2.2;
  g.strokeStyle = col.rail;
  g.stroke();
  g.lineWidth = Math.max(0.7, 1 / px);
  g.strokeStyle = col.slot;
  g.stroke();
  for (const p of list.filter(p => T[p.id].cross)) {
    g.beginPath();
    bandPath(g, p, HW - 0.4);
    g.lineWidth = Math.max(0.9, 1.6 / px);
    g.strokeStyle = col.accent;
    g.stroke();
  }
  // lane-change sections
  for (const p of list.filter(p => T[p.id].kind === 'W')) {
    const diag = [];
    if (p.id === 'wr' || p.id === 'dw') diag.push([LANE, -LANE]);
    if (p.id === 'wl' || p.id === 'dw') diag.push([-LANE, LANE]);
    g.beginPath();
    for (const [o0, o1] of diag) {
      const a = pointOn(p, 0.18, o0),
        b = pointOn(p, 0.62, o1);
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
    }
    g.lineWidth = 2.2;
    g.strokeStyle = col.rail;
    g.stroke();
    g.lineWidth = Math.max(0.7, 1 / px);
    g.strokeStyle = col.slot;
    g.stroke();
    g.beginPath();
    bandPath(g, p, HW - 0.4);
    g.lineWidth = Math.max(0.9, 1.6 / px);
    g.strokeStyle = col.accent;
    g.stroke();
  }
  // joints
  g.beginPath();
  list.forEach(p => {
    const a = pointOn(p, 0, HW),
      b = pointOn(p, 0, -HW);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
  });
  g.lineWidth = Math.max(0.35, 0.9 / px);
  g.strokeStyle = col.joint;
  g.stroke();
  // start/finish checker on the Control Unit track
  for (const p of list.filter(p => p.id === 'cu')) {
    const cols = 8,
      sq = 2 * HW / cols;
    for (let row = 0; row < 2; row++)
      for (let c = 0; c < cols; c++) {
        const t = 0.5 + (row - 1) * sq / p.len,
          off = -HW + c * sq;
        const a = pointOn(p, t, off),
          dX = cosd(p.h),
          dY = sind(p.h),
          nX = -sind(p.h),
          nY = cosd(p.h);
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.lineTo(a.x + dX * sq, a.y + dY * sq);
        g.lineTo(a.x + dX * sq + nX * sq, a.y + dY * sq + nY * sq);
        g.lineTo(a.x + nX * sq, a.y + nY * sq);
        g.closePath();
        g.fillStyle = ((row + c) % 2) ? col.slot : col.curb2;
        g.fill();
      }
  }
  // Slotcar Manager: the sensor line of a Check Lane
  for (const p of list.filter(p => p.id === 'cl')) {
    const a = pointOn(p, 0.5, HW),
      b = pointOn(p, 0.5, -HW);
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.lineWidth = 2.2;
    g.strokeStyle = col.accent;
    g.stroke();
  }
}

function drawGhost(g, list, mark, col, px) {
  g.beginPath();
  list.forEach(p => bandPath(g, p, HW));
  g.globalAlpha = 0.9;
  g.fillStyle = col.ghost;
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  list.forEach(p => {
    linePath(g, p, LANE);
    linePath(g, p, -LANE);
  });
  g.lineWidth = Math.max(0.6, 1 / px);
  g.strokeStyle = col.muted;
  g.globalAlpha = 0.55;
  g.stroke();
  g.globalAlpha = 1;
  g.beginPath();
  list.forEach(p => {
    const a = pointOn(p, 0, HW),
      b = pointOn(p, 0, -HW);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
  });
  g.lineWidth = Math.max(0.5, 1 / px);
  g.strokeStyle = col.muted;
  g.stroke();
  const ms = mark ? new Set(mark) : null;
  g.beginPath();
  list.forEach((p, i) => {
    if (!ms || ms.has(i)) bandPath(g, p, HW + 0.8);
  });
  g.setLineDash([4 / px, 3 / px]);
  g.lineWidth = 1.6 / px;
  g.strokeStyle = col.accent;
  g.stroke();
  g.setLineDash([]);
}

function pill(g, x, y, text, bg, fg, font) {
  g.font = font;
  const w = g.measureText(text).width + 8,
    h = 15;
  g.fillStyle = bg;
  g.beginPath();
  if (g.roundRect) g.roundRect(x - w / 2, y - h / 2, w, h, 4);
  else g.rect(x - w / 2, y - h / 2, w, h);
  g.fill();
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5);
}

function draw() {
  if (B.on) {
    drawBuild();
    return;
  }
  const lay = state.hi >= 0 ? state.hist[state.hi] : null,
    cv = $('#cv');
  const sel = lay && edit.lay === lay ? edit.sel : -1;
  planGeom = renderPlan(cv, lay, {
    cssW: cv.parentElement.clientWidth,
    maxH: Math.max(300, window.innerHeight * 0.78),
    col: colors(),
    labels: state.labels,
    dpr: window.devicePixelRatio || 1,
    W: state.W,
    D: state.D,
    cut: roomCut(),
    box: true,
    buy: lay ? buyMarks(lay.pieces) : null,
    sel,
    partners: sel >= 0 && edit.partners ? [...edit.partners.keys()] : null
  });
}
/* o: {cssW,maxH,col,labels,dpr,W,D,box,pad,step:{from,to},markers:[{idx,n}],compact} */
function renderPlan(cv, lay, o) {
  const col = o.col;
  const W = lay ? lay.W : o.W,
    D = lay ? lay.D : o.D;
  const cssW = o.cssW,
    pad = o.pad === undefined ? 30 : o.pad;
  let scale = (cssW - 2 * pad) / W;
  const maxH = o.maxH || 1e9;
  if (D * scale + 2 * pad > maxH) scale = (maxH - 2 * pad) / D;
  const cssH = Math.round(D * scale + 2 * pad),
    ox = (cssW - W * scale) / 2,
    dpr = o.dpr || 1;
  cv.width = Math.round(cssW * dpr);
  cv.height = Math.round(cssH * dpr);
  cv.style.height = cssH + 'px';
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, cssW, cssH);
  const S = (x, y) => [ox + x * scale, pad + (D - y) * scale];
  // room + grid
  g.fillStyle = col.room;
  g.fillRect(ox, pad, W * scale, D * scale);
  const gridStep = scale * 10 >= 5 ? 10 : 50;
  for (let x = 0; x <= W + 0.01; x += gridStep) {
    const major = Math.round(x) % 50 === 0;
    g.strokeStyle = major ? col.gridS : col.grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(ox + x * scale) + 0.5, pad);
    g.lineTo(Math.round(ox + x * scale) + 0.5, pad + D * scale);
    g.stroke();
  }
  for (let y = 0; y <= D + 0.01; y += gridStep) {
    const major = Math.round(y) % 50 === 0;
    g.strokeStyle = major ? col.gridS : col.grid;
    g.beginPath();
    g.moveTo(ox, Math.round(pad + (D - y) * scale) + 0.5);
    g.lineTo(ox + W * scale, Math.round(pad + (D - y) * scale) + 0.5);
    g.stroke();
  }
  const cut = lay ? lay.cut : o.cut,
    C = cutGeo(W, D, cut);
  if (C) { // L-shaped room: the cut-out corner is wall, hatched
    const [a, b] = S(C.x0, C.y1), w = (C.x1 - C.x0) * scale, h = (C.y1 - C.y0) * scale;
    g.clearRect(a, b, w, h);
    g.save();
    g.beginPath();
    g.rect(a, b, w, h);
    g.clip();
    g.strokeStyle = col.line;
    g.lineWidth = 1;
    for (let k = -h; k < w; k += 7) {
      g.beginPath();
      g.moveTo(a + k, b + h);
      g.lineTo(a + k + h, b);
      g.stroke();
    }
    g.restore();
    g.beginPath();
    roomPoly(W, D, C).forEach(([x, y], i) => {
      const [X, Y] = S(x, y);
      i ? g.lineTo(X, Y) : g.moveTo(X, Y);
    });
    g.closePath();
    g.strokeStyle = col.muted;
    g.lineWidth = 1.2;
    g.stroke();
    if (!o.compact && w > 70 && h > 26) {
      g.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
      g.fillStyle = col.muted;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('kein Platz', a + w / 2, b + h / 2 - 7);
      g.fillText(fmt(cut.w, 0) + ' × ' + fmt(cut.d, 0) + ' cm', a + w / 2, b + h / 2 + 7);
    }
  } else {
    g.strokeStyle = col.muted;
    g.lineWidth = 1.2;
    g.strokeRect(ox + 0.5, pad + 0.5, W * scale - 1, D * scale - 1);
  }
  if (!o.compact) {
    g.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
    g.fillStyle = col.muted;
    g.textBaseline = 'bottom';
    g.textAlign = 'center';
    const mStep = W * scale / (W / 100) < 38 ? 200 : 100;
    for (let x = 0; x <= W + 0.01; x += mStep) {
      g.fillText(x === 0 ? '0' : (x / 100) + ' m', ox + x * scale, pad - 6);
    }
    g.save();
    g.translate(ox - 8, pad + D * scale / 2);
    g.rotate(-Math.PI / 2);
    g.textBaseline = 'bottom';
    g.fillText('Tiefe ' + fmt(D, 0) + ' cm', 0, 0);
    g.restore();
    g.textBaseline = 'top';
    g.fillText('Breite ' + fmt(W, 0) + ' cm', ox + W * scale / 2, pad + D * scale + 8);
  }
  if (!lay) return;
  // track in world coordinates (cm, y up)
  g.setTransform(dpr * scale, 0, 0, -dpr * scale, dpr * ox, dpr * (pad + D * scale));
  const upto = o.step ? o.step.to : lay.pieces.length;
  const built = lay.pieces.slice(0, upto),
    rest = lay.pieces.slice(upto);
  if (rest.length) {
    g.beginPath();
    rest.forEach(p => bandPath(g, p, HW));
    g.fillStyle = col.ghost;
    g.fill();
  }
  if (o.fade != null) g.globalAlpha = o.fade;
  drawGroup(g, built.filter(p => !(p.elev > 0)), col, lay, false, scale);
  drawGroup(g, built.filter(p => p.elev > 0), col, lay, true, scale);
  g.globalAlpha = 1;
  if (o.bad && o.bad.length) {
    g.beginPath();
    o.bad.forEach(j => {
      if (lay.pieces[j]) bandPath(g, lay.pieces[j], HW + 1);
    });
    g.globalAlpha = 0.38;
    g.fillStyle = col.warn;
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = 2 / scale;
    g.strokeStyle = col.warn;
    g.stroke();
  }
  if (o.ghost && o.ghost.length) drawGhost(g, o.ghost, o.ghostMark, col, scale);
  if (o.removed && o.removed.length) {
    g.beginPath();
    o.removed.forEach(j => {
      if (lay.pieces[j]) bandPath(g, lay.pieces[j], HW + 0.5);
    });
    g.setLineDash([3 / scale, 2.5 / scale]);
    g.lineWidth = 2 / scale;
    g.strokeStyle = col.warn;
    g.stroke();
    g.setLineDash([]);
  }
  if (o.preview) drawGhost(g, [o.preview], null, col, scale);
  if (o.step) {
    g.beginPath();
    lay.pieces.slice(o.step.from, o.step.to).forEach(p => bandPath(g, p, HW + 1.2));
    g.globalAlpha = 0.42;
    g.fillStyle = col.accent;
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = 2.4 / scale;
    g.strokeStyle = col.accent;
    g.stroke();
  }
  if (o.buy && o.buy.size) { // pieces that still have to be bought: red
    g.beginPath();
    o.buy.forEach(j => {
      if (lay.pieces[j] && j < upto) bandPath(g, lay.pieces[j], HW + 0.8);
    });
    g.globalAlpha = 0.36;
    g.fillStyle = col.warn;
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = Math.max(1.4, 2.4 / scale);
    g.strokeStyle = col.warn;
    g.stroke();
  }
  if (o.partners && o.partners.length) {
    g.beginPath();
    o.partners.forEach(j => bandPath(g, lay.pieces[j], HW + 0.6));
    g.globalAlpha = 0.3;
    g.fillStyle = col.ok;
    g.fill();
    g.globalAlpha = 1;
    g.setLineDash([4 / scale, 3 / scale]);
    g.lineWidth = 1.8 / scale;
    g.strokeStyle = col.ok;
    g.stroke();
    g.setLineDash([]);
  }
  if (o.sel != null && o.sel >= 0 && lay.pieces[o.sel]) {
    g.beginPath();
    bandPath(g, lay.pieces[o.sel], HW + 1.6);
    g.globalAlpha = 0.45;
    g.fillStyle = col.accent;
    g.fill();
    g.globalAlpha = 1;
    g.lineWidth = 3 / scale;
    g.strokeStyle = col.accent;
    g.stroke();
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  // outline box of the layout
  if (o.box) {
    const ob = lay.outer,
      [bx, by] = S(ob.x, ob.y + ob.d);
    g.save();
    if (C) {
      g.beginPath();
      roomPoly(W, D, C).forEach(([x, y], i) => {
        const [X, Y] = S(x, y);
        i ? g.lineTo(X, Y) : g.moveTo(X, Y);
      });
      g.closePath();
      g.clip();
    } // not through the cut-out
    g.setLineDash([5, 4]);
    g.strokeStyle = col.accent;
    g.lineWidth = 1.3;
    g.strokeRect(bx, by, ob.w * scale, ob.d * scale);
    g.setLineDash([]);
    g.restore();
    pill(g, bx + ob.w * scale - 46, by - 1, fmt(ob.w, 0) + ' × ' + fmt(ob.d, 0) + ' cm', col.accent, col.accentInk, '600 10.5px "IBM Plex Mono", ui-monospace, monospace');
  }
  // driving direction arrows
  g.strokeStyle = 'rgba(255,255,255,.85)';
  g.lineWidth = 1.6;
  g.lineCap = 'round';
  const step = Math.max(110, lay.total / 9);
  for (let s = step * 0.6; s < lay.total; s += step) {
    const q = lay.samples.reduce((a, b) => Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a);
    const p = lay.pieces[q.pi];
    if (p.id === 'cu' || (o.step && q.pi >= o.step.to)) continue;
    const [x, y] = S(q.x, q.y), a = -q.h * D2R, L = Math.max(3, 2.2 * scale);
    g.beginPath();
    g.moveTo(x - L * Math.cos(a) - L * 0.9 * Math.cos(a - Math.PI / 2) * 0.6, y - L * Math.sin(a) - L * 0.9 * Math.sin(a - Math.PI / 2) * 0.6);
    g.lineTo(x, y);
    g.lineTo(x - L * Math.cos(a) + L * 0.9 * Math.cos(a - Math.PI / 2) * 0.6, y - L * Math.sin(a) + L * 0.9 * Math.sin(a - Math.PI / 2) * 0.6);
    g.stroke();
  }
  g.lineCap = 'butt';
  // piece labels
  const font = '500 9.5px "IBM Plex Mono", ui-monospace, monospace';
  if (o.labels) {
    lay.pieces.forEach((p, i) => {
      if (p.id === 'cu' || p.len * scale < 16) return;
      const q = pointOn(p, 0.5, 0),
        [x, y] = S(q.x, q.y),
        ty = T[p.id];
      const sw = ty.kind === 'W',
        bu = o.buy && o.buy.has(i);
      pill(g, x, y, ty.code, bu ? col.warn : sw ? col.accent : col.lbg, bu ? '#ffffff' : sw ? col.accentInk : col.lfg, font);
    });
  }
  if (o.labels && o.ghost) {
    for (const p of o.ghost) {
      if (p.id === 'cu' || p.len * scale < 16) continue;
      const q = pointOn(p, 0.5, 0),
        [x, y] = S(q.x, q.y);
      pill(g, x, y, T[p.id].code, col.room, col.muted, font);
    }
  }
  if (o.end) {
    const [x, y] = S(o.end.x, o.end.y), a = -o.end.h * D2R, L = Math.max(8, HW * scale * 0.85);
    g.beginPath();
    g.moveTo(x + Math.cos(a) * L, y + Math.sin(a) * L);
    g.lineTo(x + Math.cos(a + 2.5) * L * 0.75, y + Math.sin(a + 2.5) * L * 0.75);
    g.lineTo(x + Math.cos(a - 2.5) * L * 0.75, y + Math.sin(a - 2.5) * L * 0.75);
    g.closePath();
    g.fillStyle = col.accent;
    g.fill();
    g.lineWidth = 1.2;
    g.strokeStyle = col.ink;
    g.stroke();
  }
  if (o.markers) {
    const r = cssW > 1000 ? 15 : 10;
    g.font = '700 ' + (r + 3) + 'px "IBM Plex Mono", ui-monospace, monospace';
    for (const m of o.markers) {
      const run = m.run,
        mid = lay.pieces[Math.floor((run.from + run.to - 1) / 2)];
      const t = run.to - run.from === 1 || ((run.to - run.from) % 2) ? 0.5 : 1;
      const q = pointOn(mid, t, 0),
        [x, y] = S(q.x, q.y);
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = col.ink;
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = col.room;
      g.stroke();
      g.fillStyle = col.room;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(m.n), x, y + 0.5);
    }
  }
  if (!o.compact) {
    const cu = lay.pieces.find(p => p.id === 'cu');
    if (cu) {
      const q = pointOn(cu, 0.5, HW + lay.buf + 9),
        [x, y] = S(q.x, q.y);
      pill(g, x, y, 'Start/Ziel · CU', col.ink, col.room, '600 10px "IBM Plex Mono", ui-monospace, monospace');
    }
    const brs = bridgesOf(lay);
    brs.forEach((b, i) => {
      const [x, y] = S(b.x, b.y);
      pill(g, x, y - 16, brs.length > 1 ? 'Brücke ' + (i + 1) : 'Brücke', col.pillar, col.room, '600 10px "IBM Plex Mono", ui-monospace, monospace');
    });
  }
  return {
    scale,
    cssH,
    ox,
    pad,
    D
  };
}
const EXPORT_COLORS = {
  room: '#ffffff',
  grid: 'rgba(40,70,100,.07)',
  gridS: 'rgba(40,70,100,.18)',
  track: '#363a40',
  trackUp: '#4a4f57',
  rail: '#b9c0c8',
  slot: '#121417',
  edge: 'rgba(255,255,255,.55)',
  buffer: '#e9edf1',
  curb: '#d3242c',
  curb2: '#ffffff',
  joint: 'rgba(255,255,255,.25)',
  lbg: 'rgba(255,255,255,.94)',
  lfg: '#18212b',
  accent: '#f0b400',
  accentInk: '#1d1600',
  muted: '#5a6673',
  ink: '#18212b',
  line: '#d3d9df',
  pillar: '#8a6a00',
  ghost: '#dfe4e9',
  warn: '#c62828',
  ok: '#1f7a4d'
};

/* ---------- rendering: stats + sequence ---------- */
function computeRuns(lay) {
  const runs = [];
  lay.pieces.forEach((p, i) => {
    const key = p.id + (p.sign || ''),
      last = runs[runs.length - 1],
      isUp = p.elev > 0;
    if (last && last.key === key && last.up === isUp) {
      last.n++;
      last.to = i + 1;
    } else runs.push({
      key,
      id: p.id,
      sign: p.sign,
      n: 1,
      up: isUp,
      from: i,
      to: i + 1
    });
  });
  return runs;
}
