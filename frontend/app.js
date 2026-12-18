"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const secs = (ms, digits = 3) => (ms == null ? "–" : (ms / 1000).toFixed(digits).replace(".", ","));
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const carName = (c) => `${c.brand} ${c.name}`.trim();
const picture = (car, className) => car?.image_url
  ? `<img class="${className}" src="${esc(car.image_url)}" alt="${esc(carName(car))}">`
  : `<span class="${className}"></span>`;
const values = (speed, brake) => `<span class="values">
  <span class="value" title="Speed"><small>Spd</small><b>${speed ?? "–"}</b></span>
  <span class="value" title="Bremse"><small>Br</small><b>${brake ?? "–"}</b></span></span>`;
const options = (list, selected, label, empty) =>
  (empty ? `<option value="">${empty}</option>` : "") +
  list.map((x) => `<option value="${x.id}" ${x.id === selected ? "selected" : ""}>${esc(label(x))}</option>`).join("");

let state = null;
let received = 0;
let tab = "race";
const cache = {};

/* Only touch the DOM when the markup changed, so open dropdowns and clicks survive. */
function paint(element, html) {
  if (cache[element.id] !== html) {
    cache[element.id] = html;
    element.innerHTML = html;
  }
}

function toast(message) {
  const div = document.createElement("div");
  div.textContent = message;
  $("#toast").append(div);
  setTimeout(() => div.remove(), 5000);
}

async function api(path, method = "POST", body) {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join(", ") : data.detail;
    toast(detail || `Fehler ${res.status}`);
    throw new Error(detail);
  }
  return data;
}

/* ---------- events ---------- */

function announce(e) {
  camera.event(e);
  switch (e.kind) {
    case "calibration_next": return speech.say(`Messung fertig. Jetzt Regler ${e.controller}: ${e.car}.`);
    case "calibration_end": return speech.say("Kalibrierung abgeschlossen.");
    case "calibration_saved": return loadSuggestion();
    case "commentary_changed": return speech.load();
    case "error": return toast(e.message);
    default: return commentator.event(e);
  }
}

/* ---------- start lights ---------- */

function renderLights() {
  const s = state;
  const box = $("#lights");
  const starting = ["arming", "countdown"].includes(s.phase);
  const jumped = s.phase === "false_start";
  const stopped = s.paused || (s.calib && ![0, 7].includes(s.lights));
  box.hidden = !(starting || jumped || stopped || s.lights >= 8);
  $("button", box).hidden = !jumped;
  if (box.hidden) return;
  /* CU values: 1 = all on (waiting), 2..6 = 1..5 lights, 8+ = false start */
  const on = s.lights === 1 || s.lights >= 8 ? 5 : s.lights >= 2 && s.lights <= 6 ? s.lights - 1 : 0;
  box.querySelectorAll("i").forEach((lamp, i) => lamp.classList.toggle("on", i < on));
  $("p", box).textContent = jumped ? `FEHLSTART – neuer Start in ${s.restart_in} s`
    : s.lights >= 8 ? "FEHLSTART" : starting ? "Start läuft …" : "Bahn angehalten";
}

/* ---------- race tab ---------- */

function renderSetup() {
  const { setup, drivers, cars, tracks, record, sent } = state;
  paint($("#race-options"), `
    <label>Strecke<select data-setup="track_id">${options(tracks, setup.track_id, (t) => t.name)}</select></label>
    <label>Modus<select data-setup="mode">
      <option value="laps" ${setup.mode === "laps" ? "selected" : ""}>Rundenrennen</option>
      <option value="time" ${setup.mode === "time" ? "selected" : ""}>Zeitrennen</option>
      <option value="forgive" ${setup.mode === "forgive" ? "selected" : ""}>Ich bin zu blöd zum Fahren</option></select></label>
    <label>${setup.mode !== "time" ? "Runden" : "Sekunden"}
      <input type="number" min="1" max="36000" value="${setup.target}" data-setup="target"></label>
    <label>Unfall ab × Schnitt
      <input type="number" min="1.1" max="5" step="0.1" value="${setup.timeout_factor}" data-setup="timeout_factor"></label>
    <label class="check"><input type="checkbox" data-setup="fuel_enabled" ${setup.fuel_enabled ? "checked" : ""}> Tanken</label>
    <div><div class="muted">Streckenrekord</div><strong class="mono">${
      record ? `${secs(record.ms)} s · ${esc(record.driver)} · ${esc(record.car)}` : "noch keiner"}</strong></div>`);

  const track = tracks.find((t) => t.id === setup.track_id);
  const preview = $("#track-preview");
  preview.hidden = !track?.layout_id;
  if (track?.layout_id) paint(preview, `
    <img src="/api/layouts/${track.layout_id}/thumb" alt="Plan der Strecke ${esc(track.name)}">
    <figcaption><b>${esc(track.name)}</b><span class="muted mono">${track.length_meters ? `${track.length_meters.toFixed(2).replace(".", ",")} m` : ""}</span>
      <button class="link" data-tab-go="tracks">Im Streckenbrowser</button></figcaption>`);

  paint($("#slots"), setup.slots.map((slot, i) => {
    const fixed = cars.find((c) => c.controller === slot.controller);
    const car = fixed ?? cars.find((c) => c.id === slot.car_id);
    const driver = drivers.find((d) => d.id === slot.driver_id);
    const out = sent[slot.controller];
    const synced = car && out && out.speed === car.default_speed && out.brake === car.default_brake;
    const hint = synced ? "An die Bahn gesendet" : "Noch nicht gesendet, passiert beim Rennstart";
    return `<div class="slot ${slot.enabled ? "" : "off"}">
      <label class="check"><input type="checkbox" data-slot="${i}" data-key="enabled" ${slot.enabled ? "checked" : ""}>
        <span><span class="swatch" style="background:${esc(car?.color ?? "#999999")}"></span>R${slot.controller}</span></label>
      <select data-slot="${i}" data-key="driver_id" aria-label="Fahrer Regler ${slot.controller}">${options(drivers, slot.driver_id, (d) => d.name, "Gast")}</select>
      ${fixed ? `<span class="fixed-car" title="Fest an Regler ${slot.controller}. Ändern unter Autos → Regler-Belegung.">${esc(carName(fixed))}</span>`
        : `<select data-slot="${i}" data-key="car_id" aria-label="Auto Regler ${slot.controller}">${options(cars.filter((c) => !c.controller), slot.car_id, carName, "– Auto wählen –")}</select>`}
      ${picture(car, "thumb")}
      ${values(car?.default_speed, car?.default_brake)}
      <span class="${synced ? "muted" : "warn"}" title="${hint}" aria-label="${hint}">${!car || !slot.enabled ? "" : synced ? "✓" : "●"}</span>
    </div>`;
  }).join(""));
  paint($("#race-all-cars"), allCarsForm());
}

/* one set of values for every car, or the speeds from the last calibration */
function allCarsForm() {
  const { cars, tracks, setup } = state;
  const same = (key) => (cars.length && cars.every((c) => c[key] === cars[0][key]) ? cars[0][key] : "");
  const field = (key, label) => `<label>${label}<input type="number" name="${key}" min="1" max="15" value="${same(key)}" placeholder="–"></label>`;
  const track = tracks.find((t) => t.id === setup.track_id);
  return `<form class="all-cars" data-all-cars>
    <strong>Alle ${cars.length} Autos</strong>
    ${field("default_speed", "Speed")}${field("default_brake", "Bremse")}${field("default_fuel", "Tank")}
    <button>Auf alle übertragen</button>
    <button type="button" data-act="apply-calibration" ${track ? "" : "disabled"}
      title="Speed-Werte aus der letzten Kalibrierung auf ${esc(track?.name ?? "dieser Strecke")}">Kalibrierung übernehmen</button>
  </form>`;
}

const code = (name) => name.replace(/\s+/g, "").slice(0, 3).toUpperCase();
/* black or white text, whichever reads better on the driver colour */
const ink = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? "#000" : "#fff";
};
const gapText = (ms, laps) => (laps ? `+${laps} Rd` : ms == null ? "–" : `+${secs(ms, 2)}`);
const rows = new Map(); // controller -> {li, position, trend, until, laps}

function setCell(cell, text, className) {
  if (cell.textContent !== text) cell.textContent = text;
  if (className !== undefined && cell.className !== className) cell.className = className;
}

