"use strict";
/*
 * 03-geometrie.js
 *
 * Geometrie: Schienen aneinanderlegen, Punkte auf Kurven, Überschneidungen und Brücken prüfen,
 * Strecke im Raum ausrichten (auch im L-Raum) und fertiges Layout-Objekt bauen.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- geometry ---------- */
function pointOn(p, t, off) {
  off = off || 0;
  const ty = T[p.id];
  if (ty.kind !== 'C') {
    const d = p.len * t,
      c = cosd(p.h),
      s = sind(p.h);
    return {
      x: p.x + c * d - s * off,
      y: p.y + s * d + c * off,
      h: p.h
    };
  }
  const sg = p.sign,
    r = ty.r,
    ccx = p.x - sg * r * sind(p.h),
    ccy = p.y + sg * r * cosd(p.h),
    a = p.h + sg * ty.ang * t;
  const qx = ccx + sg * r * sind(a),
    qy = ccy - sg * r * cosd(a);
  return {
    x: qx - sind(a) * off,
    y: qy + cosd(a) * off,
    h: a
  };
}

function computeGeometry(pieces) {
  let x = 0,
    y = 0,
    h = 0,
    s = 0;
  const samples = [];
  pieces.forEach((p, pi) => {
    const ty = T[p.id];
    p.x = x;
    p.y = y;
    p.h = h;
    p.s0 = s;
    p.len = ty.len;
    const steps = Math.max(2, Math.ceil(p.len / 3));
    for (let i = 0; i < steps; i++) {
      const q = pointOn(p, i / steps);
      samples.push({
        x: q.x,
        y: q.y,
        h: q.h,
        s: s + p.len * i / steps,
        pi
      });
    }
    const e = pointOn(p, 1);
    x = e.x;
    y = e.y;
    h = e.h;
    s += p.len;
    p.s1 = s;
  });
  return {
    samples,
    total: s,
    ex: x,
    ey: y,
    eh: ((h % 360) + 540) % 360 - 180
  };
}
const cyc = (a, b, tot) => {
  const d = Math.abs(a - b);
  return Math.min(d, tot - d);
};

/* Slotcar Manager: up to this many crossings, each as a bridge */
const MAX_BRIDGES = 3,
  BRIDGE_GAP = 70; // cm between two crossings

