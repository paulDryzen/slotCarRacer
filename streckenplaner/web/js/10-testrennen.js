"use strict";
/*
 * 10-testrennen.js
 *
 * Testrennen: KI-Fahrer mit eigenem Fahrstil, Kurvenphysik, Spurwechsel an Weichen,
 * Abflüge, Überholen, Kreuzung und Steilkurven, Auswertung mit Gefahrenstellen.
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- race simulation ---------- */
/* Units: cm, s. Slot cars 1:24, top speed about 3.6 m/s. A car leaves the slot when v²/r beats the grip for too long. */
const DRIVERS = [{
  name: 'Blitz',
  color: '#d32f2f',
  vmax: 1.00,
  margin: 0.965,
  err: 0.018,
  late: 1.03,
  over: 0.9,
  defend: 0.35,
  mis: 0.03,
  desc: 'schnell, bremst spät'
}, {
  name: 'Profi',
  color: '#1976d2',
  vmax: 0.985,
  margin: 0.965,
  err: 0.009,
  late: 1.01,
  over: 0.8,
  defend: 0.35,
  mis: 0.012,
  desc: 'konstant, verteidigt'
}, {
  name: 'Draufgänger',
  color: '#f9b800',
  vmax: 1.02,
  margin: 0.98,
  err: 0.026,
  late: 1.06,
  over: 1,
  defend: 0.2,
  mis: 0.04,
  desc: 'volles Risiko'
}, {
  name: 'Kurvenkünstler',
  color: '#2e7d32',
  vmax: 0.965,
  margin: 0.985,
  err: 0.007,
  late: 1.0,
  over: 0.7,
  defend: 0.3,
  mis: 0.02,
  desc: 'langsamer Motor, stark in Kurven'
}, {
  name: 'Vorsichtig',
  color: '#ef6c00',
  vmax: 0.97,
  margin: 0.9,
  err: 0.012,
  late: 0.95,
  over: 0.4,
  defend: 0.1,
  mis: 0.025,
  desc: 'sicher, aber langsam'
}, {
  name: 'Rookie',
  color: '#7b1fa2',
  vmax: 0.95,
  margin: 0.93,
  err: 0.035,
  late: 1.04,
  over: 0.6,
  defend: 0.1,
  mis: 0.08,
  desc: 'unbeständig'
}];
const SIM = {
  VMAX: 360,
  ACC: 620,
  BRAKE: 720,
  CAR_L: 19,
  CAR_W: 8.5,
  RCHG: 70,
  H: 10,
  G: 981,
  OFF_T: 2.6,
  DT: 1 / 200
};
const GRIP = {
  low: 900,
  mid: 1300,
  high: 1800
};
const BANK = 1.45; // banked curves hold about 45 % more sideways force
const gauss = () => {
  let u = 0,
    v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const canChg = (id, ln) => id === 'dw' || (id === 'wr' && ln === 1) || (id === 'wl' && ln === -1);
const fmtT = s => s == null ? '–' : fmt(s, 2);
const scaleKmh = v => v / 100 * 3.6 * 24;

function raceTrack(lay) {
  const P = lay.pieces,
    n = P.length;
  const inf = P.map(p => {
    const ty = T[p.id],
      o = {
        id: p.id,
        kind: ty.kind,
        len: p.len,
        ll: {},
        R: {},
        cross: !!ty.cross,
        bank: !!ty.bank
      };
    for (const ln of [1, -1]) {
      if (ty.kind === 'C') {
        const R = ty.r - p.sign * ln * LANE;
        o.R[ln] = R;
        o.ll[ln] = R * ty.ang * D2R;
      } else {
        o.R[ln] = Infinity;
        o.ll[ln] = ty.cross ? Math.hypot(p.len, 2 * LANE) : p.len;
      }
    }
    return o;
  });
  let b = -1;
  inf.forEach((o, i) => {
    if (o.kind !== 'C') {
      o.bend = -1;
      return;
    }
    const q = i > 0 ? P[i - 1] : null;
    if (!q || T[q.id].kind !== 'C' || q.id !== P[i].id || q.sign !== P[i].sign) b++;
    o.bend = b;
  });
  const cu = P.findIndex(p => p.id === 'cu'),
    cuS = cu >= 0 ? (P[cu].s0 + P[cu].s1) / 2 : P[0].len / 2;
  const sw = inf.map((o, i) => o.kind === 'W' ? i : -1).filter(i => i >= 0),
    seg = {};
  sw.forEach((k, a) => {
    const nx = sw[(a + 1) % sw.length],
      o = {
        1: 0,
        "-1": 0
      };
    for (const L0 of [1, -1]) {
      let l = L0;
      for (let j = k, g = 0; g < n; g++, j = (j + 1) % n) {
        if (g > 0 && j === nx) break;
        o[L0] += inf[j].ll[l];
        if (inf[j].cross) l = -l;
      }
    } // a crossing swaps the lanes
    seg[k] = o;
  });
  return {
    lay,
    P,
    inf,
    n,
    total: lay.total,
    cuS,
    seg,
    hasSw: sw.length > 0
  };
}

function locate(tr, sc) {
  sc = ((sc % tr.total) + tr.total) % tr.total;
  let i = 0;
  while (i < tr.n - 1 && tr.P[i].s1 <= sc) i++;
  return {
    i,
    t: Math.max(0, (sc - tr.P[i].s0) / tr.P[i].len)
  };
}

function newRace(lay, opt) {
  const tr = raceTrack(lay);
  const cars = DRIVERS.slice(0, opt.n).map((d, k) => {
    const lane = k % 2 ? -1 : 1,
      sc = tr.cuS - 14 - k * 26,
      L = locate(tr, sc); // staggered grid like a real start
    return {
      d,
      k,
      i: L.i,
      u: L.t * tr.inf[L.i].ll[lane],
      lane,
      v: 0,
      chg: null,
      plan: null,
      perc: {},
      prog: sc - tr.cuS,
      laps: -1,
      cross: [],
      best: null,
      last: null,
      crashes: 0,
      slides: 0,
      changes: 0,
      overtakes: 0,
      off: 0,
      fly: null,
      slip: 0,
      slideV: 0,
      slideNow: false,
      slideT: 0,
      react: 0.12 + Math.random() * 0.25,
      fin: false,
      finT: null,
      fade: 1,
      top: 0,
      vmax: SIM.VMAX * d.vmax * (0.985 + Math.random() * 0.03),
      tol: 0.004 + Math.random() * 0.003,
      errK: Math.pow(GRIP.mid / (GRIP[opt.grip] || GRIP.mid), 1.3),
      lastChg: null,
      learn: {}
    }; // less grip = harder to judge the limit
  });
  return {
    tr,
    cars,
    aLat: GRIP[opt.grip] || GRIP.mid,
    laps: opt.laps,
    t: 0,
    phase: 'countdown',
    goT: 3.7 + Math.random() * 0.8,
    crashLog: [],
    ovLog: [],
    lapLog: [],
    feed: [],
    order: [],
    leadFinT: null,
    pairs: new Map(),
    headless: !!opt.headless,
    endT: null
  };
}
const carLL = (R, c) => R.tr.inf[c.i].ll[c.lane];

function scOf(R, c) {
  const p = R.tr.P[c.i];
  return p.s0 + Math.min(1, c.u / carLL(R, c)) * p.len;
}

function occ(R, c) {
  if (R.tr.inf[c.i].cross) {
    const t = c.u / carLL(R, c);
    return t < 0.3 ? [c.lane] : t > 0.7 ? [-c.lane] : [c.lane, -c.lane];
  }
  if (!c.chg) return [c.lane];
  const t = c.u / carLL(R, c);
  return t < 0.12 ? [c.chg.from] : t > 0.68 ? [c.chg.to] : [c.chg.from, c.chg.to];
}

function relS(R, o, s) {
  const tot = R.tr.total;
  let g = ((scOf(R, o) - s) % tot + tot) % tot;
  if (g > tot / 2) g -= tot;
  return g;
}

function aheadOf(R, c, lanes, maxGap) {
  let best = null;
  const s = scOf(R, c),
    tot = R.tr.total;
  for (const o of R.cars) {
    if (o === c || o.off > 0 || o.fin) continue;
    if (!occ(R, o).some(l => lanes.includes(l))) continue;
    const g = ((scOf(R, o) - s) % tot + tot) % tot;
    if (g < maxGap && (!best || g < best.g)) best = {
      o,
      g
    };
  }
  return best;
}

function percF(c, key) {
  if (c.perc[key] == null) {
    let m = c.d.margin * (1 + gauss() * c.d.err * c.errK);
    if (key[0] === 'b' && Math.random() < c.d.mis * c.errK) m *= 0.78 + Math.random() * 0.1;
    c.perc[key] = m * (c.learn[key] || 1);
  }
  return c.perc[key];
} // mis: brakes far too early (Verbremser)
const vLim = (R, k, ln) => {
  const o = R.tr.inf[k],
    r = o.R[ln];
  return isFinite(r) ? Math.sqrt(R.aLat * (o.bank ? BANK : 1) * r) : Infinity;
};
const vChgLim = R => Math.sqrt(R.aLat * SIM.RCHG);

function targetV(R, c) {
  const tr = R.tr,
    inf = tr.inf,
    bBel = SIM.BRAKE * c.d.late,
    cur = inf[c.i];
  let vt = c.vmax,
    ln = c.lane;
  const ll = cur.ll[ln];
  if (cur.kind === 'C') {
    const key = 'b' + cur.bend;
    if (c.slideNow && R.t - c.slideT > 0.07) c.perc[key] = Math.min(percF(c, key), 0.95); // driver feels the slide and lifts
    vt = Math.min(vt, vLim(R, c.i, ln) * percF(c, key));
  }
  if (c.chg && c.u / ll < 0.62) vt = Math.min(vt, vChgLim(R) * percF(c, 'w' + c.i));
  let dist = ll - c.u;
  const horizon = c.v * c.v / (2 * SIM.BRAKE * 0.8) + 40;
  if (c.chg) ln = c.chg.to;
  if (cur.cross) ln = -ln;
  for (let j = 1; j < tr.n && dist < horizon; j++) {
    const k = (c.i + j) % tr.n,
      o = inf[k];
    let lim = Infinity;
    if (o.kind === 'C') lim = vLim(R, k, ln) * percF(c, 'b' + o.bend);
    else if (o.kind === 'W' && c.plan && c.plan.k === k && c.plan.to !== ln) lim = vChgLim(R) * percF(c, 'w' + k);
    if (lim < Infinity) vt = Math.min(vt, Math.sqrt(lim * lim + 2 * bBel * dist));
    dist += o.ll[ln];
    if (o.cross) ln = -ln;
  }
  return vt;
}

function decideLane(R, c, k) {
  const id = R.tr.P[k].id,
    other = -c.lane;
  if (!canChg(id, c.lane)) return c.lane;
  const s = scOf(R, c),
    others = R.cars.filter(o => o !== c && o.off <= 0 && !o.fin);
  const mine = others.filter(o => occ(R, o).includes(c.lane)).map(o => ({
    o,
    g: relS(R, o, s)
  }));
  const oth = others.filter(o => occ(R, o).includes(other)).map(o => ({
    o,
    g: relS(R, o, s)
  }));
  const sg = R.tr.seg[k],
    gain = sg ? sg[c.lane] - sg[other] : 0; // >0: the other lane is shorter up to the next switch
  const blocker = mine.find(x => x.g > 0 && x.g < 230),
    clear = !oth.some(x => x.g > -35 && x.g < 90);
  const slowAhead = oth.some(x => x.g >= 90 && x.g < 200 && x.o.v < c.v * 0.92);
  if (blocker && clear && gain > -45 && Math.random() < c.d.over) return other; // overtake
  if (gain > 4 && clear && !slowAhead && Math.random() < 0.55 + c.d.over * 0.4) return other; // take the shorter line
  const chaser = oth.find(x => x.g < -25 && x.g > -95);
  if (!blocker && chaser && gain > -12 && !oth.some(x => x.g > -20 && x.g < 90) && Math.random() < c.d.defend) return other; // close the door
  return c.lane;
}

function carPose(R, c) {
  const p = R.tr.P[c.i],
    t = Math.min(1, c.u / carLL(R, c));
  let off = c.lane * LANE,
    yaw = 0;
  if (R.tr.inf[c.i].cross) {
    off = c.lane * LANE * (1 - 2 * t);
    yaw = Math.atan(-2 * c.lane * LANE / p.len) / D2R;
  } else if (c.chg) {
    const a = Math.min(1, Math.max(0, (t - 0.18) / 0.44)),
      f = a * a * (3 - 2 * a),
      df = 6 * a * (1 - a) / (0.44 * p.len);
    off = LANE * (c.chg.from + (c.chg.to - c.chg.from) * f);
    yaw = Math.atan(LANE * (c.chg.to - c.chg.from) * df) / D2R;
  }
  const q = pointOn(p, t, off);
  return {
    x: q.x,
    y: q.y,
    h: q.h + yaw
  };
}
const pieceShort = p => T[p.id].code + (T[p.id].kind === 'C' ? ' ' + sideTxt(p.sign) : '');

function pushFeed(R, txt, kind) {
  if (R.headless) return;
  R.feed.unshift({
    txt,
    kind
  });
  if (R.feed.length > 30) R.feed.pop();
}

function crashCar(R, c, why, by) {
  if (c.off > 0 || c.fin) return;
  const pose = carPose(R, c),
    p = R.tr.P[c.i],
    out = T[p.id].kind === 'C' ? -p.sign : (Math.random() < 0.5 ? 1 : -1);
  const th = pose.h * D2R,
    sp = Math.max(90, c.v) * 0.8;
  c.fly = {
    x: pose.x,
    y: pose.y,
    h: pose.h,
    vx: (Math.cos(th) * 0.75 - Math.sin(th) * out * 0.65) * sp,
    vy: (Math.sin(th) * 0.75 + Math.cos(th) * out * 0.65) * sp,
    w: (Math.random() < 0.5 ? -1 : 1) * (300 + Math.random() * 400)
  };
  const lk = T[p.id].kind === 'C' ? 'b' + R.tr.inf[c.i].bend : 'w' + c.i;
  c.learn[lk] = Math.max(0.88, (c.learn[lk] || 1) * 0.96); // drivers learn from a crash
  c.off = SIM.OFF_T;
  c.crashes++;
  c.v = 0;
  c.slip = 0;
  c.slideV = 0;
  c.slideNow = false;
  c.plan = null;
  c.perc = {};
  if (c.chg) {
    c.lane = c.chg.from;
    c.chg = null;
  }
  R.crashLog.push({
    i: c.i,
    x: pose.x,
    y: pose.y,
    why,
    car: c.k
  });
  pushFeed(R, 'Rd. ' + Math.max(1, c.laps + 1) + ' · ' + c.d.name + (why === 'Auffahrunfall' ? ' wird von ' + by.d.name + ' rausgeschoben' : why === 'Kreuzung' ? ' kracht auf der Kreuzung in ' + by.d.name : why === 'Spurwechsel' ? ' fliegt beim Spurwechsel ab' : ' fliegt ab') + ' (Schiene ' + (c.i + 1) + ', ' + pieceShort(p) + ')', 'crash');
}

function leavePiece(R, c) {
  const tr = R.tr,
    inf = tr.inf,
    old = inf[c.i],
    ni = (c.i + 1) % tr.n;
  if (c.chg) {
    c.lane = c.chg.to;
    c.chg = null;
  }
  if (old.cross) {
    c.lane = -c.lane;
    if (c.plan) c.plan.to = -c.plan.to;
  } // the crossing swaps the lanes
  delete c.perc['w' + c.i];
  if (old.bend >= 0 && inf[ni].bend !== old.bend) delete c.perc['b' + old.bend];
  c.i = ni;
  if (c.plan && c.plan.k === ni) {
    if (c.plan.to !== c.lane && canChg(tr.P[ni].id, c.lane)) {
      c.chg = {
        from: c.lane,
        to: c.plan.to
      };
      c.changes++;
      c.lastChg = {
        k: ni,
        t: R.t
      };
    }
    c.plan = null;
  }
}

function stepCar(R, c, h) {
  const tr = R.tr;
  if (c.fin) {
    c.fade = Math.max(0, c.fade - h);
    return;
  }
  if (c.off > 0) {
    c.off -= h;
    const f = c.fly;
    if (f) {
      f.x += f.vx * h;
      f.y += f.vy * h;
      const dmp = Math.exp(-h * 5);
      f.vx *= dmp;
      f.vy *= dmp;
      f.h += f.w * h;
      f.w *= dmp;
    }
    if (c.off <= 0) { // marshal puts the car back at the start of the piece
      const s0 = tr.P[c.i].s0;
      if (R.cars.some(o => o !== c && o.off <= 0 && !o.fin && occ(R, o).includes(c.lane) && Math.abs(relS(R, o, s0)) < 35)) {
        c.off = 0.3;
        return;
      }
      c.prog -= Math.min(1, c.u / carLL(R, c)) * tr.inf[c.i].len;
      c.u = 0;
      c.v = 0;
      c.fly = null;
    }
    return;
  }
  if (R.t < R.goT + c.react) return;
  let inf = tr.inf[c.i],
    ll = inf.ll[c.lane];
  let vt = targetV(R, c);
  const ah = aheadOf(R, c, occ(R, c), 240);
  if (ah) vt = Math.min(vt, Math.max(0, ah.o.v + (ah.g - SIM.CAR_L - 5) * 4));
  if (c.v < vt) c.v = Math.min(vt, c.v + SIM.ACC * Math.max(0.05, 1 - c.v / c.vmax) * h);
  else c.v = Math.max(vt, c.v - SIM.BRAKE * h);
  if (tr.lay.bridge) {
    const s = scOf(R, c),
      sl = (elevationAt(s + 2, tr.lay) - elevationAt(s - 2, tr.lay)) / 4 * SIM.H;
    c.v = Math.max(0, c.v - SIM.G * sl * h);
  }
  let du = c.v * h;
  if (ah) {
    const maxdu = Math.max(0, ah.g - SIM.CAR_L) * (ll / inf.len);
    if (du > maxdu) {
      const closing = c.v - ah.o.v;
      du = maxdu;
      c.v = Math.min(c.v, ah.o.v);
      if (closing > 110 && Math.random() < 0.3) crashCar(R, ah.o, 'Auffahrunfall', c);
    }
  }
  c.u += du;
  c.prog += du * inf.len / ll;
  if (c.v > c.top) c.top = c.v;
  while (c.u >= ll) {
    const frac = (c.u - ll) / ll * inf.len;
    leavePiece(R, c);
    inf = tr.inf[c.i];
    ll = inf.ll[c.lane];
    c.u = frac / inf.len * ll;
  }
  if (!c.plan) { // decide early whether to use the next lane change
    let dist = ll - c.u;
    for (let j = 1; j < 8 && dist < 170; j++) {
      const k = (c.i + j) % tr.n;
      if (tr.inf[k].kind === 'W') {
        if (dist > 40) c.plan = {
          k,
          to: decideLane(R, c, k)
        };
        break;
      }
      dist += tr.inf[k].ll[c.lane];
    }
  }
  if (inf.cross) {
    const t = c.u / ll; // two cars meeting in the middle of a crossing
    if (t > 0.38 && t < 0.62)
      for (const o of R.cars) {
        if (o === c || o.off > 0 || o.fin || o.i !== c.i || o.lane === c.lane) continue;
        const to = o.u / carLL(R, o);
        if (to > 0.3 && to < 0.7) {
          crashCar(R, to < t ? o : c, 'Kreuzung', to < t ? c : o);
          if (c.off > 0) return;
        }
      }
  }
  let ratio = 0;
  if (inf.kind === 'C') ratio = c.v * c.v / (inf.R[c.lane] * R.aLat * (inf.bank ? BANK : 1));
  else if (c.chg) {
    const t = c.u / ll;
    if (t > 0.18 && t < 0.62) ratio = c.v * c.v / (SIM.RCHG * R.aLat);
  }
  if (ratio > 1) {
    c.slip += (ratio - 1) * h;
    c.slideV = Math.min(1, c.slideV + h * 8);
    if (!c.slideNow) {
      c.slideNow = true;
      c.slideT = R.t;
      c.slides++;
    }
    if (ratio > 1.16 || c.slip > c.tol) {
      crashCar(R, c, inf.kind === 'C' ? 'Kurve' : 'Spurwechsel');
      return;
    }
  } else {
    c.slip = Math.max(0, c.slip - h * 0.02);
    c.slideV = Math.max(0, c.slideV - h * 3);
    if (ratio < 0.97) c.slideNow = false;
  }
  if (c.prog >= (c.laps + 1) * tr.total) {
    c.laps++;
    c.cross[c.laps] = R.t;
    if (c.laps >= 1) {
      const lt = R.t - c.cross[c.laps - 1];
      c.last = lt;
      if (!c.best || lt < c.best) c.best = lt;
      R.lapLog.push(lt);
    }
    if (c.laps >= R.laps) {
      c.fin = true;
      c.finT = R.t;
      R.order.push(c);
      if (R.leadFinT == null) {
        R.leadFinT = R.t;
        pushFeed(R, c.d.name + ' gewinnt nach ' + fmt(R.t - R.goT, 2) + ' s', 'info');
      }
    }
  }
}

function raceStep(R, h) {
  R.t += h;
  if (R.phase === 'countdown') {
    if (R.t >= R.goT) R.phase = 'race';
    else return;
  }
  for (const c of R.cars) stepCar(R, c, h);
  const cs = R.cars;
  for (let a = 0; a < cs.length; a++)
    for (let b = a + 1; b < cs.length; b++) {
      const A = cs[a],
        Bc = cs[b],
        d = A.prog - Bc.prog,
        key = a * 8 + b,
        sg = d > 12 ? 1 : d < -12 ? -1 : 0,
        was = R.pairs.get(key);
      if (!sg) continue;
      R.pairs.set(key, sg);
      if (was == null || was === sg || Math.abs(d) > R.tr.total / 2) continue;
      R.pend = (R.pend || []).filter(p => p.key !== key);
      if (A.off > 0 || Bc.off > 0 || A.fin || Bc.fin || R.t < R.goT + 2) continue;
      const w = sg > 0 ? A : Bc,
        l = sg > 0 ? Bc : A;
      R.pend.push({
        key,
        w,
        l,
        t: R.t,
        sw: w.lastChg && R.t - w.lastChg.t < 6 ? w.lastChg.k : -1
      });
    }
  if (R.pend && R.pend.length) R.pend = R.pend.filter(p => { // an overtake counts once it holds for 1.2 s
    if (p.l.off > 0 || p.w.off > 0) return false;
    if (p.w.prog - p.l.prog < -4) return false;
    if (R.t - p.t < 1.2) return true;
    p.w.overtakes++;
    R.ovLog.push({
      i: p.w.i,
      sw: p.sw,
      w: p.w.k,
      l: p.l.k
    });
    pushFeed(R, 'Rd. ' + Math.max(1, p.w.laps + 1) + ' · ' + p.w.d.name + ' überholt ' + p.l.d.name + (p.sw >= 0 ? ' nach der Weiche ' + T[R.tr.P[p.sw].id].code + ' (Schiene ' + (p.sw + 1) + ')' : ' auf der anderen Spur'), 'ov');
    return false;
  });
  if (!cs.some(c => !c.fin) || (R.leadFinT != null && R.t - R.leadFinT > 25) || R.t - R.goT > 900) {
    R.phase = 'done';
    R.endT = R.t;
  }
}

function raceRanking(R) {
  const fin = R.order.slice(),
    rest = R.cars.filter(c => !c.fin).sort((a, b) => b.prog - a.prog);
  return fin.concat(rest);
}

/* live race in the panel */
const RACE = {
  R: null,
  lay: null,
  running: false,
  raf: 0,
  last: 0,
  acc: 0,
  bg: null,
  geo: null,
  lbT: 0,
  batch: false
};

function raceOpts() {
  return {
    n: +$('#rcCars').value,
    laps: +$('#rcLaps').value,
    grip: $('#rcGrip').value
  };
}

function raceBg() {
  const lay = RACE.lay,
    cv = $('#raceCv');
  if (!lay) {
    cv.width = 0;
    cv.height = 0;
    cv.style.height = '0px';
    RACE.bg = null;
    return;
  }
  const wrap = cv.parentElement,
    cssW = Math.max(280, wrap.clientWidth),
    dpr = window.devicePixelRatio || 1,
    bg = document.createElement('canvas');
  RACE.geo = renderPlan(bg, lay, {
    cssW,
    maxH: Math.max(280, window.innerHeight * 0.7),
    col: colors(),
    labels: false,
    dpr,
    W: lay.W,
    D: lay.D,
    box: false
  });
  RACE.geo.dpr = dpr;
  RACE.geo.cssW = cssW;
  RACE.bg = bg;
  cv.width = bg.width;
  cv.height = bg.height;
  cv.style.height = RACE.geo.cssH + 'px';
}

function raceSync(lay) {
  if (RACE.lay === lay && RACE.bg) {
    const w = $('#raceCv').parentElement.clientWidth;
    if (lay && w > 0 && Math.abs(RACE.geo.cssW - w) > 2) {
      raceBg();
      drawRace();
    }
    return;
  }
  stopRaceLoop();
  RACE.lay = lay;
  RACE.hot = null;
  RACE.R = lay ? newRace(lay, raceOpts()) : null;
  $('#raceRes').innerHTML = '';
  raceBg();
  drawRace();
  renderLeaderboard();
  updateRaceButtons();
  $('#raceMeta').textContent = lay ? (lay.pieces.some(p => T[p.id].kind === 'W') ? 'KI-Fahrer testen den aktuellen Bauplan. Überholen geht an den Weichen.' : 'Keine Weichen in diesem Plan: Überholen ist nur möglich, wenn jemand abfliegt.') : 'Erst eine Strecke erzeugen oder bauen.';
}

function updateRaceButtons() {
  const R = RACE.R,
    has = !!RACE.lay;
  $('#rcStart').disabled = !has || RACE.running || RACE.batch;
  $('#rcStart').textContent = R && R.phase !== 'done' && R.t > 0 ? 'Weiter' : 'Rennen starten';
  $('#rcPause').disabled = !RACE.running;
  $('#rcReset').disabled = !has || RACE.batch || !(R && R.t > 0);
  $('#rcBatch').disabled = !has || RACE.running || RACE.batch;
  const rb = $('#raceBtn');
  if (rb) rb.disabled = !current();
}

function stopRaceLoop() {
  RACE.running = false;
  cancelAnimationFrame(RACE.raf);
  updateRaceButtons();
}

function startRace() {
  if (!RACE.lay || RACE.batch) return;
  if (!RACE.R || RACE.R.phase === 'done') {
    RACE.R = newRace(RACE.lay, raceOpts());
    RACE.hot = null;
    $('#raceRes').innerHTML = '';
  } else if (RACE.R.t === 0) RACE.R = newRace(RACE.lay, raceOpts());
  RACE.running = true;
  RACE.last = performance.now();
  RACE.acc = 0;
  updateRaceButtons();
  RACE.raf = requestAnimationFrame(raceFrame);
}

function resetRace() {
  stopRaceLoop();
  RACE.hot = null;
  RACE.R = RACE.lay ? newRace(RACE.lay, raceOpts()) : null;
  $('#raceRes').innerHTML = '';
  drawRace();
  renderLeaderboard();
  updateRaceButtons();
}

function raceFrame(ts) {
  if (!RACE.running) return;
  const R = RACE.R,
    real = Math.min(0.4, Math.max(0, (ts - RACE.last) / 1000));
  RACE.last = ts;
  RACE.acc += real * (+$('#rcSpeed').value || 1);
  let n = 0;
  while (RACE.acc >= SIM.DT && n < 2000 && R.phase !== 'done') {
    raceStep(R, SIM.DT);
    RACE.acc -= SIM.DT;
    n++;
  }
  if (n >= 2000) RACE.acc = 0;
  drawRace();
  if (ts - RACE.lbT > 180 || R.phase === 'done') {
    renderLeaderboard();
    RACE.lbT = ts;
  }
  if (R.phase === 'done') {
    stopRaceLoop();
    renderRaceResults([R]);
    return;
  }
  RACE.raf = requestAnimationFrame(raceFrame);
}

function drawRace() {
  const cv = $('#raceCv');
  if (!RACE.bg || !cv.width) return;
  const g = cv.getContext('2d'),
    G = RACE.geo,
    R = RACE.R,
    dpr = G.dpr,
    sc = G.scale;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  g.drawImage(RACE.bg, 0, 0);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!R) return;
  const S = (x, y) => [G.ox + x * sc, G.pad + (G.D - y) * sc],
    col = colors();
  // crash marks
  g.strokeStyle = col.warn;
  g.lineWidth = 1.6;
  g.globalAlpha = 0.55;
  for (const x of R.crashLog) {
    const [px, py] = S(x.x, x.y);
    g.beginPath();
    g.moveTo(px - 4, py - 4);
    g.lineTo(px + 4, py + 4);
    g.moveTo(px + 4, py - 4);
    g.lineTo(px - 4, py + 4);
    g.stroke();
  }
  g.globalAlpha = 1;
  if (R.phase === 'done') drawHotspots(g, S, col, RACE.hot || [R]);
  const list = R.cars.map(c => {
    if (c.fin && c.fade <= 0) return null;
    let pose, alpha = c.fin ? c.fade : 1,
      elev = false;
    if (c.off > 0 && c.fly) {
      pose = {
        x: c.fly.x,
        y: c.fly.y,
        h: c.fly.h
      };
      alpha = 0.75;
    } else {
      pose = carPose(R, c);
      if (R.tr.lay.bridge) elev = elevationAt(scOf(R, c), R.tr.lay) > 0.3;
      if (c.slideV > 0) {
        const p = R.tr.P[c.i];
        pose.h += (T[p.id].kind === 'C' ? p.sign : 1) * c.slideV * (10 + 4 * Math.sin(R.t * 45));
      }
    }
    return {
      c,
      pose,
      alpha,
      elev
    };
  }).filter(Boolean).sort((a, b) => a.elev - b.elev);
  for (const it of list) drawCar(g, S, sc, it.c, it.pose, it.alpha, it.elev);
  if (R.phase === 'countdown' || R.t - R.goT < 0.9) drawLights(g, G, R);
}