function makeRow() {
  const li = document.createElement("li");
  li.className = "tower-row";
  li.innerHTML = `<span class="posbox"></span>
    <span class="who"><img alt="" hidden><b></b><small></small><span data-mini></span><span class="fuel"><i></i></span></span>
    <span data-values></span><span class="num"></span><span class="num wide"></span>
    <span class="num muted" data-running></span><span class="secs"></span><span class="num"></span><span class="num wide"></span><span class="num"></span>`;
  return li;
}

/* rows are kept and moved, not rebuilt, so overtakes can be animated */
function renderTower(race, done) {
  const tower = $("#tower");
  const best = Math.min(...race.entries.map((e) => e.best ?? Infinity));
  const before = new Map([...rows].map(([key, row]) => [key, row.li.getBoundingClientRect().top]));

  for (const [key, row] of rows) {
    if (!race.entries.some((e) => e.controller === key)) {
      row.li.remove();
      rows.delete(key);
    }
  }

  race.entries.forEach((e, i) => {
    let row = rows.get(e.controller);
    if (!row) {
      row = { li: makeRow(), position: i, trend: "", until: 0, laps: 0 };
      rows.set(e.controller, row);
    }
    if (row.position !== i) {
      row.trend = i < row.position ? "up" : "down";
      row.until = Date.now() + 6000;
      row.position = i;
    }
    if (Date.now() > row.until) row.trend = "";
    const li = row.li;
    if (tower.children[i] !== li) tower.insertBefore(li, tower.children[i] ?? null);
    li.classList.toggle("crashed", e.crash);

    const [pos, who, vals, gap, interval, running, sectors, last, fastest, laps] = li.children;
    setCell(pos, String(i + 1));
    pos.style.background = e.color;
    pos.style.color = ink(e.color);
    const [photo, name, detail, mini, fuel] = who.children;
    const src = state.cars.find((c) => c.id === e.car_id)?.image_url ?? "";
    if (photo.getAttribute("src") !== src) photo.setAttribute("src", src);
    photo.hidden = !src;
    const arrow = row.trend === "up" ? "▲" : row.trend === "down" ? "▼" : "";
    const title = `${esc(e.name)}<span class="trend ${row.trend}">${arrow}</span>`;
    if (name.dataset.html !== title) name.innerHTML = name.dataset.html = title;
    setCell(detail, `R${e.controller} · ${e.car}${e.crash_count ? ` · ${e.crash_count}× Abflug` : ""}${e.in_pit ? " · BOX" : ""}${e.finished ? " · im Ziel" : ""}`);
    const badge = values(e.speed, e.brake);
    for (const holder of [vals, mini]) {
      if (holder.dataset.html !== badge) holder.innerHTML = holder.dataset.html = badge;
    }
    fuel.hidden = !race.fuel_enabled;
    fuel.classList.toggle("low", e.fuel_level <= 3);
    fuel.firstElementChild.style.width = `${(e.fuel_level / 15) * 100}%`;

    const total = done && race.mode === "forgive" && e.counted_ms != null; // the winner shows the scored time
    setCell(gap, i === 0 ? (total ? secs(e.counted_ms, 2) : e.laps ? "Führt" : "–") : gapText(e.gap_ms, e.gap_laps), "num");
    setCell(interval, i === 0 ? "–" : gapText(e.int_ms, e.int_laps), "num wide");
    if (e.current_ms == null) setCell(running, done ? "" : "–");
    const colour = e.last_valid === false ? "invalid" : e.last_ms != null && e.last_ms === best ? "purple"
      : e.last_ms != null && e.last_ms === e.best ? "green" : "";
    const newLap = e.laps > row.laps;
    row.laps = e.laps;
    setCell(last, secs(e.last_ms), `num big ${colour}`);
    if (newLap) {
      void last.offsetWidth; // restart the animation
      last.classList.add("flash");
    }
    setCell(fastest, secs(e.best), `num wide ${e.best === best ? "purple" : ""}`);
    /* Check Lane splits: this lap's in colour (purple race best, green own best, yellow slower), the last lap's dimmed */
    const split = (e.sectors ?? []).map((c) => (c
      ? `<i class="${c.tag || "yellow"}${c.now ? "" : " old"}">${secs(c.ms, 2)}</i>` : '<i class="old">–</i>')).join("");
    if (sectors.dataset.html !== split) sectors.innerHTML = sectors.dataset.html = split;
    setCell(laps, String(e.laps), "num");
  });

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const [key, row] of rows) {
    const from = before.get(key);
    const delta = from ? from - row.li.getBoundingClientRect().top : 0;
    if (Math.abs(delta) > 2) {
      row.li.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }],
        { duration: 550, easing: "cubic-bezier(.16, 1, .3, 1)" });
    }
  }
}

/* mode "forgive": the winner and which laps were struck */
function renderResult(race, done) {
  const box = $("#result");
  const [winner] = race.entries;
  box.hidden = !(done && race.mode === "forgive" && winner?.laps);
  if (box.hidden) return;
  paint(box, `<h2>Sieger: ${esc(winner.name)}</h2>
    <p class="muted">Die ${race.strike} langsamsten Runden jedes Fahrers sind gestrichen.</p>
    <ol>${race.entries.map((e) => `<li><b>${esc(e.name)}</b>
      <span class="mono">${e.counted_ms == null ? "keine Runde" : `${secs(e.counted_ms, 2)} s`}</span>
      <span class="muted mono">${e.struck_ms.length ? `gestrichen: ${e.struck_ms.map((ms) => secs(ms, 2)).join(" · ")}` : ""}</span></li>`).join("")}</ol>`);
}

/* the oval, or the real shape when the track comes from the planner: first as a line,
   then drawn by the planner itself (same look as there) once the planner frame is loaded */
const OVAL = "M160 160 H80 A70 70 0 0 1 80 20 H240 A70 70 0 0 1 240 160 Z";
const trackPictures = new Map(); // layout id -> Promise of the planner's drawing
function trackPicture(layoutId) {
  if (!trackPictures.has(layoutId)) {
    trackPictures.set(layoutId, (async () => {
      const [layout, bridge] = await Promise.all([api(`layouts/${layoutId}`, "GET"), planer()]);
      const box = $("#ring-box").clientWidth || 320;
      const dpr = Math.min(6, Math.max(2, Math.ceil((box / 320) * (devicePixelRatio || 1))));
      return bridge.raceTrack(layout.data, 320, 240, dpr);
    })().catch((error) => {
      console.warn("Streckenbild nicht geladen:", error);
      trackPictures.delete(layoutId);
      return null;
    }));
  }
  return trackPictures.get(layoutId);
}

function ringLine(path, pt) {
  const points = path.map(pt);
  $("#ring-path").setAttribute("d", `M${points.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join(" L")} Z`);
  return points;
}

function ringShape(race) {
  const track = state.tracks.find((t) => t.id === race.track_id);
  const path = track?.path;
  const ring = $("#ring-path"), svg = $("#ring"), picture = $("#ring-img"), start = $("#ring-start");
  const key = path ? `${race.track_id}:${track.layout_id}:${path.length}` : "oval";
  if (ring.dataset.key === key) return;
  ring.dataset.key = key;
  ringChecks = [];
  ring.classList.toggle("real", !!path);
  ring.classList.remove("on-plan");
  picture.removeAttribute("href");
  start.style.display = "";
  svg.setAttribute("viewBox", "0 0 320 180");
  if (!path) {
    ring.setAttribute("d", OVAL);
    Object.entries({ x1: 160, y1: 147, x2: 160, y2: 173 }).forEach(([k, v]) => start.setAttribute(k, v));
    return;
  }
  const xs = path.map((p) => p[0]), ys = path.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = 16, scale = Math.min((320 - 2 * pad) / (maxX - minX || 1), (180 - 2 * pad) / (maxY - minY || 1));
  const ox = (320 - (maxX - minX) * scale) / 2, oy = (180 - (maxY - minY) * scale) / 2;
  const points = ringLine(path, ([x, y]) => [ox + (x - minX) * scale, oy + (maxY - y) * scale]); // planner y points up
  const [a, b] = [points[0], points[1]];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [nx, ny] = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  Object.entries({ x1: a[0] - nx * 9, y1: a[1] - ny * 9, x2: a[0] + nx * 9, y2: a[1] + ny * 9 })
    .forEach(([k, v]) => start.setAttribute(k, v.toFixed(1)));
  if (!track.layout_id) return;
  trackPicture(track.layout_id).then((pic) => {
    if (!pic || ring.dataset.key !== key) return;
    svg.setAttribute("viewBox", `0 0 ${pic.w} ${pic.h}`);
    Object.entries({ href: pic.url, width: pic.w, height: pic.h }).forEach(([k, v]) => picture.setAttribute(k, v));
    ringLine(path, ([x, y]) => [pic.ox + x * pic.scale, pic.oy - y * pic.scale]);
    ringChecks = pic.checks ?? [];
    ring.classList.add("on-plan");
    start.style.display = "none"; // the planner draws the chequered line on the Control Unit track
  });
}