function checkTrack(samples, total, cx, cuS) {
  const N = samples.length,
    cl = 2 * HW + cx.buf,
    cl2 = cl * cl,
    minArc = Math.max(45, cl * 1.8);
  const conf = [];
  for (let i = 0; i < N; i++) {
    const A = samples[i];
    for (let j = i + 1; j < N; j++) {
      const B = samples[j];
      const ds = B.s - A.s;
      if (ds < minArc || total - ds < minArc) continue;
      const ddx = A.x - B.x,
        ddy = A.y - B.y,
        d2 = ddx * ddx + ddy * ddy;
      if (d2 < cl2) conf.push([i, j, d2]);
    }
  }
  if (!conf.length) return {
    ok: true,
    bridge: null,
    bridges: []
  };
  if (cx.flat) return {
    ok: false
  };
  const clusters = [];
  for (const c of conf) {
    const si = samples[c[0]].s,
      sj = samples[c[1]].s;
    let hit = null;
    for (const k of clusters) {
      if (cyc(si, k.si, total) < 90 && cyc(sj, k.sj, total) < 90) {
        hit = k;
        break;
      }
    }
    if (hit) hit.m.push(c);
    else clusters.push({
      si,
      sj,
      m: [c]
    });
  }
  if (clusters.length > MAX_BRIDGES) return {
    ok: false
  };
  // every crossing on its own must work as a bridge
  const cands = [];
  for (const C of clusters) {
    let bm = C.m[0];
    for (const c of C.m)
      if (c[2] < bm[2]) bm = c;
    const A = samples[bm[0]],
      B = samples[bm[1]];
    let ang = Math.abs(A.h - B.h) % 180;
    ang = Math.min(ang, 180 - ang);
    if (ang < 28) return {
      ok: false
    };
    let spanA = 0,
      spanB = 0;
    for (const c of C.m) {
      spanA = Math.max(spanA, cyc(samples[c[0]].s, A.s, total));
      spanB = Math.max(spanB, cyc(samples[c[1]].s, B.s, total));
    }
    const lim = cl / Math.sin(ang * D2R) + 25;
    if (spanA > lim || spanB > lim) return {
      ok: false
    };
    const P = Math.max(spanA, spanB) + 12;
    if (cyc(A.s, B.s, total) < P + RAMP + 15) return {
      ok: false
    };
    // two crossings on top of each other would mean three tracks stacked: not buildable
    const mx = (A.x + B.x) / 2,
      my = (A.y + B.y) / 2;
    if (cands.some(o => Math.hypot(o.x - mx, o.y - my) < BRIDGE_GAP)) return {
      ok: false
    };
    cands.push({
      A,
      B,
      ang,
      P,
      x: mx,
      y: my
    });
  }
  // which track goes up at each crossing: every lower track and the Control Unit stay flat
  // (raised stretches may run into each other, then it is one long elevated section)
  let best = null,
    bestScore = -1;
  for (let mask = 0; mask < (1 << cands.length); mask++) {
    const br = cands.map((c, i) => (mask >> i) & 1 ? {
      up: c.B,
      low: c.A,
      c
    } : {
      up: c.A,
      low: c.B,
      c
    });
    let ok = true,
      score = 1e9;
    for (const b of br) {
      const reach = b.c.P + RAMP;
      const dcu = cuS == null ? 1e9 : cyc(cuS, b.up.s, total);
      if (dcu < reach + 25) ok = false;
      score = Math.min(score, dcu);
      for (const o of br) {
        if (o === b) continue;
        if (cyc(o.low.s, b.up.s, total) < reach + 15) ok = false;
      }
      if (!ok) break;
    }
    if (ok && score > bestScore) {
      bestScore = score;
      best = br;
    }
  }
  if (!best) return {
    ok: false
  };
  const bridges = best.map(({
    up,
    low,
    c
  }) => ({
    sUp: up.s,
    sLow: low.s,
    x: c.x,
    y: c.y,
    angle: c.ang,
    P: c.P,
    R: RAMP
  }));
  return {
    ok: true,
    bridge: bridges[0],
    bridges
  };
}
/* edge points of the track band incl. buffer */
function edgePts(samples, off) {
  const a = new Float64Array(samples.length * 4);
  let i = 0;
  for (const q of samples) {
    const nx = -sind(q.h) * off,
      ny = cosd(q.h) * off;
    a[i++] = q.x + nx;
    a[i++] = q.y + ny;
    a[i++] = q.x - nx;
    a[i++] = q.y - ny;
  }
  return a;
}
/* L-room placement for a fixed rotation phi: null, or {phi,tx,ty,area} */
function placeL(pts, cx, phi, C) {
  const c = cosd(phi),
    s = sind(phi),
    N = pts.length,
    R = new Float64Array(N);
  let mnX = 1e9,
    mxX = -1e9,
    mnY = 1e9,
    mxY = -1e9;
  for (let i = 0; i < N; i += 2) {
    const X = pts[i] * c - pts[i + 1] * s,
      Y = pts[i] * s + pts[i + 1] * c;
    R[i] = X;
    R[i + 1] = Y;
    if (X < mnX) mnX = X;
    if (X > mxX) mxX = X;
    if (Y < mnY) mnY = Y;
    if (Y > mxY) mxY = Y;
  }
  const w = mxX - mnX,
    d = mxY - mnY;
  if (w > cx.W + 0.05 || d > cx.D + 0.05) return null;
  // pushed into the corner opposite the cut-out is the best possible spot; then slide back towards the middle
  const px = C.sx > 0 ? -mnX : cx.W - mxX,
    py = C.sy > 0 ? -mnY : cx.D - mxY,
    mx = (cx.W - w) / 2 - mnX,
    my = (cx.D - d) / 2 - mnY;
  const ok = (tx, ty) => {
    for (let i = 0; i < N; i += 2)
      if (cutDepth(C, R[i] + tx, R[i + 1] + ty) > 0.01) return false;
    return true;
  };
  if (!ok(px, py)) return null;
  let lam = 1;
  if (!ok(mx, my)) {
    let lo = 0,
      hi = 1;
    for (let k = 0; k < 9; k++) {
      const m = (lo + hi) / 2;
      if (ok(px + (mx - px) * m, py + (my - py) * m)) lo = m;
      else hi = m;
    }
    lam = lo / 2;
  }
  return {
    phi,
    tx: px + (mx - px) * lam,
    ty: py + (my - py) * lam,
    area: w * d,
    w,
    d
  };
}

function fitRoomL(samples, cx) {
  const C = cutGeo(cx.W, cx.D, cx.cut),
    pts = edgePts(samples, HW + cx.buf);
  let best = null;
  for (let a = 0; a < 360; a += 15) {
    const f = placeL(pts, cx, a, C);
    if (!f) continue;
    const rank = a % 90 === 0 ? 0 : a % 30 === 0 ? 1 : 2,
      score = f.area * (1 + 0.05 * rank);
    if (!best || score < best.score) best = Object.assign(f, {
      score
    });
  }
  return best;
}