function drawCar(g, S, sc, c, pose, alpha, elev) {
  const [x, y] = S(pose.x, pose.y), a = -pose.h * D2R, L = Math.max(10, SIM.CAR_L * sc), W = Math.max(5, SIM.CAR_W * sc);
  g.save();
  g.globalAlpha = alpha;
  g.translate(x, y);
  g.rotate(a);
  if (elev) {
    g.shadowColor = 'rgba(0,0,0,.5)';
    g.shadowBlur = 6;
    g.shadowOffsetX = 2;
    g.shadowOffsetY = 3;
  }
  g.beginPath();
  if (g.roundRect) g.roundRect(-L / 2, -W / 2, L, W, W * 0.38);
  else g.rect(-L / 2, -W / 2, L, W);
  g.fillStyle = c.d.color;
  g.fill();
  g.shadowColor = 'transparent';
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(0,0,0,.55)';
  g.stroke();
  g.fillStyle = 'rgba(15,20,28,.8)';
  g.fillRect(L * 0.02, -W * 0.3, L * 0.2, W * 0.6);
  g.restore();
  if (L >= 15) {
    g.save();
    g.globalAlpha = alpha;
    g.font = '700 ' + Math.round(Math.min(11, W * 1.1)) + 'px "IBM Plex Mono", ui-monospace, monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 2.5;
    g.strokeStyle = 'rgba(0,0,0,.65)';
    g.strokeText(String(c.k + 1), x, y + 0.5);
    g.fillStyle = '#fff';
    g.fillText(String(c.k + 1), x, y + 0.5);
    g.restore();
  }
  if (c.off > 0) {
    g.save();
    g.font = '700 12px "IBM Plex Mono", monospace';
    g.fillStyle = colors().warn;
    g.textAlign = 'center';
    g.fillText('!', x, y - W - 4);
    g.restore();
  }
}

