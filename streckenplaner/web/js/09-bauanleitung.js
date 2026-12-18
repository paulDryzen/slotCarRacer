"use strict";
/*
 * 09-bauanleitung.js
 *
 * Bauanleitung als HTML-Datei und als PDF (eigener kleiner PDF-Erzeuger, keine Bibliothek nötig).
 *
 * Teil des Carrera Streckenplaners. Die Dateien werden der Reihe nach als normale
 * <script>-Dateien geladen und teilen sich einen gemeinsamen Namensraum.
 */

/* ---------- downloads ---------- */
async function offerFile(filename, data, mime) {
  const cl = window.claude;
  if (cl && typeof cl.use === 'function') {
    if (!dlNs) {
      try {
        dlNs = await Promise.race([cl.use('downloads'), new Promise(r => setTimeout(() => r(null), 3000))]);
      } catch (e) {}
    }
    if (dlNs) {
      try {
        await dlNs.save({
          filename,
          data
        });
        return 'saved';
      } catch (e) {
        const c = e && e.code;
        if (c === 'declined') return 'declined';
        if (c === 'rate_limited') return 'busy';
        if (c === 'host_unavailable') return 'host';
      }
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([data], {
      type: mime
    }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return cl ? 'maybe' : 'saved';
  } catch (e) {
    return 'failed';
  }
}

function reportDownload(res, what) {
  if (res === 'saved') setAct(what + ' wurde heruntergeladen.', 'ok');
  else if (res === 'declined') setAct('Download abgebrochen.');
  else if (res === 'busy') setAct('Es ist schon ein Download-Dialog offen. Bitte kurz warten und erneut klicken.', true);
  else if (res === 'host') setAct('Diese App kann keine Dateien speichern. Öffne die Seite in einem Browser oder am Computer.', true);
  else if (res === 'maybe') setAct(what + ' wurde angeboten. Falls nichts passiert, öffne die HTML-Datei direkt im Browser.');
  else setAct('Herunterladen ist hier nicht möglich.', true);
}
const fileSlug = s => (s.normalize('NFKD').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 50)) || 'Layout';

function runInfo(r, nb) {
  const ty = T[r.id],
    buyTxt = nb ? ' Davon ' + (nb === r.n ? (r.n > 1 ? 'alle' : 'diese') : nb) + ' dazukaufen (im Plan rot).' : '';
  const res = runInfo0(r);
  res.note += buyTxt;
  res.buy = nb || 0;
  return res;
}

function runInfo0(r) {
  const ty = T[r.id];
  if (r.id === 'cu') return {
    title: 'Control Unit-Anschlussgerade (Start/Ziel)',
    note: 'Hier beginnst du. Lege die Schiene so, dass die Fahrtrichtung zum Plan passt, und schließe später die Control Unit hier an.'
  };
  if (r.id === 'cl') return { // Slotcar Manager
    title: 'Check Lane (Zwischenzeit)',
    note: 'Baut sich wie eine Standardgerade. Sie misst die Zwischenzeit, der Slotcar Manager zeigt daraus die Sektorzeiten.'
  };
  const title = r.n + ' × ' + ty.name + ' (' + ty.code + ')';
  let note = '';
  if (ty.kind === 'C') note = (r.sign > 0 ? 'Linkskurve' : 'Rechtskurve') + ' in Fahrtrichtung, zusammen ' + (r.n * ty.ang) + '°.';
  else if (r.id === 'wl') note = 'Spurwechsel von der rechten auf die linke Spur (in Fahrtrichtung).';
  else if (r.id === 'wr') note = 'Spurwechsel von der linken auf die rechte Spur (in Fahrtrichtung).';
  else if (r.id === 'dw') note = 'Spurwechsel in beide Richtungen.';
  else note = 'Zusammen ' + fmt(r.n * ty.len, r.n * ty.len % 1 ? 1 : 1) + ' cm gerade.';
  if (r.up) note += ' Erhöht verlegen: Rampe bzw. Brücke, Stützen unterbauen.';
  return {
    title,
    note
  };
}

function guideData(lay, name) {
  const runs = computeRuns(lay),
    N = lay.pieces.length;
  const ov = document.createElement('canvas');
  const buyS = buyMarks(lay.pieces);
  renderPlan(ov, lay, {
    cssW: 1500,
    col: EXPORT_COLORS,
    labels: false,
    dpr: 1,
    box: true,
    buy: buyS,
    markers: runs.map((r, i) => ({
      run: r,
      n: i + 1
    }))
  });
  const stepCv = runs.map(r => {
    const c = document.createElement('canvas');
    renderPlan(c, lay, {
      cssW: 640,
      col: EXPORT_COLORS,
      labels: false,
      dpr: 1,
      pad: 10,
      compact: true,
      buy: buyS,
      step: {
        from: r.from,
        to: r.to
      }
    });
    return c;
  });
  const need = TYPES.filter(t => lay.used[t.id] > 0),
    buys = buyList(lay.used);
  const upRuns = runs.map((r, i) => r.up ? i + 1 : 0).filter(Boolean);
  const date = new Date().toLocaleDateString('de-DE', {
    day: '2-digit',
    month: 'long',
    year: 'numeric'
  });
  const kv = [
    ['Außenmaße inkl. Randpuffer', fmt(lay.outer.w, 0) + ' × ' + fmt(lay.outer.d, 0) + ' cm'],
    ['Schienen allein', fmt(lay.trackOnly.w, 0) + ' × ' + fmt(lay.trackOnly.d, 0) + ' cm'],
    ['Geplante Fläche', roomText(lay.W, lay.D, lay.cut) + ' (Randpuffer ' + fmt(lay.buf, 1) + ' cm je Seite)'],
    ['Gesamtlänge', fmt(lay.total / 100, 2) + ' m (' + laneText(lay) + ')'],
    ['Teile', N + ' Schienen in ' + runs.length + ' Bauschritten'],
    ['Überführung', bridgesOf(lay).length ? bridgesOf(lay).length + (bridgesOf(lay).length > 1 ? ' Brücken' : ' Brücke') + ', Kreuzungswinkel ca. ' + bridgesOf(lay).map(b => fmt(b.angle, 0) + '°').join(', ') : 'keine, die Strecke liegt flach'],
    ['Schließfehler', fmt(lay.err, 1) + ' cm, Winkel ' + fmt(Math.abs(lay.eh || 0), 1) + '°'],
  ];
  if (buys.length) kv.push(['Zukauf nötig', buys.map(b => b.n + ' × ' + b.t.name + ' (Art.-Nr. ' + b.t.art + ')').join(', ')]);
  const tips = [
    'Baue in Fahrtrichtung, beginnend mit Schritt 1 an der Control Unit. „Links“ und „rechts“ gelten immer in Fahrtrichtung, die kleinen Pfeile im Plan zeigen sie.',
    'Gelb markiert ist in jedem Schritt das, was neu dazukommt. Dunkel ist bereits verbaut, hellgrau folgt noch.',
    lay.err > 0.2 ? 'Die Strecke schließt rechnerisch mit ' + fmt(lay.err, 1) + ' cm Abstand. Verteile das beim Zusammenstecken auf mehrere Verbindungen, die Steckverbinder haben genug Spiel.' : 'Die Strecke schließt rechnerisch exakt.',
    'Die Randstreifen gehören an die Außenseiten der Kurven. Im Plan sind sie rot-weiß eingezeichnet.',
  ];
  if (lay.pieces.some(p => T[p.id].cross)) tips.push('Die Kreuzung (X) tauscht die Spuren: Wer innen fährt, fährt danach außen. So sind beide Spuren über zwei Runden gleich lang.');
  if (lay.pieces.some(p => T[p.id].bank)) tips.push('Steilkurven sind nach außen überhöht. Sie haben denselben Grundriss wie die normalen Kurven gleicher Größe.');
  if (lay.bridge) tips.push('Schritte ' + upRuns.join(', ') + ' liegen erhöht. Plane je Seite etwa ' + fmt(lay.bridge.R, 0) + ' cm Rampe ein und setze die Stützen aus dem Set gleichmäßig steigend. Die Control Unit bleibt flach.');
  const spec = t => (t.kind === 'C' ? 'r ' + fmt(t.r) + ' cm · ' + t.ang + '°' + (t.bank ? ' · Steilkurve' : '') : specText(t)) + (t.art ? ' · Art.-Nr. ' + t.art : '');
  const buyOf = t => {
    const b = buys.find(x => x.t === t);
    return b ? b.n : 0;
  };
  const buyIn = r => {
    let k = 0;
    for (let j = r.from; j < r.to; j++)
      if (buyS.has(j)) k++;
    return k;
  };
  if (buys.length) tips.push('Rot markierte Schienen sind nicht in deiner Stückliste. Die musst du noch dazukaufen (siehe Teileliste).');
  return {
    runs,
    N,
    ov,
    stepCv,
    need,
    date,
    kv,
    tips,
    spec,
    buyOf,
    buys,
    buyIn
  };
}
const PLAN_CAPTION = 'Die Zahlen im Plan sind die Bauschritte. Raster 10 cm, dicke Linien alle 50 cm. Gestrichelt: Außenmaß der Strecke inklusive Randpuffer.';

function buildGuide(lay, name) {
  const gd = guideData(lay, name),
    {
      runs,
      N,
      need,
      date,
      kv,
      tips,
      spec,
      buyOf,
      buyIn
    } = gd;
  const ovImg = gd.ov.toDataURL('image/png');
  const steps = runs.map((r, i) => ({
    r,
    i,
    img: gd.stepCv[i].toDataURL('image/png')
  }));
  const css = `*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Segoe UI",system-ui,-apple-system,Roboto,sans-serif;color:#18212b;background:#eef1f3}
main{max-width:1100px;margin:0 auto;padding:28px 20px 48px}
header{border-bottom:3px solid #18212b;padding-bottom:12px;margin-bottom:22px}
h1{font-size:30px;line-height:1.1;margin:0 0 6px}h1 span{background:#f0b400;padding:0 8px;border-radius:4px;font-size:15px;vertical-align:middle;margin-left:6px}
.sub{color:#5a6673;margin:0}h2{font-size:15px;text-transform:uppercase;letter-spacing:.08em;margin:30px 0 10px}
.grid{display:grid;grid-template-columns:1.1fr 1fr;gap:20px}@media(max-width:760px){.grid{grid-template-columns:1fr}}
table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #d3d9df}td,th{padding:7px 10px;border-top:1px solid #e3e7eb;text-align:left;vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#5a6673;background:#f7f9fa}td.n{text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
code{font-family:Consolas,ui-monospace,monospace;background:#eef1f3;border:1px solid #d3d9df;border-radius:3px;padding:0 4px;font-size:13px}
.plan{background:#fff;border:1px solid #d3d9df;border-radius:8px;padding:8px}.plan img{width:100%;display:block}
.cap{font-size:13px;color:#5a6673;margin:6px 2px 0}ul.tips{margin:0;padding-left:20px}ul.tips li{margin:4px 0}
.steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}@media(max-width:760px){.steps{grid-template-columns:1fr}}
.step{background:#fff;border:1px solid #d3d9df;border-radius:8px;overflow:hidden;break-inside:avoid;page-break-inside:avoid}
.step .hd{display:flex;gap:10px;align-items:flex-start;padding:10px 12px}.num{flex:0 0 auto;width:34px;height:34px;border-radius:50%;background:#18212b;color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center;font-size:15px}
.step.up .num{background:#8a6a00}.t{font-weight:600}.nt{font-size:13px;color:#5a6673}.cnt{font-size:12px;color:#5a6673;padding:0 12px 10px}
.step img{width:100%;display:block;border-top:1px solid #e3e7eb}.buy{font-size:13px;font-weight:600;color:#c62828}.step.buy{border-color:#c62828}.step.buy .nt{color:#8e1f1f}
footer{margin-top:28px;font-size:13px;color:#5a6673}
@media print{body{background:#fff}main{padding:0}.steps{gap:10px}h2{break-after:avoid}.plan,.step{break-inside:avoid}@page{margin:12mm}}`;
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bauanleitung – ${esc(name)}</title><style>${css}</style></head><body><main>
<header><h1>Bauanleitung: ${esc(name)}<span>DIGITAL 124</span></h1><p class="sub">Carrera Mix 'n Race Volume 4 (20023632) · Maßstab 1:24 · erstellt am ${esc(date)}</p></header>
<div class="grid"><section><h2 style="margin-top:0">Eckdaten</h2><table>${kv.map(([k,v])=>`<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table></section>
<section><h2 style="margin-top:0">Benötigte Teile</h2><table><tr><th>Kürzel</th><th>Teil</th><th style="text-align:right">Anzahl</th></tr>${need.map(t=>`<tr><td><code>${esc(t.code)}</code></td><td>${esc(t.name)}<br><span class="nt">${esc(spec(t))}</span>${buyOf(t)?`<br><span class="buy">davon ${buyOf(t)} dazukaufen</span>`:''}</td><td class="n">${lay.used[t.id]}</td></tr>`).join('')}<tr><th colspan="2">Gesamt</th><td class="n">${N}</td></tr></table></section></div>
<h2>Übersichtsplan</h2><div class="plan"><img src="${ovImg}" alt="Übersichtsplan mit nummerierten Bauschritten"></div>
<p class="cap">${esc(PLAN_CAPTION)}</p>
<h2>Vor dem Bauen</h2><ul class="tips">${tips.map(t=>`<li>${esc(t)}</li>`).join('')}</ul>
<h2>Bauschritte</h2><div class="steps">${steps.map(({r,i,img})=>{const inf=runInfo(r,buyIn(r));return ` < div class = "step${r.up?' up':''}${inf.buy?' buy':''}" > < div class = "hd" > < div class = "num" > $ {
    i + 1
  } < /div><div><div class="t">${esc(inf.title)}</div > < div class = "nt" > $ {
    esc(inf.note)
  } < /div></div > < /div><div class="cnt">Danach verbaut: ${r.to} von ${N} Schienen</div > < img src = "${img}"
  alt = "Bauschritt ${i+1}" > < /div>`;}).join('')}</div >
    <
    footer > Tipp: Mit Strg + P(Mac: Cmd + P) druckst du die Anleitung oder speicherst sie als PDF.Erstellt mit dem Carrera Streckenplaner. < /footer> <
    /main></body > < /html>`;
}
/* Minimal PDF writer (A4, mm units): standard Type1 fonts, lines, shapes, JPEG images.
   Works offline, no library needed. */
function MiniPDF() {
  const K = 72 / 25.4,
    PWmm = 210,
    PHmm = 297,
    LH = 1.2;
  const pages = [];
  let cur = null;
  const images = [];
  let fam = 'helvetica',
    sty = 'normal',
    size = 10;
  const st = {
    fill: '0 0 0 rg',
    stroke: '0 0 0 RG',
    text: '0 0 0 rg',
    lw: 0.2
  };
  const FONTS = {
    'helvetica|normal': ['F1', 'Helvetica'],
    'helvetica|bold': ['F2', 'Helvetica-Bold'],
    'courier|normal': ['F3', 'Courier'],
    'courier|bold': ['F4', 'Courier-Bold']
  };
  const mctx = document.createElement('canvas').getContext('2d');
  const n = v => String(Math.round(v * 1000) / 1000);
  const X = x => n(x * K),
    Y = y => n((PHmm - y) * K);
  const col = (r, g, b, op) => n(r / 255) + ' ' + n(g / 255) + ' ' + n(b / 255) + ' ' + op;
  const fkey = () => (FONTS[fam + '|' + sty] || FONTS['helvetica|normal'])[0];

  function encStr(s) {
    let o = '';
    for (const ch of String(s)) {
      const c = ch.charCodeAt(0);
      if (c === 40 || c === 41 || c === 92) o += '\\' + ch;
      else if (c >= 32 && c <= 126) o += ch;
      else if (c >= 160 && c <= 255) o += '\\' + c.toString(8).padStart(3, '0');
    }
    return o;
  }

  function width(s, cs) {
    s = String(s);
    let w;
    if (fam === 'courier') w = 0.6 * size * s.length;
    else {
      mctx.font = (sty === 'bold' ? 'bold ' : '') + '100px Arial, Helvetica, sans-serif';
      w = mctx.measureText(s).width / 100 * size;
    }
    return w / K + (cs || 0) * s.length;
  }

  function paintOp(style) {
    return style === 'F' ? 'f' : (style === 'FD' || style === 'DF') ? 'B' : 'S';
  }

  function addPage() {
    cur = [];
    pages.push(cur);
  }
  addPage();
  const bez = 0.5523;
  return {
    setFont(f, s) {
      fam = f;
      sty = s || 'normal';
    },
    setFontSize(s) {
      size = s;
    },
    setTextColor(r, g, b) {
      st.text = col(r, g, b, 'rg');
    },
    setFillColor(r, g, b) {
      st.fill = col(r, g, b, 'rg');
    },
    setDrawColor(r, g, b) {
      st.stroke = col(r, g, b, 'RG');
    },
    setLineWidth(w) {
      st.lw = w;
    },
    getTextWidth(s) {
      return width(s);
    },
    splitTextToSize(text, maxW) {
      const out = [];
      for (const para of String(text).split('\n')) {
        let line = '';
        for (const word of para.split(/\s+/).filter(Boolean)) {
          const test = line ? line + ' ' + word : word;
          if (!line || width(test) <= maxW) {
            line = test;
            continue;
          }
          out.push(line);
          line = word;
        }
        out.push(line);
      }
      return out;
    },
    text(t, x, y, o) {
      o = o || {};
      const lines = Array.isArray(t) ? t : [t],
        lh = size * LH / K,
        cs = o.charSpace || 0;
      lines.forEach((ln, i) => {
        const w = width(ln, cs);
        const ax = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
        cur.push('BT /' + fkey() + ' ' + n(size) + ' Tf ' + st.text + ' ' + n(cs * K) + ' Tc ' + X(ax) + ' ' + Y(y + i * lh) + ' Td (' + encStr(ln) + ') Tj ET');
      });
    },
    line(x1, y1, x2, y2) {
      cur.push(st.stroke + ' ' + n(st.lw * K) + ' w ' + X(x1) + ' ' + Y(y1) + ' m ' + X(x2) + ' ' + Y(y2) + ' l S');
    },
    rect(x, y, w, h, style) {
      cur.push(st.fill + ' ' + st.stroke + ' ' + n(st.lw * K) + ' w ' + X(x) + ' ' + Y(y + h) + ' ' + n(w * K) + ' ' + n(h * K) + ' re ' + paintOp(style));
    },
    roundedRect(x, y, w, h, r, _ry, style) {
      const k = r * bez,
        P = (a, b) => X(a) + ' ' + Y(b);
      cur.push(st.fill + ' ' + st.stroke + ' ' + n(st.lw * K) + ' w ' + P(x + r, y) + ' m ' + P(x + w - r, y) + ' l ' + P(x + w - r + k, y) + ' ' + P(x + w, y + r - k) + ' ' + P(x + w, y + r) + ' c ' +
        P(x + w, y + h - r) + ' l ' + P(x + w, y + h - r + k) + ' ' + P(x + w - r + k, y + h) + ' ' + P(x + w - r, y + h) + ' c ' + P(x + r, y + h) + ' l ' + P(x + r - k, y + h) + ' ' + P(x, y + h - r + k) + ' ' + P(x, y + h - r) + ' c ' +
        P(x, y + r) + ' l ' + P(x, y + r - k) + ' ' + P(x + r - k, y) + ' ' + P(x + r, y) + ' c h ' + paintOp(style));
    },
    circle(cx, cy, r, style) {
      const k = r * bez,
        P = (a, b) => X(a) + ' ' + Y(b);
      cur.push(st.fill + ' ' + st.stroke + ' ' + n(st.lw * K) + ' w ' + P(cx + r, cy) + ' m ' + P(cx + r, cy + k) + ' ' + P(cx + k, cy + r) + ' ' + P(cx, cy + r) + ' c ' +
        P(cx - k, cy + r) + ' ' + P(cx - r, cy + k) + ' ' + P(cx - r, cy) + ' c ' + P(cx - r, cy - k) + ' ' + P(cx - k, cy - r) + ' ' + P(cx, cy - r) + ' c ' +
        P(cx + k, cy - r) + ' ' + P(cx + r, cy - k) + ' ' + P(cx + r, cy) + ' c h ' + paintOp(style));
    },
    addImage(img, x, y, w, h) {
      const b64 = img.url.slice(img.url.indexOf(',') + 1),
        bin = atob(b64),
        bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      images.push({
        bytes,
        w: img.w,
        h: img.h
      });
      cur.push('q ' + n(w * K) + ' 0 0 ' + n(h * K) + ' ' + X(x) + ' ' + Y(y + h) + ' cm /Im' + (images.length - 1) + ' Do Q');
    },
    addPage,
    getNumberOfPages() {
      return pages.length;
    },
    setPage(p) {
      cur = pages[p - 1];
    },
    output() {
      const te = new TextEncoder(),
        chunks = [],
        offs = [];
      let len = 0;
      const push = b => {
        if (typeof b === 'string') b = te.encode(b);
        chunks.push(b);
        len += b.length;
      };
      const obj = (num, dict, stream) => {
        offs[num] = len;
        push(num + ' 0 obj\n' + dict + '\n');
        if (stream) {
          push('stream\n');
          push(stream);
          push('\nendstream\n');
        }
        push('endobj\n');
      };
      push('%PDF-1.4\n');
      push(new Uint8Array([37, 226, 227, 207, 211, 10]));
      const fontIds = {};
      let id = 3;
      for (const k in FONTS) {
        fontIds[FONTS[k][0]] = id++;
      }
      const imgId0 = id;
      id += images.length;
      const pageIds = [],
        contentIds = [];
      pages.forEach(() => {
        contentIds.push(id++);
        pageIds.push(id++);
      });
      obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
      obj(2, '<< /Type /Pages /Kids [' + pageIds.map(p => p + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>');
      for (const k in FONTS) obj(fontIds[FONTS[k][0]], '<< /Type /Font /Subtype /Type1 /BaseFont /' + FONTS[k][1] + ' /Encoding /WinAnsiEncoding >>');
      images.forEach((im, i) => obj(imgId0 + i, '<< /Type /XObject /Subtype /Image /Width ' + im.w + ' /Height ' + im.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bytes.length + ' >>', im.bytes));
      const fontRes = '/Font << ' + Object.keys(fontIds).map(k => '/' + k + ' ' + fontIds[k] + ' 0 R').join(' ') + ' >>';
      const xres = images.length ? ' /XObject << ' + images.map((_, i) => '/Im' + i + ' ' + (imgId0 + i) + ' 0 R').join(' ') + ' >>' : '';
      pages.forEach((pg, i) => {
        const body = te.encode(pg.join('\n'));
        obj(contentIds[i], '<< /Length ' + body.length + ' >>', body);
        obj(pageIds[i], '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + n(PWmm * K) + ' ' + n(PHmm * K) + '] /Resources << ' + fontRes + xres + ' >> /Contents ' + contentIds[i] + ' 0 R >>');
      });
      const xref = len,
        total = id;
      let x = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
      for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
      push(x + 'trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
      const out = new Uint8Array(len);
      let p = 0;
      for (const c of chunks) {
        out.set(c, p);
        p += c.length;
      }
      return out.buffer;
    }
  };
}
// standard PDF fonts only know Latin-1: map typographic characters, drop the rest
const pdfT = s => String(s).replace(/[„“”]/g, '"').replace(/[‚‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...').replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, '');

function toJpeg(c, q) {
  const o = document.createElement('canvas');
  o.width = c.width;
  o.height = c.height;
  const g = o.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, o.width, o.height);
  g.drawImage(c, 0, 0);
  return {
    url: o.toDataURL('image/jpeg', q || 0.88),
    w: o.width,
    h: o.height
  };
}

function buildGuidePdf(lay, name) {
  const gd = guideData(lay, name),
    {
      runs,
      N,
      need,
      date,
      kv,
      tips,
      spec,
      buyOf,
      buyIn
    } = gd;
  const doc = MiniPDF();
  const RED = [198, 40, 40];
  const PW = 210,
    PH = 297,
    M = 14,
    CW = PW - 2 * M,
    BOTTOM = PH - 14;
  const INK = [24, 33, 43],
    MUTE = [90, 102, 115],
    ACC = [240, 180, 0],
    LINE = [211, 217, 223],
    UP = [138, 106, 0];
  const tc = c => doc.setTextColor(c[0], c[1], c[2]);
  const font = (st, sz) => {
    doc.setFont('helvetica', st);
    doc.setFontSize(sz);
  };
  const split = (t, w) => doc.splitTextToSize(pdfT(t), w);
  let y = M;
  const ensure = h => {
    if (y + h > BOTTOM) {
      doc.addPage();
      y = M;
    }
  };
  const h2 = (t, x, yy) => {
    font('bold', 9.5);
    tc(INK);
    doc.text(pdfT(t.toUpperCase()), x, yy, {
      charSpace: 0.35
    });
  };
  // title block
  doc.setFillColor(ACC[0], ACC[1], ACC[2]);
  doc.roundedRect(PW - M - 27, M - 1, 27, 7, 1.2, 1.2, 'F');
  font('bold', 8.5);
  tc(INK);
  doc.text('DIGITAL 124', PW - M - 13.5, M + 3.6, {
    align: 'center'
  });
  font('bold', 19);
  const tl = split('Bauanleitung: ' + name, CW - 32);
  doc.text(tl, M, y + 5);
  y += 5 + (tl.length - 1) * 7.4 + 5.5;
  font('normal', 9.5);
  tc(MUTE);
  doc.text(pdfT("Carrera Mix 'n Race Volume 4 (20023632) · Maßstab 1:24 · erstellt am " + date), M, y);
  y += 4;
  doc.setDrawColor(INK[0], INK[1], INK[2]);
  doc.setLineWidth(0.7);
  doc.line(M, y, PW - M, y);
  y += 8;
  // facts (left) and parts (right)
  const colW = (CW - 8) / 2,
    xR = M + colW + 8;
  let yL = y,
    yR = y;
  h2('Eckdaten', M, yL);
  yL += 4;
  doc.setLineWidth(0.2);
  doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
  for (const [k, v] of kv) {
    font('bold', 7);
    tc(MUTE);
    doc.text(pdfT(k.toUpperCase()), M, yL + 3.4, {
      charSpace: 0.2
    });
    font('normal', 9.5);
    tc(INK);
    const vl = split(v, colW);
    doc.text(vl, M, yL + 7.6);
    yL += 7.6 + (vl.length - 1) * 4.2 + 2.6;
    doc.line(M, yL, M + colW, yL);
  }
  h2('Benötigte Teile', xR, yR);
  yR += 4;
  for (const t of need) {
    font('bold', 8.5);
    tc(INK);
    doc.setFont('courier', 'bold');
    doc.text(pdfT(t.code), xR, yR + 4.6);
    font('normal', 9.5);
    doc.text(pdfT(t.name), xR + 13, yR + 4.6);
    font('normal', 7.5);
    tc(MUTE);
    doc.text(pdfT(spec(t)), xR + 13, yR + 8.2);
    font('bold', 10.5);
    tc(INK);
    doc.text(String(lay.used[t.id]), xR + colW, yR + 5, {
      align: 'right'
    });
    if (buyOf(t)) {
      font('bold', 7.5);
      tc(RED);
      doc.text(pdfT('davon ' + buyOf(t) + ' dazukaufen'), xR + 13, yR + 11.6);
      yR += 3.4;
    }
    yR += 10.4;
    doc.line(xR, yR, xR + colW, yR);
  }
  font('bold', 9.5);
  tc(INK);
  doc.text('Gesamt', xR, yR + 4.8);
  doc.text(String(N), xR + colW, yR + 4.8, {
    align: 'right'
  });
  yR += 7;
  y = Math.max(yL, yR) + 8;
  // overview plan
  const ovJ = toJpeg(gd.ov, 0.9);
  let iw = CW,
    ih = iw * ovJ.h / ovJ.w;
  if (ih > 160) {
    ih = 160;
    iw = ih * ovJ.w / ovJ.h;
  }
  ensure(ih + 18);
  h2('Übersichtsplan', M, y);
  y += 3;
  doc.addImage(ovJ, M + (CW - iw) / 2, y, iw, ih);
  doc.setDrawColor(LINE[0], LINE[1], LINE[2]);
  doc.rect(M + (CW - iw) / 2, y, iw, ih);
  y += ih + 4.5;
  font('normal', 8);
  tc(MUTE);
  const cl = split(PLAN_CAPTION, CW);
  doc.text(cl, M, y);
  y += cl.length * 3.6 + 6;
  // tips
  ensure(22);
  h2('Vor dem Bauen', M, y);
  y += 5.5;
  font('normal', 9.5);
  for (const t of tips) {
    const tl2 = split(t, CW - 5);
    ensure(tl2.length * 4.3 + 2);
    doc.setFillColor(INK[0], INK[1], INK[2]);
    doc.circle(M + 1.2, y - 1.2, 0.7, 'F');
    tc(INK);
    doc.text(tl2, M + 5, y);
    y += tl2.length * 4.3 + 2;
  }
  // steps: two cards per row
  doc.addPage();
  y = M;
  h2('Bauschritte', M, y);
  y += 5;
  const gap = 6,
    cw = (CW - gap) / 2;
  const cards = runs.map((r, i) => {
    const inf = runInfo(r, buyIn(r));
    font('bold', 9.5);
    const tl3 = split(inf.title, cw - 15);
    font('normal', 8.3);
    const nl = split(inf.note, cw - 15);
    const img = toJpeg(gd.stepCv[i], 0.85),
      imgH = (cw - 1) * img.h / img.w;
    const headH = Math.max(12, 4 + tl3.length * 4.1 + nl.length * 3.6 + 4.6);
    return {
      r,
      i,
      tl: tl3,
      nl,
      img,
      imgH,
      headH,
      h: headH + imgH + 1.5,
      buy: inf.buy
    };
  });
  for (let k = 0; k < cards.length; k += 2) {
    const row = cards.slice(k, k + 2),
      rh = Math.max(...row.map(c => c.h));
    ensure(rh);
    row.forEach((c, j) => {
      const x = M + j * (cw + gap);
      const bc = c.buy ? RED : LINE;
      doc.setDrawColor(bc[0], bc[1], bc[2]);
      doc.setLineWidth(c.buy ? 0.5 : 0.25);
      doc.roundedRect(x, y, cw, rh, 1.6, 1.6, 'S');
      const col = c.r.up ? UP : INK;
      doc.setFillColor(col[0], col[1], col[2]);
      doc.circle(x + 6, y + 6.4, 3.8, 'F');
      font('bold', 9);
      doc.setTextColor(255, 255, 255);
      doc.text(String(c.i + 1), x + 6, y + 7.6, {
        align: 'center'
      });
      let ty = y + 5.6;
      font('bold', 9.5);
      tc(INK);
      doc.text(c.tl, x + 12, ty);
      ty += c.tl.length * 4.1;
      font('normal', 8.3);
      tc(MUTE);
      doc.text(c.nl, x + 12, ty);
      ty += c.nl.length * 3.6;
      font('normal', 7.3);
      doc.text(pdfT('Danach verbaut: ' + c.r.to + ' von ' + N + ' Schienen'), x + 12, ty + 0.6);
      doc.addImage(c.img, x + 0.5, y + c.headH, cw - 1, c.imgH);
    });
    y += rh + gap;
  }
  // footer
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    font('normal', 7.5);
    tc(MUTE);
    doc.text(pdfT(name + ' · Carrera Streckenplaner'), M, PH - 7);
    doc.text('Seite ' + p + ' von ' + pages, PW - M, PH - 7, {
      align: 'right'
    });
  }
  return doc.output('arraybuffer');
}
async function downloadGuide(lay, name, format) {
  if (!lay) return;
  name = (name || defaultName(lay)).slice(0, 60);
  const base = 'Bauanleitung-' + fileSlug(name);
  if (format === 'pdf') {
    setAct('PDF wird erstellt …');
    await new Promise(r => setTimeout(r, 20));
    let buf;
    try {
      buf = buildGuidePdf(lay, name);
    } catch (e) {
      console.error(e);
      setAct('Das PDF konnte nicht erstellt werden. Versuche es als HTML.', true);
      return;
    }
    reportDownload(await offerFile(base + '.pdf', buf, 'application/pdf'), 'Die Bauanleitung (PDF)');
    return;
  }
  setAct('Bauanleitung wird erstellt …');
  let html;
  try {
    html = buildGuide(lay, name);
  } catch (e) {
    setAct('Die Bauanleitung konnte nicht erstellt werden.', true);
    return;
  }
  reportDownload(await offerFile(base + '.html', html, 'text/html'), 'Die Bauanleitung (HTML)');
}
async function exportAll() {
  if (!store.items.length) {
    setAct('Es sind noch keine Layouts gespeichert.', true);
    return;
  }
  const data = JSON.stringify({
    app: 'carrera-streckenplaner',
    version: 1,
    exported: new Date().toISOString(),
    layouts: store.items.map(i => Object.assign({}, i))
  }, null, 1);
  const res = await offerFile('carrera-layouts-' + new Date().toISOString().slice(0, 10) + '.json', data, 'application/json');
  reportDownload(res, 'Die Layout-Datei');
}
async function importFile(file) {
  if (!store.ready) {
    setAct('Der Speicher ist noch nicht bereit.', true);
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (e) {
    setAct('Die Datei ist kein gültiger Layout-Export (JSON).', true);
    return;
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.layouts) ? parsed.layouts : [];
  let added = 0,
    skipped = 0;
  for (const raw of list) {
    const lay = deserialize(raw);
    if (!lay || store.items.some(i => i.sig === lay.sig)) {
      skipped++;
      continue;
    }
    const id = 'l' + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36) + added;
    const rec = serialize(lay, lay.savedName, id);
    rec.createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : rec.createdAt;
    try {
      if (store.kind === 'db') {
        const body = Object.assign({}, rec);
        delete body.id;
        await store.col.doc(id).set(body);
      } else store.items.push(rec);
      added++;
    } catch (e) {
      skipped++;
    }
  }
  if (store.kind === 'local') {
    if (!persistLocal()) store.memOnly = true;
    renderSaved();
  }
  updateActions();
  setAct(added + ' Layout' + (added === 1 ? '' : 's') + ' importiert' + (skipped ? ', ' + skipped + ' übersprungen (doppelt oder ungültig)' : '') + '.', added ? 'ok' : true);
}