function fitRoom(samples, cx) {
  if (cx.cut) return fitRoomL(samples, cx);
  const off = HW + cx.buf;
  let best = null;
  for (let r = 0; r < 6; r++) {
    let mnU = 1e9,
      mxU = -1e9,
      mnV = 1e9,
      mxV = -1e9;
    for (const q of samples) {
      const nx = -sind(q.h) * off,
        ny = cosd(q.h) * off;
      for (const sgn of [1, -1]) {
        const X = q.x + sgn * nx,
          Y = q.y + sgn * ny,
          u = X * RC[r] + Y * RS[r],
          v = Y * RC[r] - X * RS[r];
        if (u < mnU) mnU = u;
        if (u > mxU) mxU = u;
        if (v < mnV) mnV = v;
        if (v > mxV) mxV = v;
      }
    }
    const w = mxU - mnU,
      hh = mxV - mnV;
    for (const swap of [false, true]) {
      const ww = swap ? hh : w,
        dd = swap ? w : hh;
      if (ww <= cx.W + 0.05 && dd <= cx.D + 0.05) {
        const rank = ROTS[r] === 0 ? 0 : (ROTS[r] % 30 === 0 ? 1 : 2);
        const score = ww * dd * (1 + 0.05 * rank);
        if (!best || score < best.score) best = {
          score,
          rot: ROTS[r],
          swap,
          w: ww,
          d: dd,
          phi: -(ROTS[r] + (swap ? 90 : 0))
        };
      }
    }
  }
  return best;
}
/* Keeps an existing orientation (heading of the first piece) if the layout still fits that way. */
function fitAt(samples, cx, phi) {
  if (cx.cut) return placeL(edgePts(samples, HW + cx.buf), cx, phi, cutGeo(cx.W, cx.D, cx.cut));
  const off = HW + cx.buf,
    c = cosd(phi),
    s = sind(phi);
  let mnX = 1e9,
    mxX = -1e9,
    mnY = 1e9,
    mxY = -1e9;
  for (const q of samples) {
    const nx = -sind(q.h) * off,
      ny = cosd(q.h) * off;
    for (const sg of [1, -1]) {
      const x = q.x + sg * nx,
        y = q.y + sg * ny,
        X = x * c - y * s,
        Y = x * s + y * c;
      if (X < mnX) mnX = X;
      if (X > mxX) mxX = X;
      if (Y < mnY) mnY = Y;
      if (Y > mxY) mxY = Y;
    }
  }
  return (mxX - mnX <= cx.W + 0.05 && mxY - mnY <= cx.D + 0.05) ? {
    phi
  } : null;
}
/* distance per lap for the car starting on the left / right lane at the start (a crossing swaps the lanes) */
function laneLengths(pieces) {
  let laneL = 0,
    laneR = 0,
    f = 1;
  for (const p of pieces) {
    const ty = T[p.id];
    if (ty.kind === 'C') {
      const a = (ty.r - p.sign * LANE) * ty.ang * D2R,
        b = (ty.r + p.sign * LANE) * ty.ang * D2R;
      laneL += f > 0 ? a : b;
      laneR += f > 0 ? b : a;
    } else {
      laneL += ty.len;
      laneR += ty.len;
    }
    if (ty.cross) f = -f;
  }
  return {
    laneL,
    laneR,
    crossings: pieces.filter(p => T[p.id].cross).length
  };
}

function laneText(lay) {
  const c = lay.pieces.filter(p => T[p.id].cross).length;
  return c ? 'Spuren gekreuzt: ' + fmt(lay.laneL / 100, 2) + ' / ' + fmt(lay.laneR / 100, 2) + ' m' + (c % 2 && Math.abs(lay.laneL - lay.laneR) >= 1 ? ', über 2 Runden gleich' : '') :
    'Spur links ' + fmt(lay.laneL / 100, 2) + ' m · rechts ' + fmt(lay.laneR / 100, 2) + ' m';
}

const bridgesOf = lay => lay.bridges && lay.bridges.length ? lay.bridges : lay.bridge ? [lay.bridge] : [];

function elevationAt(s, lay) {
  let e = 0;
  for (const b of bridgesOf(lay)) {
    const d = cyc(s, b.sUp, lay.total);
    const v = d <= b.P ? 1 : d >= b.P + b.R ? 0 : 1 - (d - b.P) / b.R;
    if (v > e) e = v;
  }
  return e;
}