function drawLights(g, G, R) {
  const w = 150,
    h = 34,
    x = G.ox + (G.cssW - 2 * G.ox) / 2 - w / 2,
    y = G.pad + 8;
  g.save();
  g.fillStyle = 'rgba(15,18,24,.88)';
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, 8);
  else g.rect(x, y, w, h);
  g.fill();
  const on = R.phase === 'countdown' ? Math.min(5, Math.floor(R.t / 0.7)) : 0;
  for (let k = 0; k < 5; k++) {
    g.beginPath();
    g.arc(x + 19 + k * 28, y + h / 2, 9, 0, Math.PI * 2);
    g.fillStyle = k < on ? '#ff2a2a' : '#3a3f47';
    g.fill();
  }
  if (R.phase !== 'countdown') {
    g.fillStyle = 'rgba(15,18,24,.88)';
    g.fillRect(x, y, w, h);
    g.fillStyle = '#5fe08f';
    g.font = '700 18px "Barlow Condensed", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('LOS!', x + w / 2, y + h / 2 + 1);
  }
  g.restore();
}

function hotspots(races) {
  const tr = races[0].tr,
    cnt = new Array(tr.n).fill(0);
  for (const R of races)
    for (const x of R.crashLog) cnt[x.i]++;
  // merge neighbouring pieces of the same bend into one spot
  const spots = [],
    seen = new Set();
  cnt.forEach((v, i) => {
    if (!v || seen.has(i)) return;
    const b = tr.inf[i].bend;
    let tot = 0,
      top = i;
    for (let k = 0; k < tr.n; k++) {
      if (k === i || (b >= 0 && tr.inf[k].bend === b)) {
        if (cnt[k]) {
          tot += cnt[k];
          seen.add(k);
          if (cnt[k] > cnt[top]) top = k;
        }
      }
    }
    spots.push({
      i: top,
      n: tot
    });
  });
  return spots.sort((a, b) => b.n - a.n);
}

