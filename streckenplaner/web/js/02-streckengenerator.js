"use strict";
/*
 * 02-streckengenerator.js
 *
 * Der eigentliche Generator: würfelt eine Kurvenfolge (Rundkurs, L-Form, Acht) und verteilt
 * Geraden und Weichen per Simulated Annealing so, dass die Strecke schließt und in den Raum passt.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- curve sequence generation ---------- */
function splitTotal(rng, total, parts, unit, minPart) {
  const units = Math.round(total / unit),
    minU = Math.round(minPart / unit);
  if (parts < 1 || units < parts * minU) return null;
  const free = units - parts * minU;
  const w = Array.from({
      length: parts
    }, () => rng() + 0.2),
    ws = w.reduce((a, b) => a + b, 0);
  const al = w.map(x => Math.floor(x / ws * free));
  let rem = free - al.reduce((a, b) => a + b, 0);
  while (rem-- > 0) al[Math.floor(rng() * parts)]++;
  return al.map(a => (a + minU) * unit);
}

function realizeBend(rng, mag, rem, ctypes, own) {
  // own: remaining own pieces; pieces that would have to be bought are picked less often
  const wOf = c => own ? (own[c.id] > 0 ? 1 + own[c.id] * 0.25 : 0.3) : 1 + rem[c.id] * 0.25;
  const singles = ctypes.filter(c => mag % c.ang === 0 && rem[c.id] * c.ang >= mag);
  if (singles.length && rng() < 0.78) {
    let tot = 0;
    const w = singles.map(c => {
      const v = wOf(c) + (c.r < 30 ? 1.5 : 0);
      tot += v;
      return v;
    });
    let x = rng() * tot,
      c = singles[0];
    for (let i = 0; i < singles.length; i++) {
      x -= w[i];
      if (x <= 0) {
        c = singles[i];
        break;
      }
    }
    const n = mag / c.ang;
    rem[c.id] -= n;
    if (own) own[c.id] -= n;
    return Array(n).fill(c.id);
  }
  const out = [];
  let m = mag,
    guard = 0;
  while (m > 0 && guard++ < 80) {
    const opts = ctypes.filter(c => c.ang <= m && rem[c.id] > 0);
    if (!opts.length) return null;
    let tot = 0;
    const w = opts.map(c => {
      const v = wOf(c);
      tot += v;
      return v;
    });
    let x = rng() * tot,
      c = opts[0];
    for (let i = 0; i < opts.length; i++) {
      x -= w[i];
      if (x <= 0) {
        c = opts[i];
        break;
      }
    }
    out.push(c.id);
    rem[c.id]--;
    if (own) own[c.id]--;
    m -= c.ang;
  }
  if (m !== 0) return null;
  return shuffle(rng, out);
}