function renderRing(race, done) {
  $("#ring-box").hidden = done;
  ringShape(race);
  const dots = $("#ring-dots");
  const key = race.entries.map((e) => `${e.controller}:${e.color}:${e.say}`).sort().join();
  if (dots.dataset.key === key) return;
  dots.dataset.key = key;
  dots.innerHTML = race.entries.map((e) => `<g data-dot="${e.controller}">
    <circle r="12" fill="${esc(e.color)}"/><text fill="${ink(e.color)}">${esc(code(e.say))}</text></g>`).join("");
}

function renderLive() {
  const { race, phase, paused } = state;
  $("#setup").hidden = !!race;
  $("#live").hidden = !race;
  if (!race) {
    document.body.classList.remove("tv");
    return;
  }
  const done = phase === "finished";
  const leaderLaps = Math.max(0, ...race.entries.map((e) => e.laps));
  const flag = done || phase === "finishing" ? ["chequer", done ? "ERGEBNIS" : "ZIEL"]
    : phase === "false_start" ? ["yellow", "FEHLSTART"]
    : paused ? ["yellow", "PAUSE"] : phase === "running" ? ["", "GRÜN"] : ["yellow", "START"];
  const progress = done ? "" : race.mode !== "time"
    ? `<span>Runde <span class="clock">${Math.min(leaderLaps + 1, race.target)}/${race.target}</span></span>`
    : `<span>Restzeit <span class="clock" data-countdown></span></span>`;
  const fastest = race.entries.filter((e) => e.best).sort((a, b) => a.best - b.best)[0];
  paint($("#live-head"), `<span class="flag ${flag[0]}">${flag[1]}</span><strong>${esc(race.track_name)}</strong>${progress}
    ${fastest ? `<span class="fastest">Schnellste Runde <b>${secs(fastest.best)}</b> ${esc(fastest.name)}</span>` : ""}`);
  paint($("#live-controls"), (done
    ? `<button class="primary" data-act="race-abort">Neues Rennen</button><button data-act="show-last">Rundendiagramm</button>`
    : `<button data-act="start-button">${paused ? "Weiter" : "Pause / Start"}</button>
       ${["running", "finishing"].includes(phase) ? '<button data-act="race-finish">Werten</button>' : ""}
       ${phase === "countdown" && state.link.demo ? '<button data-act="demo-false-start">Fehlstart simulieren</button>' : ""}
       <button data-act="race-abort" data-confirm="Rennen abbrechen? Es wird nicht gespeichert.">Abbrechen</button>`)
    + '<button data-act="tv">TV-Modus</button><button data-act="cam-full">Kamera-Vollbild</button>');
  $("#live-controls").classList.toggle("done", done);
  renderResult(race, done);
  $("#live").style.setProperty("--sectors", race.sectors || 0);
  setCell($("[data-sec-head]"), race.sectors ? "Sektoren" : "");
  renderTower(race, done);
  renderRing(race, done);
  /* fixed order by controller, so a button never jumps when positions change */
  const byController = [...race.entries].sort((a, b) => a.controller - b.controller);
  paint($("#live-crash"), done ? "" : byController.map((e) =>
    `<button class="crash-btn" data-act="crash" data-id="${e.controller}">
       <span class="swatch" style="background:${esc(e.color)}"></span>Abflug ${esc(e.say)} (${e.controller})</button>`).join(""));
}

/* where a dot is shown, in laps since the start (so it never runs backwards over the line) */
const dotShown = new Map();
let ringChecks = []; // where the planned track has its Check Lanes, as share of the lap
/* share of the lap at the start of each sector, plus 1 at the end: from the planned track,
   else from the sector times driven so far */
function sectorBounds(race) {
  const n = race.sectors;
  if (!n) return null;
  if (ringChecks.length === n - 1) return [0, ...ringChecks, 1];
  const avg = Array.from({ length: n }, (_, k) => {
    const times = race.entries.map((e) => e.sector_avg?.[k]).filter((ms) => ms != null);
    return times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
  });
  if (avg.includes(null)) return null;
  const sum = avg.reduce((a, b) => a + b, 0);
  const bounds = [0];
  avg.forEach((ms) => bounds.push(bounds.at(-1) + ms / sum));
  return bounds;
}
let lastTick = performance.now();
/* share of the lap from the running lap time: linear, then slowing down towards the line
   while a lap takes longer than usual, so a dot never stops dead and never passes the line early */
function lapShare(current, expected) {
  const x = current / expected;
  return x < 0.85 ? x : 0.85 + 0.14 * (1 - Math.exp(-(x - 0.85) / 0.14));
}

/* running timers and the dots on the ring move in the browser between server updates */
function tickClocks() {
  const now = performance.now(), dt = Math.min(200, now - lastTick);
  lastTick = now;
  if (state) {
    const since = Date.now() - received;
    const stopped = state.paused;
    const path = $("#ring-path");
    const length = path.getTotalLength();
    const bounds = state.race && sectorBounds(state.race);
    state.race?.entries.forEach((e) => {
      const current = e.current_ms == null ? null : e.current_ms + (stopped ? 0 : since);
      const row = rows.get(e.controller);
      if (row && current != null) row.li.children[5].textContent = secs(current, 1);
      const dot = $(`[data-dot="${e.controller}"]`);
      if (dot) {
        const expected = e.avg_ms ?? e.best ?? 7000;
        let target = e.laps + (current == null ? 0 : lapShare(current, expected));
        if (bounds && e.mark_ms != null && e.mark < bounds.length - 1) {
          /* a Check Lane is a known point: from there on only the rest of its sector is estimated */
          const [from, to] = [bounds[e.mark], bounds[e.mark + 1]];
          const sector = e.sector_avg?.[e.mark] ?? (to - from) * expected;
          target = e.laps + from + (to - from) * lapShare(e.mark_ms + (stopped ? 0 : since), sector);
        }
        let shown = dotShown.get(e.controller);
        /* follow the estimate smoothly; after a lap that was quicker than expected the dot
           catches up over the line instead of jumping back */
        if (shown == null || target - shown > 1.5 || shown - target > 0.5) shown = target;
        else if (target > shown) shown += (target - shown) * (1 - Math.exp(-dt / 280));
        dotShown.set(e.controller, shown);
        const point = path.getPointAtLength((shown - Math.floor(shown)) * length);
        dot.setAttribute("transform", `translate(${point.x} ${point.y})`);
      }
    });
    const countdown = $("[data-countdown]");
    if (countdown && state.race) {
      const running = ["running", "finishing"].includes(state.phase) && !stopped;
      countdown.textContent = clock(state.race.target * 1000 - state.race.elapsed_ms - (running ? since : 0) + 999);
    }
    const cal = $("[data-calib-clock]");
    if (cal && state.calib?.current_ms != null) cal.textContent = secs(state.calib.current_ms + since, 1);
  }
  requestAnimationFrame(tickClocks);
}

/* ---------- calibration tab ---------- */

let suggestion = null;

async function loadSuggestion() {
  const trackId = state?.setup.track_id;
  if (!trackId) return;
  suggestion = await api(`calibration/suggestion?track_id=${trackId}`, "GET");
  renderCalib();
}