function drawHotspots(g, S, col, races) {
  const tr = races[0].tr;
  for (const sp of hotspots(races).slice(0, 3)) {
    const p = tr.P[sp.i],
      out = T[p.id].kind === 'C' ? -p.sign : 1,
      q = pointOn(p, 0.5, out * (HW + 16)),
      [x, y] = S(q.x, q.y);
    g.beginPath();
    g.arc(x, y, 11, 0, Math.PI * 2);
    g.fillStyle = col.warn;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = col.room;
    g.stroke();
    g.fillStyle = '#fff';
    g.font = '700 11px "IBM Plex Mono", monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(sp.n), x, y + 0.5);
  }
}

function renderLeaderboard() {
  const R = RACE.R,
    lb = $('#raceLb'),
    feed = $('#raceFeed');
  if (!R) {
    lb.innerHTML = '';
    feed.innerHTML = '';
    return;
  }
  const rows = raceRanking(R),
    lead = rows[0],
    tot = R.tr.total;
  const gap = c => {
    if (c === lead) return R.phase === 'countdown' ? '–' : 'Führung';
    const ld = Math.floor((lead.prog - c.prog) / tot + 1e-9);
    if (c.fin && lead.fin && c.laps === lead.laps) return '+' + fmt(c.finT - lead.finT, 2);
    if (ld >= 1) return '+' + ld + ' Rd.';
    if (c.laps >= 0 && lead.cross[c.laps] != null && c.cross[c.laps] != null) return '+' + fmt(Math.max(0, c.cross[c.laps] - lead.cross[c.laps]), 2);
    return '–';
  };
  lb.innerHTML = '<tr><th>#</th><th>Fahrer</th><th>Rd.</th><th>Letzte</th><th>Beste</th><th>Abst.</th><th title="Abflüge">✕</th></tr>' + rows.map((c, k) =>
    `<tr class="${c.off>0?'off':''} ${c.fin?'fin':''}"><td class="num">${k+1}</td><td class="nm" title="${esc(c.d.desc)}"><span class="dot" style="background:${c.d.color}"></span>${esc(c.d.name)}</td><td class="rd">${c.fin?R.laps:Math.max(0,Math.min(R.laps,c.laps+1))}/${R.laps}</td><td>${fmtT(c.last)}</td><td>${fmtT(c.best)}</td><td>${c.off>0?'Abflug':gap(c)}</td><td>${c.crashes}</td></tr>`).join('');
  feed.innerHTML = R.feed.slice(0, 12).map(f => `<li class="${f.kind}">${esc(f.txt)}</li>`).join('') || '<li class="info">Bereit. Klicke auf „Rennen starten“.</li>';
  const best = R.cars.filter(c => c.best).sort((a, b) => a.best - b.best)[0];
  if (R.t > 0) $('#raceMeta').textContent = (R.phase === 'countdown' ? 'Start gleich …' : 'Rennzeit ' + fmt(Math.max(0, R.t - R.goT), 1) + ' s') + (best ? ' · schnellste Runde ' + fmt(best.best, 2) + ' s (' + best.d.name + ')' : '') + ' · Tempo ' + $('#rcSpeed').selectedOptions[0].text;
}