function genCurves(rng, cx) {
  const ctypes = TYPES.filter(t => t.kind === 'C' && cx.inv[t.id] > 0);
  if (!ctypes.length) return null;
  const has15 = ctypes.some(c => c.ang === 15),
    own15 = !cx.own || ctypes.some(c => c.ang === 15 && cx.own[c.id] > 0);
  const budget = ctypes.reduce((s, c) => s + c.ang * cx.inv[c.id], 0);
  for (let attempt = 0; attempt < 40; attempt++) {
    const unit = has15 && (own15 || rng() < 0.3) ? 15 : 30; // 15° bends only now and then if those curves must be bought
    const rem = Object.fromEntries(ctypes.map(c => [c.id, cx.inv[c.id]]));
    const own = cx.own ? Object.fromEntries(ctypes.map(c => [c.id, cx.own[c.id] || 0])) : null;
    // Slotcar Manager: "free" = a random bend sequence that may cross itself (bridges, knots, chains of loops)
    const free = !cx.flat && budget >= 480 && rng() < (cx.complex ? 0.7 : cx.cut ? 0.3 : 0.25);
    // Slotcar Manager: equal lanes need as many left as right bends, i.e. a figure eight
    const fig8 = !free && !cx.flat && budget >= 420 && rng() < (cx.even ? 0.75 : cx.cut ? 0.2 : 0.33);
    const lt = !free && !fig8 && !!cx.cut && budget >= 540 && rng() < 0.75; // L-shaped loop: left bends and one or two right bends
    const sym = !free && !fig8 && !lt && rng() < 0.4;
    let bends = [];
    let freeFig8 = false;
    if (free) {
      // 0: figure-eight family, 360: loop with wiggles, 720: loop with an inner loop (crosses itself)
      const sum = cx.even && rng() < 0.85 ? 0 : budget >= 720 && rng() < 0.3 ? 720 : rng() < 0.4 ? 0 : 360;
      freeFig8 = sum === 0;
      const n = sum === 720 ? ri(rng, 3, 6) : ri(rng, 4, cx.complex ? 8 : 6);
      let signed = 0,
        abs = 0,
        sign = 1;
      for (let i = 0; i < n - 1; i++) {
        if (rng() < (sum === 720 ? 0.25 : 0.55)) sign = -sign;
        const mag = unit * ri(rng, Math.max(1, 60 / unit), (sum === 720 ? 300 : 240) / unit);
        bends.push({
          sign,
          mag
        });
        signed += sign * mag;
        abs += mag;
      }
      const last = sum - signed;
      if (last === 0 || Math.abs(last) > (sum === 720 ? 420 : 300) || Math.abs(last) % unit) continue;
      bends.push({
        sign: Math.sign(last),
        mag: Math.abs(last)
      });
      if (abs + Math.abs(last) > budget) continue;
    } else if (fig8) {
      const nb = rng() < 0.6 ? 1 : 2;
      const Tt = pick(rng, [210, 240, 240, 270, 270, 300, 330]);
      if (2 * Tt > budget) continue;
      const pos = splitTotal(rng, Tt, nb, unit, 60),
        neg = splitTotal(rng, Tt, nb, unit, 60);
      if (!pos || !neg) continue;
      for (let i = 0; i < nb; i++) {
        bends.push({
          sign: 1,
          mag: pos[i]
        });
        bends.push({
          sign: -1,
          mag: neg[i]
        });
      }
    } else {
      const target = sym ? 180 : 360;
      const nNeg = lt ? (rng() < 0.65 ? 1 : 2) : sym ? (rng() < 0.7 ? 0 : 1) : pick(rng, [0, 0, 0, 1, 1, 2]);
      const negs = [];
      for (let i = 0; i < nNeg; i++) negs.push(lt ? pick(rng, [60, 90, 90, 90, 120]) : unit * ri(rng, Math.max(1, 30 / unit), 120 / unit));
      const posTotal = target + negs.reduce((a, b) => a + b, 0);
      const nPos = lt ? 4 + nNeg : sym ? ri(rng, Math.max(1, nNeg), 3) : ri(rng, Math.max(2, nNeg), 5);
      const pos = splitTotal(rng, posTotal, nPos, unit, sym ? 30 : 60);
      if (!pos) continue;
      const slots = shuffle(rng, [...Array(nPos).keys()]).slice(0, nNeg);
      let ni = 0;
      for (let i = 0; i < nPos; i++) {
        bends.push({
          sign: 1,
          mag: pos[i]
        });
        if (slots.includes(i)) bends.push({
          sign: -1,
          mag: negs[ni++]
        });
      }
    }
    const totalAbs = bends.reduce((a, b) => a + b.mag, 0) * (sym ? 2 : 1);
    if (totalAbs > budget) continue;
    const curves = [];
    let ok = true;
    const lists = [];
    for (let bi = 0; bi < bends.length; bi++) {
      const l = realizeBend(rng, bends[bi].mag, rem, ctypes, own);
      if (!l) {
        ok = false;
        break;
      }
      lists.push(l);
    }
    if (!ok) continue;
    if (sym) {
      for (const l of lists)
        for (const id of l) {
          if (--rem[id] < 0) ok = false;
        }
      if (!ok) continue;
    }
    const reps = sym ? 2 : 1;
    for (let r = 0; r < reps; r++)
      for (let bi = 0; bi < bends.length; bi++)
        for (const id of lists[bi]) curves.push({
          id,
          sign: bends[bi].sign,
          bend: r * bends.length + bi
        });
    if (curves.length < 2) continue;
    return {
      curves,
      fig8: fig8 || freeFig8,
      sym
    };
  }
  return null;
}