function renderCalib() {
  if (!state) return;
  const { drivers, cars, setup, calib, tracks } = state;
  const track = tracks.find((t) => t.id === setup.track_id);
  $("#calib-setup").hidden = !!calib;
  if (!calib) {
    /* painted only when the lists change, so ticked boxes stay ticked */
    const loose = cars.filter((c) => !c.controller);
    paint($("#calib-setup"), `<div class="panel">
      <h2>Autos angleichen – ${esc(track?.name ?? "keine Strecke")}</h2>
      <p class="muted">Ein Fahrer fährt Regler für Regler, jeweils mit dem Auto, das fest auf diesen Regler codiert ist.
        Danach gibt es einen Vorschlag für die Speed-Werte. Immer derselbe Fahrer, sonst ist der Vergleich wertlos.</p>
      <form id="calib-form" class="editor">
        <label>Fahrer<select name="driver_id">${options(drivers, drivers[0]?.id, (d) => d.name)}</select></label>
        <label>Saubere Runden je Regler<input type="number" name="laps" value="15" min="3" max="100"></label>
        <label>Speed beim Messen<select name="speed">
          <option value="${setup.tune_max}">alle Autos auf ${setup.tune_max} (erste Messung)</option>
          <option value="">gespeicherter Wert je Auto (Kontrolle)</option></select></label>
        <label>Höchste Speed-Stufe<input type="number" data-setup="tune_max" value="${setup.tune_max}" min="5" max="15"></label>
        <div class="calib-controllers full">
          ${[1, 2, 3, 4, 5, 6].map((n) => {
            const car = cars.find((c) => c.controller === n);
            return car
              ? `<label class="check"><input type="checkbox" name="controller" value="${n}" checked>
                  <span class="swatch" style="background:${esc(car.color)}"></span><b>R${n}</b> ${esc(carName(car))} ${values(car.default_speed, car.default_brake)}</label>`
              : `<span class="check muted"><span class="swatch"></span><b>R${n}</b> kein Auto</span>`;
          }).join("")}
        </div>
        <p class="muted full">Reihenfolge: Regler 1 bis 6. Belegung ändern unter Autos → Regler-Belegung.
          ${loose.length ? `Ohne festen Regler, wird nicht gemessen: ${loose.map((c) => esc(carName(c))).join(", ")}.` : ""}</p>
        <button class="primary big" ${cars.some((c) => c.controller) ? "" : "disabled"}>Kalibrierung starten</button>
      </form></div>`);
    paint($("#calib-live"), "");
  } else {
    const car = calib.cars[calib.index];
    const measuring = calib.state === "measuring";
    paint($("#calib-live"), `<div class="panel">
      <h2><span class="swatch" style="background:${esc(car.color ?? "#999999")}"></span>Regler ${car.controller}
        <span class="muted">(${calib.index + 1} von ${calib.cars.length})</span>: ${esc(car.car)}</h2>
      ${picture(cars.find((c) => c.id === car.car_id), "car-large")}
      <p>${values(car.speed, car.brake)}</p>
      <p>${measuring
        ? `${esc(calib.driver)} fährt mit Regler ${car.controller}. Die erste Überfahrt startet die Uhr. Andere Autos zählen nicht.`
        : `${esc(calib.driver)} nimmt Regler ${car.controller}, das Auto steht auf der Bahn, dann „Bereit“. Die anderen Autos dürfen stehen bleiben.`}</p>
      ${measuring ? `<div class="big-time" data-calib-clock>–</div>
        <p class="mono">${calib.clean} / ${calib.target} saubere Runden</p>
        <p class="mono muted">${calib.laps.slice(-12).map((l) => secs(l)).join("  ·  ")}</p>` : ""}
      <div class="bar">
        ${measuring
          ? `<button data-act="calib-done" ${calib.clean < 3 ? "disabled" : ""}>Fertig mit Regler ${car.controller}</button>`
          : '<button class="primary big" data-act="calib-ready">Bereit</button>'}
        <button data-act="start-button">Bahn Start/Stop</button>
        <button data-act="calib-cancel">Kalibrierung abbrechen</button>
      </div></div>`);
  }
  renderSuggestion();
}

function renderSuggestion() {
  const box = $("#calib-result");
  if (!suggestion?.runs.length) {
    paint(box, "");
    return;
  }
  const { cars, drivers } = state;
  const car = (id) => cars.find((c) => c.id === id);
  const driver = drivers.find((d) => d.id === suggestion.driver_id)?.name ?? "?";
  const rows = suggestion.cars.filter((c) => car(c.car_id));
  const history = suggestion.runs.slice(-12).reverse();
  paint(box, `
    ${rows.length < 2 ? '<p class="muted">Vorschlag gibt es ab zwei gemessenen Autos.</p>' : `
    <h2>Vorschlag (gemessen mit ${esc(driver)})</h2>
    <div class="scroll"><table><thead><tr><th>Auto</th><th>Gemessen</th><th>Median</th><th>Streuung</th>
      <th>Jetzt gespeichert</th><th>Vorschlag</th><th>Erwartet</th></tr></thead><tbody>
      ${rows.map((c) => `<tr>
        <td>${esc(carName(car(c.car_id)))}</td>
        <td>bei Speed ${c.measured_speed} <span class="muted">(${c.laps} Rd.)</span></td>
        <td class="mono">${secs(c.median_ms)} s</td>
        <td class="mono ${c.noisy ? "warn" : ""}">±${secs(c.spread_ms / 2)}</td>
        <td>${values(car(c.car_id).default_speed, car(c.car_id).default_brake)}</td>
        <td><span class="value"><small>Spd</small><b>${c.suggested_speed}</b></span></td>
        <td class="mono">${secs(c.expected_ms)} s <span class="muted">(${c.gap_ms >= 0 ? "+" : ""}${secs(c.gap_ms)})</span></td>
      </tr>`).join("")}
    </tbody></table></div>
    <p class="muted">${rows.every((c) => c.step_measured)
      ? "Stufenwirkung aus euren Messungen berechnet."
      : "Erste Schätzung: Wirkung einer Stufe ist angenommen (2,5 % Rundenzeit). Vorschlag übernehmen, mit „gespeicherter Wert je Auto“ nachmessen – dann wird gerechnet statt geschätzt."}
      ${rows.some((c) => c.noisy) ? '<span class="warn"> Gelbe Streuung ist größer als eine Stufe: mehr Runden fahren.</span>' : ""}</p>
    <div class="bar"><button class="primary" data-act="apply-suggestion">Vorschlag bei den Autos speichern</button></div>`}
    <h2>Letzte Messungen</h2>
    <div class="scroll"><table><thead><tr><th>Wann</th><th>Auto</th><th>Werte</th><th>Median</th><th>Runden</th></tr></thead><tbody>
      ${history.map((r) => `<tr><td>${new Date(r.created_at).toLocaleString("de-DE")}</td>
        <td>${esc(car(r.car_id) ? carName(car(r.car_id)) : "?")}</td><td>${values(r.speed, r.brake)}</td>
        <td class="mono">${secs(r.median_ms)} s</td><td>${r.lap_count}</td></tr>`).join("")}
    </tbody></table></div>`);
}

/* ---------- master data ---------- */

const FIELDS = {
  drivers: { title: "Fahrer", fields: [["name", "Name", "text"], ["nickname", "Ansage-Name", "text"]] },
  cars: { title: "Auto", fields: [["brand", "Marke", "text"], ["name", "Name", "text"], ["car_number", "Startnummer", "text"],
    ["controller", "Regler", "controller"], ["color", "Reglerfarbe", "color", "#999999"],
    ["default_speed", "Speed", "number", 10], ["default_brake", "Bremse", "number", 7], ["default_fuel", "Tank", "number", 7],
    ["image_url", "Bild-URL (optional)", "text"]] },
  tracks: { title: "Strecke", fields: [["name", "Name", "text"], ["length_meters", "Länge (m)", "number", 0],
    ["sector_count", "Sektoren (1–3)", "number", 1], ["layout_notes", "Notizen", "text"]] },
};
const editing = {};

const masterHost = (kind) => $(`#${kind}-list`) ?? $(`#${kind}`);
const forget = (kind) => delete cache[masterHost(kind).id];