function switchBefore(tr, i) {
  for (let j = 0; j < 8; j++) {
    const k = ((i - j) % tr.n + tr.n) % tr.n;
    if (tr.inf[k].kind === 'W') return k;
  }
  return -1;
}

function spotReason(tr, i) {
  const n = tr.n,
    p = tr.P[i],
    ty = T[p.id];
  if (ty.cross) return 'Zusammenstoß auf der Kreuzung (beide Spuren kreuzen sich hier)';
  if (ty.kind !== 'C') return 'Spurwechsel bei hohem Tempo';
  let a = i;
  for (let k = 0; k < n && tr.inf[(a - 1 + n) % n].bend === tr.inf[i].bend; k++) a = (a - 1 + n) % n;
  let straight = 0,
    k = (a - 1 + n) % n;
  for (let g = 0; g < n && tr.inf[k].kind !== 'C'; g++) {
    straight += tr.inf[k].len;
    k = (k - 1 + n) % n;
  }
  const prev = tr.inf[k].kind === 'C' ? tr.P[k] : null;
  if (tr.lay.bridge) {
    const s0 = tr.P[a].s0,
      dz = elevationAt(s0 + 5, tr.lay) - elevationAt(s0 - 40, tr.lay);
    if (dz < -0.15) return 'Kurve direkt nach der Rampe abwärts (Schwung)';
    if (elevationAt(p.s0 + p.len / 2, tr.lay) > 0.5) return 'Kurve auf der Brücke';
  }
  if (straight >= 120) return 'Anbremsen nach ' + fmt(straight / 100, 1) + ' m Gerade';
  if (prev && prev.sign === p.sign && T[prev.id].r > ty.r) return 'Kurve zieht sich zu (enger als die davor)';
  if (prev && prev.sign !== p.sign && straight < 40) return 'schneller Richtungswechsel (Schikane)';
  return ty.r < 30 ? 'engste Kurve (Radius 1)' : 'Fahrfehler, keine besondere Gefahrenstelle';
}