function buildLayout(rng, seq, cnt, cx) {
  const cv = seq.curves,
    n = cv.length,
    NT = 4;
  // own switches first (pop takes from the end), bought ones only if needed
  const wOwn = [],
    wBuy = [];
  for (const id of ['dw', 'wl', 'wr']) {
    const own = cx.own ? Math.min(cx.own[id], cx.inv[id]) : cx.inv[id];
    for (let i = 0; i < cx.inv[id]; i++)(i < own ? wOwn : wBuy).push(id);
  }
  const wIds = shuffle(rng, wBuy).concat(shuffle(rng, wOwn));
  let stdLeft = cx.inv.std,
    xLeft = cx.inv.x || 0;
  let cuGap = -1;
  if (cx.inv.cu > 0) {
    let bs = -1;
    for (let k = 0; k < n; k++)
      if (cnt[k * NT] > 0) {
        let L = 0;
        for (let t = 0; t < NT; t++) L += cnt[k * NT + t] * SLOT_LEN[t];
        const sc = L + (cv[(k + 1) % n].bend !== cv[k].bend ? 200 : 0) + rng() * 40;
        if (sc > bs) {
          bs = sc;
          cuGap = k;
        }
      }
  }
  let pieces = [];
  for (let k = 0; k < n; k++) {
    pieces.push({
      id: cv[k].id,
      sign: cv[k].sign
    });
    const g = [];
    let sC = cnt[k * NT];
    let hasCu = false;
    if (k === cuGap) {
      sC--;
      hasCu = true;
    }
    for (let i = 0; i < sC; i++) {
      if (stdLeft > 0 || xLeft <= 0) {
        g.push('std');
        stdLeft--;
      } else {
        g.push('x');
        xLeft--;
      }
    }
    for (let i = 0; i < cnt[k * NT + 1]; i++) g.push('third');
    for (let i = 0; i < cnt[k * NT + 2]; i++) g.push('quarter');
    for (let i = 0; i < cnt[k * NT + 3]; i++) g.push(wIds.pop());
    shuffle(rng, g);
    if (hasCu) g.splice(Math.floor(g.length / 2), 0, 'cu');
    for (const id of g) pieces.push({
      id
    });
  }
  // a crossing evens out the two lanes (a plain loop differs by about 62 cm per lap)
  if (xLeft > 0 && !seq.fig8 && !pieces.some(p => p.id === "x") && (cx.even || rng() < (cx.own && !cx.own.x ? 0.5 : 0.75))) {
    const opts = pieces.map((p, i) => p.id === 'std' && pieces[(i + 1) % pieces.length].id !== 'cu' && pieces[(i - 1 + pieces.length) % pieces.length].id !== 'cu' ? i : -1).filter(i => i >= 0);
    if (opts.length && cx.even) { // Slotcar Manager: where both lanes come out the same length per lap (from the start line on)
      const ci = Math.max(0, pieces.findIndex(p => p.id === 'cu'));
      const diff = i => {
        const list = pieces.map((p, j) => j === i ? {
          id: 'x'
        } : p);
        const r = laneLengths(list.slice(ci).concat(list.slice(0, ci)));
        return Math.abs(r.laneL - r.laneR);
      };
      const best = Math.min(...opts.map(diff));
      pieces[pick(rng, opts.filter(i => diff(i) <= best + 1))].id = 'x';
    } else if (opts.length) pieces[pick(rng, opts)].id = 'x';
  }
  placeCheckLanes(pieces, Math.min(cx.inv.cl || 0, T.cl.max));
  const r = finalizePieces(pieces, cx, {
    fig8: seq.fig8
  });
  return r.lay || null;
}
/* Slotcar Manager: Check Lanes replace the straights closest to where they split the lap
   into equal sectors (counted from the Control Unit) */