function renderMaster(kind) {
  const spec = FIELDS[kind];
  const item = state[kind].find((x) => x.id === editing[kind]);
  const input = ([key, label, type, fallback]) => type === "controller" ? `<label>${label}
    <select name="${key}"><option value="">kein fester</option>${[1, 2, 3, 4, 5, 6].map((n) =>
      `<option value="${n}" ${item?.controller === n ? "selected" : ""}>R${n}</option>`).join("")}</select></label>` : `<label>${label}
    <input name="${key}" type="${type}" ${type === "number" ? `step="${key === "length_meters" ? "0.1" : "1"}" min="0"` : ""}
      value="${esc(item ? item[key] : fallback ?? "")}" ${key === "name" ? "required" : ""}></label>`;
  const cell = (x, [key]) => key === "color" ? `<span class="swatch" style="background:${esc(x[key])}"></span>`
    : key === "controller" ? (x[key] ? `R${x[key]}` : "–") : esc(x[key]);
  const columns = spec.fields.filter(([key]) => !["image_url", "default_speed", "default_brake"].includes(key));
  paint(masterHost(kind), `${kind === "cars" ? `${controllerPanel()}<div class="panel">${allCarsForm()}</div>` : ""}
    <div class="panel"><h2>${item ? `${spec.title} bearbeiten` : `${spec.title} anlegen`}</h2>
      <form class="editor" data-kind="${kind}" data-id="${item?.id ?? ""}">${spec.fields.map(input).join("")}
        <button class="primary">Speichern</button>
        ${item ? `<button type="button" data-act="edit" data-kind="${kind}">Abbrechen</button>` : ""}
      </form></div>
    <div class="scroll"><table><thead><tr>${kind === "cars" ? "<th>Bild</th><th>Werte</th>" : kind === "tracks" ? "<th>Plan</th>" : ""}
      ${columns.map(([, label]) => `<th>${label}</th>`).join("")}<th></th></tr></thead><tbody>
      ${state[kind].map((x) => `<tr>
        ${kind === "cars" ? `<td>${picture(x, "car-list")}</td><td>${values(x.default_speed, x.default_brake)}</td>`
          : kind === "tracks" ? `<td>${x.layout_id ? `<img class="track-list" src="/api/layouts/${x.layout_id}/thumb" alt="">` : ""}</td>` : ""}
        ${columns.map((f) => `<td>${cell(x, f)}</td>`).join("")}
        <td><button class="small" data-act="edit" data-kind="${kind}" data-id="${x.id}">Bearbeiten</button>
          <button class="small" data-act="delete" data-kind="${kind}" data-id="${x.id}">Löschen</button></td>
      </tr>`).join("")}
    </tbody></table></div>`);
}

/* which car is coded to which controller: set once, used by races and calibration */
function controllerPanel() {
  const { cars } = state;
  return `<div class="panel" id="controller-panel"><h2>Regler-Belegung</h2>
    <p class="muted">Jedes Auto ist auf einen Regler codiert (Regler-Nummer = Kanal der Control Unit). Es fährt im Rennen
      und beim Kalibrieren immer an diesem Regler, in seiner Farbe. Pro Regler ein Auto. Umcodieren am Auto nicht vergessen.</p>
    <div class="controller-grid">${[1, 2, 3, 4, 5, 6].map((n) => {
      const car = cars.find((c) => c.controller === n);
      return `<label class="controller-row"><span class="swatch" style="background:${esc(car?.color ?? "transparent")}"></span>
        <b>R${n}</b><select data-controller="${n}" aria-label="Auto an Regler ${n}">${options(cars, car?.id, carName, "– frei –")}</select></label>`;
    }).join("")}</div></div>`;
}

/* ---------- track browser ---------- */

const browser = { filter: localStorage.getItem("layoutFilter") || "all", sort: "new", q: "",
  items: [], total: 0, counts: {}, open: null };
const metres = (cm) => (cm / 100).toFixed(1).replace(".", ",");
const SOURCE = { generiert: "erzeugt", gespeichert: "gespeichert" };

function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* the planner runs in a frame; it is loaded when first needed */
let planerReady = null;
function planer() {
  if (!planerReady) {
    planerReady = new Promise((resolve) => {
      const frame = document.createElement("iframe");
      frame.id = "planer-frame";
      frame.title = "Streckenplaner";
      addEventListener("message", function ready(event) {
        if (event.source !== frame.contentWindow || event.data?.type !== "planer-ready") return;
        removeEventListener("message", ready);
        resolve(frame.contentWindow.carreraBridge);
      });
      frame.src = "/planer/";
      $("#planer").append(frame);
    });
  }
  return planerReady;
}

async function loadLayouts(more = false) {
  const query = new URLSearchParams({ filter: browser.filter, sort: browser.sort, q: browser.q,
    limit: 48, offset: more ? browser.items.length : 0 });
  const res = await api(`layouts?${query}`, "GET");
  browser.items = more ? [...browser.items, ...res.items] : res.items;
  browser.total = res.total;
  browser.counts = res.counts;
  paintBrowser();
}

async function openLayout(id) {
  browser.open = await api(`layouts/${id}`, "GET");
  browser.items = browser.items.map((x) => (x.id === id ? { ...x, ...browser.open } : x));
  paintBrowser();
  $("#browser").scrollIntoView({ block: "start" });
}

/* the plan and parts list come from the planner's own code */
async function drawOpen() {
  const open = browser.open;
  const bridge = await planer();
  const canvas = $("#layout-plan");
  if (canvas && browser.open === open) {
    bridge.draw(canvas, open.data, canvas.parentElement.clientWidth, Math.max(320, innerHeight * 0.6));
    paint($("#layout-parts"), `<table><thead><tr><th>Teil</th><th>Art.-Nr.</th><th>Anzahl</th></tr></thead><tbody>
      ${bridge.parts(open.data).map((p) => `<tr><td>${esc(p.name)}${p.side != null ? ` <span class="muted">(${p.side} links, ${p.count - p.side} rechts)</span>` : ""}</td>
        <td class="mono">${esc(p.article)}</td><td class="mono">${p.count}</td></tr>`).join("")}</tbody></table>`);
  }
}

async function patchLayout(change, id = browser.open.id) {
  const res = await api(`layouts/${id}`, "PATCH", change);
  if ("favorite" in change) browser.counts.favorite = (browser.counts.favorite ?? 0) + (res.favorite ? 1 : -1);
  if (browser.open?.id !== res.id) {
    browser.items = browser.items.map((x) => (x.id === res.id ? { ...x, ...res } : x));
    return paintBrowser();
  }
  browser.open = { ...browser.open, ...res };
  browser.items = browser.items.map((x) => (x.id === res.id ? { ...x, ...res } : x));
  paintBrowser();
}