function renderRaceResults(races) {
  const tr = races[0].tr,
    lay = tr.lay,
    one = races.length === 1,
    R0 = races[0];
  let carLaps = 0,
    crashes = 0,
    slides = 0,
    ov = 0,
    top = 0,
    laps = [],
    dist = 0,
    time = 0;
  const wins = {};
  for (const R of races) {
    crashes += R.crashLog.length;
    ov += R.ovLog.length;
    laps.push(...R.lapLog);
    for (const c of R.cars) {
      carLaps += Math.max(0, c.laps);
      slides += c.slides;
      top = Math.max(top, c.top);
    }
    const w = raceRanking(R)[0];
    if (w) wins[w.d.name] = (wins[w.d.name] || 0) + 1;
    const tl = R.lapLog.reduce((a, b) => a + b, 0);
    time += tl;
    dist += R.lapLog.length * tr.total;
  }
  const rate = carLaps ? crashes / carLaps : 0,
    avgLap = laps.length ? laps.reduce((a, b) => a + b, 0) / laps.length : null,
    bestLap = laps.length ? Math.min(...laps) : null;
  const avgV = time ? dist / time : 0;
  const verdict = rate < 0.03 ? ['ok', 'Flüssig', 'Kaum Abflüge, die Strecke lässt sich sauber fahren.'] : rate < 0.1 ? ['mid', 'Anspruchsvoll', 'Einzelne Stellen verlangen sauberes Bremsen.'] : ['bad', 'Abflug-Gefahr', 'Viele Abflüge: Hier wird es im echten Rennen hektisch.'];
  const spots = hotspots(races).slice(0, 3);
  const ovBy = new Map();
  for (const R of races)
    for (const x of R.ovLog) ovBy.set(x.sw, (ovBy.get(x.sw) || 0) + 1);
  const ovList = [...ovBy].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const lDiff = Math.abs((lay.laneL || 0) - (lay.laneR || 0));
  const tips = [];
  if (spots[0] && spots[0].n >= Math.max(2, races.length)) {
    const r = spotReason(tr, spots[0].i);
    if (/Gerade/.test(r)) tips.push('Vor Schiene ' + (spots[0].i + 1) + ' eine Gerade weniger oder eine weitere Kurve davor nimmt Tempo raus.');
    else if (/Spurwechsel/.test(r)) tips.push('Die Weiche bei Schiene ' + (spots[0].i + 1) + ' liegt dort, wo die Wagen am schnellsten sind. Eine Stelle kurz nach einer Kurve ist sicherer.');
    else if (/Rampe/.test(r)) tips.push('An Schiene ' + (spots[0].i + 1) + ' rollen die Wagen mit Schwung von der Rampe in die Kurve. Eine Gerade zwischen Rampe und Kurve entschärft die Stelle.');
    else if (T[tr.P[spots[0].i].id].id === 'c1') tips.push('Kurve 1/60° ist die engste Kurve. Wo Platz ist, sind zwei Kurven 2/30° flüssiger.');
    else tips.push('An Schiene ' + (spots[0].i + 1) + ' hilft ein längerer Anlauf in die Kurve oder ein weiterer Radius.');
  }
  if (!tr.hasSw) tips.push('Ohne Weichen bleibt die Reihenfolge fast immer wie am Start. Mit „Selbst bauen“ kannst du eine Weiche einsetzen.');
  else if (ov < races.length && rate < 0.08) tips.push('Trotz Weichen kaum Überholmanöver. Hinter einer Weiche braucht es eine Gerade, damit der Wagen auf der neuen Spur vorbeiziehen kann.');
  if (lDiff > 30 && !tr.hasSw) tips.push('Die rechte und linke Spur unterscheiden sich um ' + fmt(lDiff, 0) + ' cm pro Runde. Ohne Spurwechsel ist das unfair.');
  if ($('#rcGrip').value === 'low' && rate >= 0.1) tips.push('Mit Magnet-Wagen („Haftung hoch“) wird die Strecke deutlich entspannter.');
  let res = '';
  if (one) {
    const rows = raceRanking(R0),
      lead = rows[0];
    res = `<div class="box"><h3>Ergebnis</h3><ol>${rows.map(c=>`<li><b style="color:${c.d.color}">■</b> ${esc(c.d.name)} <span class="mono">${c.fin?(c===lead?fmt(c.finT-R0.goT,2)+' s':'+'+(c.laps===lead.laps?fmt(c.finT-lead.finT,2)+' s':(lead.laps-c.laps)+' Rd.')):(Math.max(0,c.laps)+' Rd., nicht im Ziel')}</span> · beste ${fmtT(c.best)} s · ${c.crashes} Abfl.</li>`).join('')}</ol></div>`;
  } else {
    res = `<div class="box"><h3>Siege in ${races.length} Rennen</h3><ol>${Object.entries(wins).sort((a,b)=>b[1]-a[1]).map(([n,w])=>`<li>${esc(n)} <span class="mono">${w}×</span></li>`).join('')}</ol><p>Jedes Rennen mit ${R0.cars.length} Fahrern über ${R0.laps} Runden.</p></div>`;
  }
  res += `<div class="box"><h3>Fazit${one?'':' aus '+races.length+' Rennen'}</h3><div class="big ${verdict[0]}">${verdict[1]}</div><p>${verdict[2]}</p>
    <p class="mono">${crashes} Abflüge in ${carLaps} Runden (${fmt(rate*100,1)} % pro Runde) · ${slides} Rutscher</p></div>`;
  res += `<div class="box"><h3>Tempo</h3><p class="mono">Runde Ø ${fmtT(avgLap)} s · schnellste ${fmtT(bestLap)} s</p>
    <p class="mono">Schnitt ${fmt(avgV/100,2)} m/s (im Maßstab ≈ ${fmt(scaleKmh(avgV),0)} km/h) · Spitze ${fmt(top/100,2)} m/s (≈ ${fmt(scaleKmh(top),0)} km/h)</p></div>`;
  res += `<div class="box"><h3>Gefährliche Stellen</h3>${spots.length?'<ol>'+spots.map(s=>`<li>Schiene ${s.i+1} · ${esc(pieceShort(tr.P[s.i]))}: <b>${s.n}</b> ${s.n>1?'Abflüge':'Abflug'}<br><span class="mono" style="color:var(--muted)">${esc(spotReason(tr,s.i))}</span></li>`).join('')+'</ol><p>Rote Kreise im Plan oben.</p>':'<p>Keine Abflüge. 👍</p>'}</div>`;
  res += `<div class="box"><h3>Überholen</h3><p class="mono">${ov} Überholmanöver${one?'':' insgesamt'}</p>${ovList.length?'<ul>'+ovList.map(([k,n])=>`<li>${k>=0?'nach Weiche '+T[tr.P[k].id].code+' (Schiene '+(k+1)+')':'auf getrennten Spuren, ohne Wechsel'}: ${n}×</li>`).join('')+'</ul>':''}
    <p>${esc(laneText(lay))}.</p></div>`;
  if (tips.length) res += `<div class="box"><h3>Tipps</h3><ul>${tips.map(t=>'<li>'+esc(t)+'</li>').join('')}</ul></div>`;
  $('#raceRes').innerHTML = '<div class="res">' + res + '</div>';
}

