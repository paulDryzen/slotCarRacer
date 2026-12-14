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
  switch (e.kind) {
    case "calibration_next": return speech.say(`Messung fertig. Nächstes Auto: ${e.car}.`);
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
  const stopped = s.paused || (s.calib && ![0, 7].includes(s.lights));
  box.hidden = !(starting || stopped || s.lights >= 8);
  if (box.hidden) return;
  /* CU values: 1 = all on (waiting), 2..6 = 1..5 lights, 8+ = false start */
  const on = s.lights === 1 || s.lights >= 8 ? 5 : s.lights >= 2 && s.lights <= 6 ? s.lights - 1 : 0;
  box.querySelectorAll("i").forEach((lamp, i) => lamp.classList.toggle("on", i < on));
  $("p", box).textContent = s.lights >= 8 ? "FEHLSTART" : starting ? "Start läuft …" : "Bahn angehalten";
}

/* ---------- race tab ---------- */

function renderSetup() {
  const { setup, drivers, cars, tracks, record, sent } = state;
  paint($("#race-options"), `
    <label>Strecke<select data-setup="track_id">${options(tracks, setup.track_id, (t) => t.name)}</select></label>
    <label>Modus<select data-setup="mode">
      <option value="laps" ${setup.mode === "laps" ? "selected" : ""}>Rundenrennen</option>
      <option value="time" ${setup.mode === "time" ? "selected" : ""}>Zeitrennen</option></select></label>
    <label>${setup.mode === "laps" ? "Runden" : "Sekunden"}
      <input type="number" min="1" max="36000" value="${setup.target}" data-setup="target"></label>
    <label>Unfall ab × Schnitt
      <input type="number" min="1.1" max="5" step="0.1" value="${setup.timeout_factor}" data-setup="timeout_factor"></label>
    <label class="check"><input type="checkbox" data-setup="fuel_enabled" ${setup.fuel_enabled ? "checked" : ""}> Tanken</label>
    <div><div class="muted">Streckenrekord</div><strong class="mono">${
      record ? `${secs(record.ms)} s · ${esc(record.driver)} · ${esc(record.car)}` : "noch keiner"}</strong></div>`);

  paint($("#slots"), setup.slots.map((slot, i) => {
    const car = cars.find((c) => c.id === slot.car_id);
    const driver = drivers.find((d) => d.id === slot.driver_id);
    const out = sent[slot.controller];
    const synced = car && out && out.speed === car.default_speed && out.brake === car.default_brake;
    const hint = synced ? "An die Bahn gesendet" : "Noch nicht gesendet, passiert beim Rennstart";
    return `<div class="slot ${slot.enabled ? "" : "off"}">
      <label class="check"><input type="checkbox" data-slot="${i}" data-key="enabled" ${slot.enabled ? "checked" : ""}>
        <span><span class="swatch" style="background:${esc(driver?.avatar_color ?? "#999999")}"></span>R${slot.controller}</span></label>
      <select data-slot="${i}" data-key="driver_id" aria-label="Fahrer Regler ${slot.controller}">${options(drivers, slot.driver_id, (d) => d.name, "Gast")}</select>
      <select data-slot="${i}" data-key="car_id" aria-label="Auto Regler ${slot.controller}">${options(cars, slot.car_id, carName, "– Auto wählen –")}</select>
      ${picture(car, "thumb")}
      ${values(car?.default_speed, car?.default_brake)}
      <span class="${synced ? "muted" : "warn"}" title="${hint}" aria-label="${hint}">${!car || !slot.enabled ? "" : synced ? "✓" : "●"}</span>
    </div>`;
  }).join(""));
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
    <span class="num muted" data-running></span><span class="num"></span><span class="num wide"></span><span class="num"></span>`;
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

    const [pos, who, vals, gap, interval, running, last, fastest, laps] = li.children;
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

    setCell(gap, i === 0 ? (e.laps ? "Führt" : "–") : gapText(e.gap_ms, e.gap_laps), "num");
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

function renderRing(race, done) {
  $("#ring-box").hidden = done;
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
  const leaderLaps = race.entries[0]?.laps ?? 0;
  const flag = done || phase === "finishing" ? ["chequer", done ? "ERGEBNIS" : "ZIEL"]
    : paused ? ["yellow", "PAUSE"] : phase === "running" ? ["", "GRÜN"] : ["yellow", "START"];
  const progress = done ? "" : race.mode === "laps"
    ? `<span>Runde <span class="clock">${Math.min(leaderLaps + 1, race.target)}/${race.target}</span></span>`
    : `<span>Restzeit <span class="clock" data-countdown></span></span>`;
  const fastest = race.entries.filter((e) => e.best).sort((a, b) => a.best - b.best)[0];
  paint($("#live-head"), `<span class="flag ${flag[0]}">${flag[1]}</span><strong>${esc(race.track_name)}</strong>${progress}
    ${fastest ? `<span class="fastest">Schnellste Runde <b>${secs(fastest.best)}</b> ${esc(fastest.name)}</span>` : ""}`);
  paint($("#live-controls"), (done
    ? `<button class="primary" data-act="race-abort">Neues Rennen</button><button data-act="show-last">Rundendiagramm</button>`
    : `<button data-act="start-button">${paused ? "Weiter" : "Pause / Start"}</button>
       ${["running", "finishing"].includes(phase) ? '<button data-act="race-finish">Werten</button>' : ""}
       <button data-act="race-abort" data-confirm="Rennen abbrechen? Es wird nicht gespeichert.">Abbrechen</button>`)
    + '<button data-act="tv">TV-Modus</button>');
  $("#live-controls").classList.toggle("done", done);
  renderTower(race, done);
  renderRing(race, done);
  /* fixed order by controller, so a button never jumps when positions change */
  const byController = [...race.entries].sort((a, b) => a.controller - b.controller);
  paint($("#live-crash"), done ? "" : byController.map((e) =>
    `<button class="crash-btn" data-act="crash" data-id="${e.controller}">
       <span class="swatch" style="background:${esc(e.color)}"></span>Abflug ${esc(e.say)} (${e.controller})</button>`).join(""));
}

/* running timers and the dots on the ring move in the browser between server updates */
function tickClocks() {
  if (state) {
    const since = Date.now() - received;
    const stopped = state.paused;
    const path = $("#ring-path");
    const length = path.getTotalLength();
    state.race?.entries.forEach((e) => {
      const current = e.current_ms == null ? null : e.current_ms + (stopped ? 0 : since);
      const row = rows.get(e.controller);
      if (row && current != null) row.li.children[5].textContent = secs(current, 1);
      const dot = $(`[data-dot="${e.controller}"]`);
      if (dot) {
        const expected = e.avg_ms ?? e.best ?? 7000;
        /* parked just before the line while a lap takes longer than usual */
        const share = current == null ? 0 : Math.min(current / expected, 0.97);
        const point = path.getPointAtLength(share * length);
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
    paint($("#calib-setup"), `<div class="panel">
      <h2>Autos angleichen – ${esc(track?.name ?? "keine Strecke")}</h2>
      <p class="muted">Ein Fahrer fährt jedes Auto einzeln. Danach gibt es einen Vorschlag für die Speed-Werte.
        Gleicher Fahrer und gleicher Regler für alle Autos, sonst ist der Vergleich wertlos.</p>
      <form id="calib-form" class="editor">
        <label>Fahrer<select name="driver_id">${options(drivers, drivers[0]?.id, (d) => d.name)}</select></label>
        <label>Regler<select name="controller">${[1, 2, 3, 4, 5, 6].map((n) => `<option>${n}</option>`).join("")}</select></label>
        <label>Saubere Runden je Auto<input type="number" name="laps" value="15" min="3" max="100"></label>
        <label>Speed beim Messen<select name="speed">
          <option value="${setup.tune_max}">alle Autos auf ${setup.tune_max} (erste Messung)</option>
          <option value="">gespeicherter Wert je Auto (Kontrolle)</option></select></label>
        <label>Höchste Speed-Stufe<input type="number" data-setup="tune_max" value="${setup.tune_max}" min="5" max="15"></label>
        <div class="bar full">
          ${cars.map((c) => `<label class="check"><input type="checkbox" name="car" value="${c.id}" checked> ${esc(carName(c))} ${values(c.default_speed, c.default_brake)}</label>`).join("")}
        </div>
        <button class="primary big">Kalibrierung starten</button>
      </form></div>`);
    paint($("#calib-live"), "");
  } else {
    const car = calib.cars[calib.index];
    const measuring = calib.state === "measuring";
    paint($("#calib-live"), `<div class="panel">
      <h2>Auto ${calib.index + 1} von ${calib.cars.length}: ${esc(car.car)}</h2>
      ${picture(cars.find((c) => c.id === car.car_id), "car-large")}
      <p>${values(car.speed, car.brake)}</p>
      <p>${measuring
        ? `${esc(calib.driver)} fährt an Regler ${calib.controller}. Die erste Überfahrt startet die Uhr.`
        : `Nur dieses Auto auf die Bahn stellen, auf Regler ${calib.controller} codiert, dann „Auto steht bereit“.`}</p>
      ${measuring ? `<div class="big-time" data-calib-clock>–</div>
        <p class="mono">${calib.clean} / ${calib.target} saubere Runden</p>
        <p class="mono muted">${calib.laps.slice(-12).map((l) => secs(l)).join("  ·  ")}</p>` : ""}
      <div class="bar">
        ${measuring
          ? `<button data-act="calib-done" ${calib.clean < 3 ? "disabled" : ""}>Fertig mit diesem Auto</button>`
          : '<button class="primary big" data-act="calib-ready">Auto steht bereit</button>'}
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
  drivers: { title: "Fahrer", fields: [["name", "Name", "text"], ["nickname", "Ansage-Name", "text"], ["avatar_color", "Farbe", "color", "#23c16b"]] },
  cars: { title: "Auto", fields: [["brand", "Marke", "text"], ["name", "Name", "text"], ["car_number", "Startnummer", "text"],
    ["default_speed", "Speed", "number", 10], ["default_brake", "Bremse", "number", 7], ["default_fuel", "Tank", "number", 7],
    ["image_url", "Bild-URL (optional)", "text"]] },
  tracks: { title: "Strecke", fields: [["name", "Name", "text"], ["length_meters", "Länge (m)", "number", 0],
    ["sector_count", "Sektoren (1–3)", "number", 1], ["layout_notes", "Notizen", "text"]] },
};
const editing = {};