function paintBrowser() {
  const select = (key, choices) => `<select data-browser="${key}">${Object.entries(choices).map(([k, v]) =>
    `<option value="${k}" ${browser[key] === k ? "selected" : ""}>${v}</option>`).join("")}</select>`;
  const badges = (x) => [x.favorite && '<span class="badge fav">★ Favorit</span>',
    x.track && '<span class="badge race">Renn-Strecke</span>',
    x.fig8 && '<span class="badge">Acht</span>',
    x.bridges > 1 ? `<span class="badge">${x.bridges} Brücken</span>` : !x.fig8 && x.bridges && '<span class="badge">Brücke</span>',
    x.extra_parts && `<span class="badge buy">${x.extra_parts} Zukauf</span>`].filter(Boolean).join("");
  const size = (x) => `${Math.round(x.width_cm)} × ${Math.round(x.depth_cm)} cm`;
  const date = (d) => new Date(d).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
  const o = browser.open;
  paint($("#browser"), `
    <div class="bar browser-head">
      <h2>Streckenbrowser <span class="muted">${browser.total} ${browser.total === 1 ? "Strecke" : "Strecken"}</span></h2>
      <div class="views" role="group" aria-label="Zeigen">${Object.entries({ all: "Alle", favorite: "★ Favoriten", race: "Renn-Strecken" })
        .map(([k, v]) => `<button data-act="layout-view" data-view="${k}" aria-pressed="${browser.filter === k}">${v}
          <span class="muted">${browser.counts[k] ?? ""}</span></button>`).join("")}</div>
      <label>Sortieren${select("sort", { new: "Neueste zuerst", long: "Längste zuerst", short: "Kürzeste zuerst", small: "Kleinste Fläche" })}</label>
      <form id="layout-search" class="search"><label>Name<input name="q" value="${esc(browser.q)}" placeholder="z. B. Acht"></label><button>Suchen</button></form>
      <button data-tab-go="planer" class="primary">Neue Strecken im Planer</button>
    </div>
    ${o ? `<div class="panel layout-detail">
      <div class="detail-head">
        <form id="layout-name"><input name="name" value="${esc(o.name)}" maxlength="80" aria-label="Name der Strecke"><button>Umbenennen</button></form>
        <button data-act="layout-close" aria-label="Schließen">✕</button>
      </div>
      <div class="detail-body">
        <div class="plan-box"><canvas id="layout-plan" role="img" aria-label="Bauplan ${esc(o.name)}"></canvas></div>
        <div class="detail-side">
          <dl class="facts">
            <dt>Länge</dt><dd>${metres(o.total_cm)} m</dd>
            <dt>Spuren</dt><dd>${o.lanes.map((l) => (l ? `${metres(l)} m` : "–")).join(" / ")}</dd>
            <dt>Platz mit Rand</dt><dd>${size(o)}</dd>
            <dt>Raum</dt><dd>${Math.round(o.room_w)} × ${Math.round(o.room_d)} cm</dd>
            <dt>Teile</dt><dd>${o.piece_count}</dd>
            <dt>Erstellt</dt><dd>${date(o.created_at)}, ${SOURCE[o.source] ?? esc(o.source)}</dd>
          </dl>
          <div class="badges">${badges(o)}</div>
          <div class="bar">
            <button data-act="layout-fav" class="${o.favorite ? "is-fav" : ""}">${o.favorite ? "★ Favorit – entfernen" : "☆ Als Favorit merken"}</button>
            ${o.track ? `<span class="muted">Renn-Strecke „${esc(o.track.name)}“</span>`
              : '<button class="primary" data-act="layout-race">Als Renn-Strecke anlegen</button>'}
          </div>
          <h3>Zum Aufbauen</h3>
          <div class="bar">
            <button data-act="layout-guide" data-format="pdf">Bauanleitung PDF</button>
            <button data-act="layout-guide" data-format="html">Bauanleitung HTML</button>
            <button data-act="layout-json">Datei für den Planer</button>
            <button data-act="layout-planer">Im Planer bearbeiten</button>
          </div>
          <h3>Teileliste</h3>
          <div id="layout-parts" class="scroll"><p class="muted">wird geladen …</p></div>
        </div>
      </div>
    </div>` : ""}
    ${browser.items.length ? `<div class="layout-grid">${browser.items.map((x) => `
      <div class="card-wrap"><button class="layout-card ${o?.id === x.id ? "active" : ""}" data-act="layout-open" data-id="${x.id}">
        <img src="/api/layouts/${x.id}/thumb" alt="" loading="lazy">
        <b>${esc(x.name)}</b>
        <small>${metres(x.total_cm)} m · ${size(x)} · ${date(x.created_at)}</small>
        <span class="badges">${badges(x)}</span>
      </button>
      <button class="star ${x.favorite ? "on" : ""}" data-act="layout-star" data-id="${x.id}" aria-pressed="${!!x.favorite}"
        title="${x.favorite ? "Favorit – zum Entfernen klicken" : "Als Favorit merken"}" aria-label="Favorit ${esc(x.name)}">${x.favorite ? "★" : "☆"}</button></div>`).join("")}</div>
      ${browser.items.length < browser.total ? '<button data-act="layout-more">Mehr laden</button>' : ""}`
      : `<p class="muted">${browser.filter === "all" && !browser.q
        ? "Noch keine Strecken. Im Reiter „Planer“ erzeugte Strecken landen automatisch hier."
        : "Keine Strecke passt zur Auswahl."}</p>`}`);
  if (o) {
    delete cache["layout-parts"];
    drawOpen();
  }
}

/* ---------- statistics ---------- */

const table = (head, rows) => rows.length
  ? `<div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
     <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
  : '<p class="muted">Noch keine Daten.</p>';

function lapChart(race) {
  const series = race.entries.filter((e) => e.laps.length);
  if (!series.length) return "";
  const times = series.flatMap((e) => e.laps.map((l) => l.lap_time_ms)).sort((a, b) => a - b);
  /* crash laps would flatten everything else, so they are clipped at the top */
  const lo = times[0] * 0.95;
  const hi = Math.min(times.at(-1), times[Math.floor(times.length / 2)] * 1.6) * 1.02;
  const laps = Math.max(...series.map((e) => e.laps.length));
  const W = 900, H = 320, L = 60, B = 30;
  const x = (n) => L + ((n - 1) / Math.max(1, laps - 1)) * (W - L - 16);
  const y = (ms) => H - B - ((Math.min(ms, hi) - lo) / (hi - lo)) * (H - B - 16);
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const ms = lo + f * (hi - lo);
    return `<line x1="${L}" x2="${W - 16}" y1="${y(ms)}" y2="${y(ms)}" stroke="#2c3441"/>
      <text x="${L - 8}" y="${y(ms) + 4}" text-anchor="end">${secs(ms, 2)}</text>`;
  }).join("");
  const ticks = Array.from({ length: laps }, (_, i) => i + 1)
    .filter((n) => laps <= 20 || n % Math.ceil(laps / 20) === 0)
    .map((n) => `<text x="${x(n)}" y="${H - 8}" text-anchor="middle">${n}</text>`).join("");
  const lines = series.map((e) => `
    <polyline fill="none" stroke="${esc(e.color)}" stroke-width="2.5"
      points="${e.laps.map((l) => `${x(l.lap_number)},${y(l.lap_time_ms)}`).join(" ")}"/>
    ${e.laps.map((l) => `<circle cx="${x(l.lap_number)}" cy="${y(l.lap_time_ms)}" r="${l.had_crash ? 6 : 3}"
      fill="${l.had_crash ? "#ff1a10" : esc(e.color)}"><title>${esc(e.driver)} Runde ${l.lap_number}: ${secs(l.lap_time_ms)} s</title></circle>`).join("")}`).join("");
  return `<div class="legend">${series.map((e) => `<span><span class="swatch" style="background:${esc(e.color)}"></span>${esc(e.driver)}</span>`).join("")}
      <span class="muted">Runde → · große rote Punkte = Unfall</span></div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rundenzeiten je Fahrer">${grid}${ticks}${lines}</svg>`;
}

async function renderStats(raceId) {
  const [stats, races] = await Promise.all([api("stats", "GET"), api("races", "GET")]);
  const selected = raceId ?? races[0]?.id;
  const race = selected ? await api(`races/${selected}`, "GET") : null;
  const date = (d) => new Date(d).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" });
  delete cache.stats;
  paint($("#stats"), `
    <h2>Rennen</h2>
    ${race ? `<div class="bar">
        <label>Rennen<select id="race-pick">${options(races, race.id, (r) => `#${r.id} · ${date(r.started_at)} · ${r.track} · Sieger ${r.winner}`)}</select></label>
        <a href="/api/races/${race.id}?format=csv"><button type="button">CSV</button></a>
        <a href="/api/races/${race.id}?format=json&download=true"><button type="button">JSON</button></a>
      </div>
      ${table(["Platz", "Fahrer", "Auto", "Runden", "Beste", "Unfälle", "Stopps"], race.entries.map((e) =>
        [e.final_position, esc(e.driver), esc(e.car), e.total_laps, secs(e.best_lap_ms), e.crash_count, e.pit_stops]))}
      ${lapChart(race)}
      <div id="race-videos"></div>` : '<p class="muted">Noch keine Rennen gefahren.</p>'}
    <h2>Streckenrekorde</h2>
    ${table(["Strecke", "Zeit", "Fahrer", "Auto"], stats.records.map((r) => [esc(r.track), secs(r.ms), esc(r.driver), esc(r.car)]))}
    <h2>Fahrer</h2>
    ${table(["Fahrer", "Rennen", "Siege", "Podest", "Runden", "Ø Runde", "Beste", "Unfälle / 10 Rd."], stats.drivers.map((d) =>
      [esc(d.name), d.races, d.wins, d.podiums, d.laps, secs(d.avg_ms), secs(d.best_ms), String(d.crashes_per_10).replace(".", ",")]))}
    <h2>Autos</h2>
    ${table(["Auto", "Rennen", "Runden", "Siegquote"], stats.cars.map((c) => [esc(c.name), c.races, c.laps, `${c.win_rate} %`]))}
    <h2>Schnellstes Auto je Strecke</h2>
    ${table(["Strecke", "Auto", "Zeit", "Fahrer"], stats.car_tracks.map((c) => [esc(c.track), esc(c.car), secs(c.ms), esc(c.driver)]))}`);
  if (race) camera.raceVideos(race.started_at, $("#race-videos"));
}

/* ---------- commentator page ---------- */