function runBatch() {
  if (!RACE.lay || RACE.batch) return;
  stopRaceLoop();
  RACE.batch = true;
  updateRaceButtons();
  const opt = Object.assign(raceOpts(), {
      headless: true
    }),
    N = 10,
    done = [];
  let R = newRace(RACE.lay, opt);
  const btn = $('#rcBatch'),
    lay = RACE.lay;
  const chunk = () => {
    if (RACE.lay !== lay) {
      RACE.batch = false;
      btn.textContent = 'Schnellanalyse (10 Rennen)';
      updateRaceButtons();
      return;
    }
    const t0 = performance.now();
    while (performance.now() - t0 < 30) {
      for (let k = 0; k < 400 && R.phase !== 'done'; k++) raceStep(R, SIM.DT);
      if (R.phase === 'done') {
        done.push(R);
        if (done.length >= N) break;
        R = newRace(lay, opt);
      }
    }
    btn.textContent = 'Analysiere … ' + done.length + '/' + N;
    if (done.length < N) {
      setTimeout(chunk, 0);
      return;
    }
    RACE.batch = false;
    btn.textContent = 'Schnellanalyse (10 Rennen)';
    RACE.R = done[done.length - 1];
    RACE.R.headless = false;
    RACE.R.feed = [{
      txt: 'Schnellanalyse fertig: ' + N + ' Rennen ausgewertet. Gezeigt wird das letzte Rennen.',
      kind: 'info'
    }];
    RACE.hot = done;
    renderRaceResults(done);
    drawRace();
    renderLeaderboard();
    updateRaceButtons();
  };
  setTimeout(chunk, 20);
}