function renderMaster(kind) {
  const spec = FIELDS[kind];
  const item = state[kind].find((x) => x.id === editing[kind]);
  const input = ([key, label, type, fallback]) => `<label>${label}
    <input name="${key}" type="${type}" ${type === "number" ? `step="${key === "length_meters" ? "0.1" : "1"}" min="0"` : ""}
      value="${esc(item ? item[key] : fallback ?? "")}" ${key === "name" ? "required" : ""}></label>`;
  const cell = (x, [key]) => key === "avatar_color"
    ? `<span class="swatch" style="background:${esc(x[key])}"></span>` : esc(x[key]);
  const columns = spec.fields.filter(([key]) => !["image_url", "default_speed", "default_brake"].includes(key));
  paint($(`#${kind}`), `
    <div class="panel"><h2>${item ? `${spec.title} bearbeiten` : `${spec.title} anlegen`}</h2>
      <form class="editor" data-kind="${kind}" data-id="${item?.id ?? ""}">${spec.fields.map(input).join("")}
        <button class="primary">Speichern</button>
        ${item ? `<button type="button" data-act="edit" data-kind="${kind}">Abbrechen</button>` : ""}
      </form></div>
    <div class="scroll"><table><thead><tr>${kind === "cars" ? "<th>Bild</th><th>Werte</th>" : ""}
      ${columns.map(([, label]) => `<th>${label}</th>`).join("")}<th></th></tr></thead><tbody>
      ${state[kind].map((x) => `<tr>
        ${kind === "cars" ? `<td>${picture(x, "car-list")}</td><td>${values(x.default_speed, x.default_brake)}</td>` : ""}
        ${columns.map((f) => `<td>${cell(x, f)}</td>`).join("")}
        <td><button class="small" data-act="edit" data-kind="${kind}" data-id="${x.id}">Bearbeiten</button>
          <button class="small" data-act="delete" data-kind="${kind}" data-id="${x.id}">Löschen</button></td>
      </tr>`).join("")}
    </tbody></table></div>`);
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
      ${lapChart(race)}` : '<p class="muted">Noch keine Rennen gefahren.</p>'}
    <h2>Streckenrekorde</h2>
    ${table(["Strecke", "Zeit", "Fahrer", "Auto"], stats.records.map((r) => [esc(r.track), secs(r.ms), esc(r.driver), esc(r.car)]))}
    <h2>Fahrer</h2>
    ${table(["Fahrer", "Rennen", "Siege", "Podest", "Runden", "Ø Runde", "Beste", "Unfälle / 10 Rd."], stats.drivers.map((d) =>
      [esc(d.name), d.races, d.wins, d.podiums, d.laps, secs(d.avg_ms), secs(d.best_ms), String(d.crashes_per_10).replace(".", ",")]))}
    <h2>Autos</h2>
    ${table(["Auto", "Rennen", "Runden", "Siegquote"], stats.cars.map((c) => [esc(c.name), c.races, c.laps, `${c.win_rate} %`]))}
    <h2>Schnellstes Auto je Strecke</h2>
    ${table(["Strecke", "Auto", "Zeit", "Fahrer"], stats.car_tracks.map((c) => [esc(c.track), esc(c.car), secs(c.ms), esc(c.driver)]))}`);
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
      <p class="muted">Für die Fahrer in den Reglern bereitet die App die Sätze im Hintergrund vor. Online-Stimmen nutzen eine inoffizielle Schnittstelle (auf eigenes Risiko) und schicken jeden neuen Satz samt Namen an Microsoft. Schon gesprochene Sätze liegen auf dem PC.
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
  "calib-ready": () => api("calibration/ready"),
  "calib-done": () => api("calibration/done"),
  "calib-cancel": () => api("calibration/cancel"),
  "apply-suggestion": async () => {
    await api("calibration/apply", "POST",
      { speeds: Object.fromEntries(suggestion.cars.map((c) => [c.car_id, c.suggested_speed])) });
    toast("Speed-Werte gespeichert.");
  },
  edit: (el) => { editing[el.dataset.kind] = Number(el.dataset.id) || null; delete cache[el.dataset.kind]; render(); },
  delete: (el) => {
    const item = state[el.dataset.kind].find((x) => x.id === Number(el.dataset.id));
    if (confirm(`„${item.name}“ löschen? Alte Rennergebnisse bleiben erhalten.`)) {
      return api(`${el.dataset.kind}/${item.id}`, "DELETE");
    }
  },
};