const GROUPS = {
  countdown: ["Ampel", "", {}],
  start: ["Start", "{track}", { track: "Wohnzimmerring" }],
  lead: ["Führungswechsel", "{name} {other}", { name: "Alex", other: "Kim" }],
  overtake: ["Überholmanöver weiter hinten", "{name} {other} {pos}", { name: "Sam", other: "Robin", pos: 3 }],
  comeback: ["Aufholjagd", "{name}", { name: "Toni" }],
  crash: ["Abflug", "{name}", { name: "Kim" }],
  crash_again: ["Wieder abgeflogen", "{name}", { name: "Mika" }],
  crash_leader: ["Führender fliegt ab", "{name}", { name: "Robin" }],
  slow: ["Langsame Runde", "{name}", { name: "Nico" }],
  best: ["Bestzeit", "{name} {time}", { name: "Robin", time: "6,42" }],
  sector: ["Lila Sektor (Check Lane)", "{name} {sector}", { name: "Robin", sector: 2 }],
  record: ["Streckenrekord", "{name} {time}", { name: "Noa", time: "6,12" }],
  gap: ["Abstand an der Spitze", "{name} {other} {gap}", { name: "Robin", other: "Sam", gap: "2,3" }],
  dominance: ["Einsame Spitze", "{name} {other}", { name: "Alex", other: "Jules" }],
  battle: ["Zweikampf", "{name} {other}", { name: "Kim", other: "Alex" }],
  lapped: ["Überrundet", "{name}", { name: "Toni" }],
  wild: ["Viele Abflüge", "{name} {count}", { name: "Mika", count: 3 }],
  clean: ["Fehlerfrei", "{name}", { name: "Charlie" }],
  halfway: ["Halbzeit", "", {}],
  left: ["Restrunden", "{left}", { left: 5 }],
  filler: ["Zwischendurch", "", {}],
  fuel: ["Tank leer", "{name}", { name: "Sam" }],
  false_start: ["Fehlstart", "", {}],
  last_lap: ["Zielflagge", "", {}],
  forgive: ["Streichrunden", "", {}],
  win: ["Sieger", "{name}", { name: "Mo" }],
  photo_finish: ["Fotofinish", "", {}],
  runners_up: ["Zweiter", "{name}", { name: "Sascha" }],
  third: ["Dritter", "{name}", { name: "Yuki" }],
  loser: ["Letzter", "{name}", { name: "Yuki" }],
  crasher: ["Bruchpilot", "{name}", { name: "Dana" }],
};
const SAMPLE_EFFECT = { start: "horn", lead: "cheer", crash: "fail", crash_again: "fail", crash_leader: "fail", record: "cheer", last_lap: "horn", win: "fanfare", false_start: "fail" };

/* drawn when the tab opens or after saving, never on live updates, so typing is safe */
async function renderVoice() {
  await speech.load();
  const c = speech.config;
  const option = (value, label, selected) => `<option value="${value}" ${value === selected ? "selected" : ""}>${esc(label)}</option>`;
  $("#voice").innerHTML = `<form id="voice-form">
    <div class="panel"><h2>Stimme</h2>
      <div class="bar">
        <label>Stimme<select name="voice">${Object.entries(c.voices).map(([k, v]) => option(k, v, c.voice)).join("")}</select></label>
        <label>Tempo (%)<input type="number" name="rate" min="-50" max="100" value="${c.rate}"></label>
        <label>Tonhöhe (Hz)<input type="number" name="pitch" min="-50" max="50" value="${c.pitch}"></label>
        <label>Kommentar zwischendurch<select name="interval">
          ${[[15, "alle 15 Sekunden"], [30, "alle 30 Sekunden"], [60, "jede Minute"], [0, "nur Ereignisse"]]
            .map(([k, v]) => option(k, v, c.interval)).join("")}</select></label>
        <label class="check"><input type="checkbox" name="effects" ${c.effects ? "checked" : ""}> Hupe, Fanfare und Jubel</label>
      </div>
      <div class="bar tight"><button type="button" data-act="voice-prepare">Sätze jetzt vorbereiten</button>
        <span id="voice-status" role="status" class="muted"></span></div>
      <p class="muted">Für die Fahrer in den Reglern bereitet die App die Sätze im Hintergrund vor. Online-Stimmen schicken jeden neuen Satz samt Namen an Microsoft. Schon gesprochene Sätze liegen auf dem PC.
        Wie ein Name klingt, steht unter Fahrer im Feld „Ansage-Name“.</p>
    </div>
    <p class="muted">Ein Spruch pro Zeile, die App wählt zufällig. Platzhalter in Klammern werden ersetzt. Leeres Feld: dazu wird nichts gesagt.</p>
    <div class="lines">${Object.entries(GROUPS).map(([key, [title, hint]]) => `
      <div class="panel">
        <div class="bar spread"><strong>${title} <span class="muted mono">${hint}</span></strong>
          <button type="button" class="small" data-act="try" data-group="${key}">Anhören</button></div>
        <textarea name="line:${key}" rows="5" aria-label="${title}">${esc((c.lines[key] ?? []).join("\n"))}</textarea>
      </div>`).join("")}</div>
    <div class="bar savebar">
      <button class="primary big">Speichern</button>
      <button type="button" data-act="voice-reset" data-confirm="Alle Sprüche und Stimm-Einstellungen auf Standard zurücksetzen?">Auf Standard zurücksetzen</button>
    </div></form>`;
}

/* progress of the clips being prepared, while the page is open */
async function showVoiceStatus() {
  const box = $("#voice-status");
  if (tab !== "voice" || !box) return;
  const s = await api("voice-status", "GET");
  box.textContent = !s.total ? "" : `${s.done} von ${s.total} Sätzen bereit${s.running ? " …" : ""}${s.error ? ` – ${s.error}` : ""}`;
}
setInterval(() => showVoiceStatus().catch(() => {}), 2000);

function voiceForm() {
  const data = new FormData($("#voice-form"));
  const lines = Object.fromEntries(Object.keys(GROUPS).map((key) =>
    [key, data.get(`line:${key}`).split("\n").map((l) => l.trim()).filter(Boolean)]));
  return {
    voice: data.get("voice"), rate: Number(data.get("rate")), pitch: Number(data.get("pitch")),
    interval: Number(data.get("interval")), effects: data.has("effects"), lines,
  };
}

/* speak a random line of one group with the settings on screen, saved or not */
function tryLine(group) {
  const form = voiceForm();
  const lines = form.lines[group];
  if (!lines.length) return toast("Kein Spruch eingetragen.");
  const values = GROUPS[group][2];
  const text = lines[Math.floor(Math.random() * lines.length)].replace(/\{(\w+)\}/g, (m, k) => values[k] ?? m);
  speech.say(text, { effect: SAMPLE_EFFECT[group], force: true, keep: true, preview: form });
}

/* ---------- wiring ---------- */

function render() {
  if (!state) return;
  const { link } = state;
  const pill = $("#link");
  pill.textContent = link.demo ? "Simulation" : link.connected ? "Bahn verbunden" : "Bahn nicht verbunden";
  pill.className = `pill ${link.demo ? "demo" : link.connected ? "ok" : "bad"}`;
  pill.title = link.error;
  renderLights();
  commentator.observe(state);
  if (tab === "race") { renderSetup(); renderLive(); }
  if (tab === "calib") renderCalib();
  if (FIELDS[tab]) renderMaster(tab);
}

function show(name) {
  tab = name;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll("main > section").forEach((s) => (s.hidden = s.id !== name));
  render();
  if (name === "stats") renderStats();
  if (name === "calib") loadSuggestion();
  if (name === "voice") renderVoice();
  if (name === "tracks") loadLayouts();
  if (name === "planer") planer();
  if (name === "camera") camera.shown();
  if (name === "parts") parts.shown();
}

let quitting = false;