/* ---------- straight allocation by simulated annealing ---------- */
const LFILL = 0.03; // Slotcar Manager: cost per cm an L-shaped layout leaves of the room's width and depth
function anneal(rng, seq, cx) {
  const cv = seq.curves,
    n = cv.length,
    NT = 4;
  const heads = new Int16Array(n),
    dx = new Float64Array(n),
    dy = new Float64Array(n);
  const sx = new Float64Array(n),
    sy = new Float64Array(n),
    between = new Uint8Array(n);
  const px = [],
    py = [],
    ps = new Int32Array(n + 1);
  const off = HW + cx.buf;
  let x = 0,
    y = 0,
    h = 0;
  for (let k = 0; k < n; k++) {
    const c = T[cv[k].id],
      s = cv[k].sign;
    sx[k] = x;
    sy[k] = y;
    ps[k] = px.length;
    const ccx = x - s * c.r * sind(h),
      ccy = y + s * c.r * cosd(h);
    const steps = Math.max(2, Math.round(c.ang / 15));
    for (let i = 0; i <= steps; i++) {
      const a = h + s * c.ang * i / steps;
      const qx = ccx + s * c.r * sind(a),
        qy = ccy - s * c.r * cosd(a),
        nx = -sind(a),
        ny = cosd(a);
      px.push(qx + nx * off - x, qx - nx * off - x);
      py.push(qy + ny * off - y, qy - ny * off - y);
    }
    const a = h + s * c.ang;
    x = ccx + s * c.r * sind(a);
    y = ccy - s * c.r * cosd(a);
    h = ((Math.round(a) % 360) + 360) % 360;
    heads[k] = h;
    dx[k] = cosd(h);
    dy[k] = sind(h);
    between[k] = cv[(k + 1) % n].bend !== cv[k].bend ? 1 : 0;
  }
  ps[n] = px.length;
  const ex = x,
    ey = y;
  const betweenList = [];
  for (let k = 0; k < n; k++)
    if (between[k]) betweenList.push(k);
  const opp = [];
  for (let k = 0; k < n; k++) {
    const o = [];
    for (let j = 0; j < n; j++)
      if (((heads[j] - heads[k] + 360) % 360) === 180) o.push(j);
    opp.push(o);
  }

  const cnt = new Int16Array(n * NT),
    L = new Float64Array(n);
  const avail = [cx.inv.std + cx.inv.cu + (cx.inv.x || 0) + (cx.inv.cl || 0), cx.inv.third, cx.inv.quarter, cx.inv.dw + cx.inv.wl + cx.inv.wr];
  const wTotal = cx.own ? Math.min(avail[3], cx.own.dw + cx.own.wl + cx.own.wr) : avail[3]; // "all switches" means the own ones
  const ownS = cx.own ? [cx.own.std + cx.own.cu + (cx.own.x || 0) + (cx.own.cl || 0), cx.own.third, cx.own.quarter, cx.own.dw + cx.own.wl + cx.own.wr] : null,
    avail0 = avail.slice();
  const C = cutGeo(cx.W, cx.D, cx.cut),
    NP = px.length,
    UU = C ? new Float64Array(6 * NP) : null,
    VV = C ? new Float64Array(6 * NP) : null;
  let Gx = 0,
    Gy = 0,
    Ltot = 0,
    usedIn = 0,
    Sused = 0,
    Wused = 0;

  function change(k, t, d) {
    cnt[k * NT + t] += d;
    avail[t] -= d;
    const dl = d * SLOT_LEN[t],
      was = L[k] > 0.01;
    L[k] += dl;
    Gx += dl * dx[k];
    Gy += dl * dy[k];
    Ltot += dl;
    if (t === 0) Sused += d;
    else if (t === 3) Wused += d;
    if (!between[k]) usedIn += (L[k] > 0.01 ? 1 : 0) - (was ? 1 : 0);
  }
  const W = cx.W,
    D = cx.D,
    tol = cx.tol,
    pref = cx.prefW;
  const mnU = new Float64Array(6),
    mxU = new Float64Array(6),
    mnV = new Float64Array(6),
    mxV = new Float64Array(6);
  let lastValid = false;

  function evaluate() {
    const err = Math.hypot(ex + Gx, ey + Gy);
    mnU.fill(1e9);
    mxU.fill(-1e9);
    mnV.fill(1e9);
    mxV.fill(-1e9);
    let ox = 0,
      oy = 0;
    for (let k = 0; k < n; k++) {
      const bx = sx[k] + ox,
        by = sy[k] + oy;
      for (let p = ps[k]; p < ps[k + 1]; p++) {
        const X = bx + px[p],
          Y = by + py[p];
        for (let r = 0; r < 6; r++) {
          const u = X * RC[r] + Y * RS[r],
            v = Y * RC[r] - X * RS[r];
          if (u < mnU[r]) mnU[r] = u;
          if (u > mxU[r]) mxU[r] = u;
          if (v < mnV[r]) mnV[r] = v;
          if (v > mxV[r]) mxV[r] = v;
          if (C) {
            UU[r * NP + p] = u;
            VV[r * NP + p] = v;
          }
        }
      }
      ox += L[k] * dx[k];
      oy += L[k] * dy[k];
    }
    let ov = 1e9,
      slack = 0; // L room: how far the track stays short of the room's full width and depth
    if (!C)
      for (let r = 0; r < 6; r++) {
        const w = mxU[r] - mnU[r],
          hh = mxV[r] - mnV[r];
        const o = Math.min(Math.max(0, w - W) + Math.max(0, hh - D), Math.max(0, w - D) + Math.max(0, hh - W));
        if (o < ov) ov = o;
      }
    else { // L-shaped room: 24 orientations, pushed away from the cut-out corner, then how deep it reaches in
      const cand = [];
      for (let r = 0; r < 6; r++)
        for (let q = 0; q < 4; q++) {
          const x0 = q === 0 ? mnU[r] : q === 1 ? -mxV[r] : q === 2 ? -mxU[r] : mnV[r],
            x1 = q === 0 ? mxU[r] : q === 1 ? -mnV[r] : q === 2 ? -mnU[r] : mxV[r];
          const y0 = q === 0 ? mnV[r] : q === 1 ? mnU[r] : q === 2 ? -mxV[r] : -mxU[r],
            y1 = q === 0 ? mxV[r] : q === 1 ? mxU[r] : q === 2 ? -mnV[r] : -mnU[r];
          cand.push({
            r,
            q,
            gap: Math.max(0, W - (x1 - x0)) + Math.max(0, D - (y1 - y0)),
            o: Math.max(0, x1 - x0 - W) + Math.max(0, y1 - y0 - D),
            tx: C.sx > 0 ? -x0 : W - x1,
            ty: C.sy > 0 ? -y0 : D - y1
          });
        }
      cand.sort((a, b) => a.o - b.o);
      for (let ci = 0; ci < 3; ci++) {
        const c = cand[ci];
        if (c.o > cand[0].o + 10 || c.o >= ov) break;
        const base = c.r * NP,
          xy = (p) => {
            const u = UU[base + p],
              v = VV[base + p];
            return c.q === 0 ? [u + c.tx, v + c.ty] : c.q === 1 ? [-v + c.tx, u + c.ty] : c.q === 2 ? [-u + c.tx, -v + c.ty] : [v + c.tx, -u + c.ty];
          };
        let dep = 0;
        for (let p = 0; p < NP; p++) {
          const [X, Y] = xy(p);
          const d = cutDepth(C, X, Y);
          if (d > dep) dep = d;
        }
        for (let k = 0; k < n; k++) { // straights between curves: both edges
          const a = ps[k + 1] - 2,
            b = k + 1 < n ? ps[k + 1] : 0;
          for (let sd = 0; sd < 2; sd++) {
            const [ax, ay] = xy(a + sd), [bx, by] = xy(b + sd);
            const d = segCutDepth(C, ax, ay, bx, by);
            if (d > dep) dep = d;
          }
        }
        const o = c.o + dep;
        if (o < ov) {
          ov = o;
          slack = c.gap;
        }
      }
    }
    const missW = cx.allSw ? Math.max(0, wTotal - Wused) : 0;
    const missS = (cx.inv.cu > 0 && Sused < 1) ? 1 : 0;
    lastValid = err <= tol && ov <= 0.01 && !missW && !missS;
    let buy = 0;
    if (ownS)
      for (let t = 0; t < NT; t++) buy += Math.max(0, avail0[t] - avail[t] - ownS[t]) * (t === 3 ? 25 : 2.5); // bought straights cost a little, bought switches a lot
    return 60 * Math.max(0, err - tol) + 1.2 * err + 30 * ov + 90 * missW + 90 * missS + 2 * usedIn - pref * Ltot / 34.5 + buy + LFILL * slack;
  }
  const pickGap = () => (betweenList.length && rng() < 0.8) ? pick(rng, betweenList) : Math.floor(rng() * n);

  function pickType() {
    const w = [avail[0] * 3, avail[1] * 1.5, avail[2] * 1.5, avail[3] * 2];
    const tot = w[0] + w[1] + w[2] + w[3];
    if (tot <= 0) return -1;
    let x = rng() * tot;
    for (let t = 0; t < 4; t++) {
      x -= w[t];
      if (x <= 0) return t;
    }
    return 0;
  }

  function pickUsed() {
    const idx = [];
    for (let i = 0; i < cnt.length; i++)
      if (cnt[i] > 0) idx.push(i);
    if (!idx.length) return null;
    const i = pick(rng, idx);
    return {
      k: Math.floor(i / NT),
      t: i % NT
    };
  }
  // initial state
  if (cx.allSw)
    for (let i = 0; i < wTotal; i++) change(pickGap(), 3, 1);
  if (cx.inv.cu > 0 && avail[0] > 0) change(pickGap(), 0, 1);
  let cur = evaluate();
  let best = null,
    bestCost = Infinity,
    bestAny = cur;
  const iters = 900,
    T0 = 10,
    T1 = 0.08;
  const ops = [];
  for (let it = 0; it < iters; it++) {
    const temp = T0 * Math.pow(T1 / T0, it / iters);
    ops.length = 0;
    const r = rng();
    if (r < 0.3) {
      const t = pickType();
      if (t < 0) continue;
      const k = pickGap();
      change(k, t, 1);
      ops.push(k, t, 1);
    } else if (r < 0.55) {
      const u = pickUsed();
      if (!u) continue;
      if (u.t === 3 && cx.allSw && rng() < 0.7) continue;
      change(u.k, u.t, -1);
      ops.push(u.k, u.t, -1);
    } else if (r < 0.85) {
      const u = pickUsed();
      if (!u) continue;
      const j = pickGap();
      if (j === u.k) continue;
      change(u.k, u.t, -1);
      change(j, u.t, 1);
      ops.push(u.k, u.t, -1, j, u.t, 1);
    } else {
      const k = pickGap();
      const o = opp[k];
      if (!o.length) continue;
      const j = pick(rng, o);
      const t = rng() < 0.85 ? 0 : (rng() < 0.5 ? 1 : 2);
      if (rng() < 0.6 && avail[t] >= 2) {
        change(k, t, 1);
        change(j, t, 1);
        ops.push(k, t, 1, j, t, 1);
      } else if (cnt[k * NT + t] > 0 && cnt[j * NT + t] > 0 && k !== j) {
        change(k, t, -1);
        change(j, t, -1);
        ops.push(k, t, -1, j, t, -1);
      } else continue;
    }
    const c = evaluate();
    if (c <= cur || rng() < Math.exp((cur - c) / temp)) {
      cur = c;
      if (c < bestAny) bestAny = c;
      if (lastValid && c < bestCost) {
        bestCost = c;
        best = Int16Array.from(cnt);
      }
    } else {
      for (let i = ops.length - 3; i >= 0; i -= 3) change(ops[i], ops[i + 1], -ops[i + 2]);
    }
    if (it === 350 && !best && bestAny > 140) return null;
  }
  return best ? {
    cnt: best
  } : null;
}