function placeCheckLanes(pieces, n) {
  if (!n) return;
  const ci = Math.max(0, pieces.findIndex(p => p.id === 'cu'));
  const mids = new Array(pieces.length);
  let s = 0;
  for (let j = 0; j < pieces.length; j++) {
    const i = (ci + j) % pieces.length,
      len = T[pieces[i].id].len;
    mids[i] = s + len / 2;
    s += len;
  }
  for (let k = 1; k <= n; k++) {
    const target = s * k / (n + 1);
    let best = -1;
    pieces.forEach((p, i) => {
      if (p.id === 'std' && (best < 0 || Math.abs(mids[i] - target) < Math.abs(mids[best] - target))) best = i;
    });
    if (best < 0) return;
    pieces[best].id = 'cl';
  }
}
/* Turns a piece sequence [{id,sign}] into a placed, checked layout, or {fail:reason}. */
function finalizePieces(input, cx, meta) {
  let pieces = input.map(p => ({
    id: p.id,
    sign: p.sign
  }));
  const ci = Math.max(0, pieces.findIndex(p => p.id === 'cu'));
  if (ci > 0) pieces = pieces.slice(ci).concat(pieces.slice(0, ci));
  const geo = computeGeometry(pieces);
  const err = Math.hypot(geo.ex, geo.ey);
  if (err > cx.tol + 0.01) return {
    fail: 'closure',
    err
  };
  if (Math.abs(geo.eh) > 2) return {
    fail: 'angle'
  };
  // spread the closing gap over the whole lap
  const tot = geo.total,
    cX = geo.ex,
    cY = geo.ey;
  for (const q of geo.samples) {
    q.x -= cX * q.s / tot;
    q.y -= cY * q.s / tot;
  }
  for (const p of pieces) {
    p.x -= cX * p.s0 / tot;
    p.y -= cY * p.s0 / tot;
  }
  const cuP = pieces.find(p => p.id === 'cu');
  const cuS = cuP ? (cuP.s0 + cuP.s1) / 2 : null;
  const chk = checkTrack(geo.samples, tot, cx, cuS);
  if (!chk.ok) return {
    fail: 'overlap'
  };
  const ph = meta.prefH ? meta.prefH(ci) : null;
  let fit = ph != null ? fitAt(geo.samples, cx, ph) : null;
  if (!fit) fit = fitRoom(geo.samples, cx);
  if (!fit) return {
    fail: 'room'
  };
  // transform into room coordinates
  const phi = fit.phi,
    c = cosd(phi),
    s = sind(phi);
  const tf = (o) => {
    const X = o.x * c - o.y * s,
      Y = o.x * s + o.y * c;
    o.x = X;
    o.y = Y;
    if (o.h !== undefined) o.h = o.h + phi;
  };
  geo.samples.forEach(tf);
  pieces.forEach(tf);
  const bridges = chk.bridges || (chk.bridge ? [chk.bridge] : []),
    bridge = bridges[0] || null;
  bridges.forEach(tf);
  const off = HW + cx.buf;
  let mnX = 1e9,
    mxX = -1e9,
    mnY = 1e9,
    mxY = -1e9,
    tmnX = 1e9,
    tmxX = -1e9,
    tmnY = 1e9,
    tmxY = -1e9;
  for (const q of geo.samples) {
    const nx = -sind(q.h),
      ny = cosd(q.h);
    for (const sg of [1, -1]) {
      const X = q.x + sg * nx * off,
        Y = q.y + sg * ny * off;
      if (X < mnX) mnX = X;
      if (X > mxX) mxX = X;
      if (Y < mnY) mnY = Y;
      if (Y > mxY) mxY = Y;
      const X2 = q.x + sg * nx * HW,
        Y2 = q.y + sg * ny * HW;
      if (X2 < tmnX) tmnX = X2;
      if (X2 > tmxX) tmxX = X2;
      if (Y2 < tmnY) tmnY = Y2;
      if (Y2 > tmxY) tmxY = Y2;
    }
  }
  const w = mxX - mnX,
    d = mxY - mnY,
    tx = fit.tx != null ? fit.tx : (cx.W - w) / 2 - mnX,
    ty = fit.ty != null ? fit.ty : (cx.D - d) / 2 - mnY;
  const mv = o => {
    o.x += tx;
    o.y += ty;
  };
  geo.samples.forEach(mv);
  pieces.forEach(mv);
  bridges.forEach(mv);
  const used = {};
  TYPES.forEach(t => used[t.id] = 0);
  pieces.forEach(p => used[p.id]++);
  const {
    laneL,
    laneR
  } = laneLengths(pieces);
  const lay = {
    pieces,
    samples: geo.samples,
    total: tot,
    err,
    eh: geo.eh,
    bridge,
    bridges,
    W: cx.W,
    D: cx.D,
    buf: cx.buf,
    cut: cx.cut ? Object.assign({}, cx.cut) : null,
    outer: {
      x: mnX + tx,
      y: mnY + ty,
      w,
      d
    },
    trackOnly: {
      w: tmxX - tmnX,
      d: tmxY - tmnY
    },
    used,
    laneL,
    laneR,
    fig8: !!meta.fig8,
    sig: pieces.map(p => p.id + (p.sign || '')).join(',')
  };
  pieces.forEach(p => {
    p.elev = elevationAt((p.s0 + p.s1) / 2, lay);
  });
  return {
    lay,
    ci
  };
}