const ACTIONS = {
  quit: async () => {
    quitting = true;
    try {
      await api("quit");
    } catch (error) {
      quitting = false;
      throw error;
    }
    document.body.innerHTML = '<main><h2>App beendet.</h2><p class="muted">Du kannst diesen Tab schließen.</p></main>';
  },
  "race-start": () => api("race/start"),
  "race-finish": () => api("race/finish"),
  "race-abort": () => api("race/abort"),
  "start-button": () => api("race/start-button"),
  "apply-settings": async () => { await api("apply-settings"); toast("Werte an die Bahn gesendet."); },
  crash: (el) => api(`race/crash/${el.dataset.id}`),
  "show-last": () => show("stats"),
  try: (el) => tryLine(el.dataset.group),
  "voice-prepare": async () => { await api("voice-prepare"); showVoiceStatus(); },
  "voice-reset": async () => { await api("commentary", "DELETE"); await renderVoice(); toast("Zurückgesetzt."); },
  tv: () => {
    const on = document.body.classList.toggle("tv");
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen();
  },
  "race-restart": () => api("race/restart"),
  "cam-full": () => camera.fullscreen(),
  "demo-false-start": () => api("demo/false-start"),
  "apply-calibration": async () => {
    const res = await api("calibration/apply-latest", "POST", {});
    const name = (id) => carName(state.cars.find((c) => c.id === Number(id)) ?? { brand: "", name: "?" });
    toast(`Kalibrierung übernommen: ${Object.entries(res.speeds).map(([id, s]) => `${name(id)} ${s}`).join(", ")}`);
  },
  "calib-ready": () => api("calibration/ready"),
  "calib-done": () => api("calibration/done"),
  "calib-cancel": () => api("calibration/cancel"),
  "apply-suggestion": async () => {
    await api("calibration/apply", "POST",
      { speeds: Object.fromEntries(suggestion.cars.map((c) => [c.car_id, c.suggested_speed])) });
    toast("Speed-Werte gespeichert.");
  },
  edit: (el) => { editing[el.dataset.kind] = Number(el.dataset.id) || null; forget(el.dataset.kind); render(); },
  "layout-open": (el) => openLayout(Number(el.dataset.id)),
  "layout-close": () => { browser.open = null; paintBrowser(); },
  "layout-more": () => loadLayouts(true),
  "layout-fav": () => patchLayout({ favorite: !browser.open.favorite }),
  "layout-star": (el) => {
    const item = browser.items.find((x) => x.id === Number(el.dataset.id));
    return patchLayout({ favorite: !item.favorite }, item.id);
  },
  "layout-view": (el) => {
    browser.filter = el.dataset.view;
    localStorage.setItem("layoutFilter", browser.filter);
    loadLayouts();
  },
  "layout-race": async () => {
    const res = await api(`layouts/${browser.open.id}/track`);
    toast(res.chosen ? "Renn-Strecke angelegt und fürs nächste Rennen gewählt." : "Renn-Strecke angelegt.");
    await openLayout(browser.open.id);
    loadLayouts();
  },
  "layout-guide": async (el) => {
    const bridge = await planer();
    await bridge.guide(browser.open.data, browser.open.name, el.dataset.format);
  },
  "layout-json": () => {
    const { data, name } = browser.open;
    const file = { app: "carrera-streckenplaner", version: 1, exported: new Date().toISOString(),
      layouts: [{ ...data, id: `m${browser.open.id}`, name }] };
    download(`${name.replace(/[^\wäöüÄÖÜß -]+/g, "").trim() || "Strecke"}.json`, JSON.stringify(file, null, 1), "application/json");
  },
  "layout-planer": async () => {
    const bridge = await planer();
    show("planer");
    bridge.open(browser.open.data, browser.open.name);
  },
  delete: (el) => {
    const item = state[el.dataset.kind].find((x) => x.id === Number(el.dataset.id));
    if (confirm(`„${item.name}“ löschen? Alte Rennergebnisse bleiben erhalten.`)) {
      return api(`${el.dataset.kind}/${item.id}`, "DELETE");
    }
  },
};

document.addEventListener("click", (event) => {
  const nav = event.target.closest("#tabs button, [data-tab-go]");
  if (nav) return show(nav.dataset.tab ?? nav.dataset.tabGo);
  const el = event.target.closest("[data-act]");
  if (!el || (el.dataset.confirm && !confirm(el.dataset.confirm))) return;
  Promise.resolve(ACTIONS[el.dataset.act](el)).catch(() => {});
});

document.addEventListener("change", async (event) => {
  const el = event.target;
  if (el.id === "tts-on") {
    localStorage.setItem("tts", el.checked ? "1" : "0");
    speech.say("Sprachausgabe an.");
  } else if (el.id === "tts-voice") {
    localStorage.setItem("voice", el.value);
    speech.browserVoice("So klinge ich.");
  } else if (el.id === "race-pick") {
    renderStats(Number(el.value));
  } else if (el.dataset.browser) {
    browser[el.dataset.browser] = el.value;
    loadLayouts();
  } else if (el.dataset.controller) {
    const car = state.cars.find((c) => c.id === Number(el.value));
    try {
      await api(`controllers/${el.dataset.controller}`, "PUT", { car_id: el.value ? Number(el.value) : null });
      toast(car ? `${carName(car)} fährt jetzt an Regler ${el.dataset.controller}.` : `Regler ${el.dataset.controller} ist frei.`);
    } catch {
      forget("cars");
      renderMaster("cars");
    }
  } else if (el.dataset.setup || el.dataset.slot) {
    const setup = structuredClone(state.setup);
    const value = el.type === "checkbox" ? el.checked
      : el.dataset.setup === "mode" ? el.value
      : el.value === "" ? null : Number(el.value);
    if (el.dataset.slot) setup.slots[el.dataset.slot][el.dataset.key] = value;
    else setup[el.dataset.setup] = value;
    if (el.dataset.setup === "mode") setup.target = value === "time" ? 180 : 10;
    try {
      await api("setup", "PUT", setup);
      if (tab === "calib") loadSuggestion();
    } catch {
      delete cache.slots;
      delete cache["race-options"];
      render();
    }
  }
});

/* leaving fullscreen with Esc also leaves TV mode */
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement) document.body.classList.remove("tv");
});

document.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  if (form.id === "part-form") return; // parts.js handles its own form
  const data = new FormData(form);
  try {
    if (form.id === "layout-name") {
      await patchLayout({ name: data.get("name") });
      toast("Name gespeichert.");
    } else if (form.id === "layout-search") {
      browser.q = data.get("q");
      loadLayouts();
    } else if (form.id === "voice-form") {
      await api("commentary", "PUT", voiceForm());
      await renderVoice();
      toast("Gespeichert.");
    } else if (form.dataset.allCars !== undefined) {
      const values = Object.fromEntries([...data].filter(([, v]) => v !== "").map(([k, v]) => [k, Number(v)]));
      if (!Object.keys(values).length) return toast("Erst einen Wert eintragen.");
      await api("cars/apply-all", "POST", values);
      toast(`Für alle ${state.cars.length} Autos gespeichert.${tab === "race" ? " Beim Rennstart gehen die Werte an die Bahn." : ""}`);
    } else if (form.id === "calib-form") {
      await api("calibration/start", "POST", {
        driver_id: Number(data.get("driver_id")),
        controllers: data.getAll("controller").map(Number),
        laps: Number(data.get("laps")),
        speed: data.get("speed") ? Number(data.get("speed")) : null,
        track_id: state.setup.track_id,
      });
    } else {
      const { kind, id } = form.dataset;
      const body = Object.fromEntries(data);
      if ("controller" in body) body.controller = body.controller ? Number(body.controller) : null;
      await api(id ? `${kind}/${id}` : kind, id ? "PUT" : "POST", body);
      editing[kind] = null;
      forget(kind);
      toast("Gespeichert.");
    }
  } catch { /* api() already showed the message */ }
});

document.addEventListener("keydown", (event) => {
  if (event.repeat || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if (/^[1-6]$/.test(event.key) && ["running", "finishing"].includes(state?.phase)) {
    api(`race/crash/${event.key}`).catch(() => {});
  }
});

function connect() {
  const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.type === "event") return announce(data);
    const first = !state;
    state = data;
    received = Date.now();
    render();
    if (first && tab === "calib") loadSuggestion();
  };
  socket.onclose = () => {
    if (quitting) return;
    $("#link").textContent = "Server weg – verbinde neu …";
    $("#link").className = "pill bad";
    setTimeout(connect, 1500);
  };
}

$("#tts-on").checked = speech.on;
speech.load();
$("#quit").hidden = !speech.isLocal;
if (window.speechSynthesis) {
  speech.fillVoices();
  speechSynthesis.onvoiceschanged = () => speech.fillVoices();
}
connect();
tickClocks();
camera.init();
parts.init();