document.addEventListener("click", (event) => {
  const nav = event.target.closest("#tabs button");
  if (nav) return show(nav.dataset.tab);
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
  } else if (el.dataset.setup || el.dataset.slot) {
    const setup = structuredClone(state.setup);
    const value = el.type === "checkbox" ? el.checked
      : el.dataset.setup === "mode" ? el.value
      : el.value === "" ? null : Number(el.value);
    if (el.dataset.slot) setup.slots[el.dataset.slot][el.dataset.key] = value;
    else setup[el.dataset.setup] = value;
    if (el.dataset.setup === "mode") setup.target = value === "laps" ? 10 : 180;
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
  const data = new FormData(form);
  try {
    if (form.id === "voice-form") {
      await api("commentary", "PUT", voiceForm());
      await renderVoice();
      toast("Gespeichert.");
    } else if (form.id === "calib-form") {
      await api("calibration/start", "POST", {
        driver_id: Number(data.get("driver_id")),
        controller: Number(data.get("controller")),
        laps: Number(data.get("laps")),
        speed: data.get("speed") ? Number(data.get("speed")) : null,
        car_ids: data.getAll("car").map(Number),
        track_id: state.setup.track_id,
      });
    } else {
      const { kind, id } = form.dataset;
      await api(id ? `${kind}/${id}` : kind, id ? "PUT" : "POST", Object.fromEntries(data));
      editing[kind] = null;
      delete cache[kind];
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
