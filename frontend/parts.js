"use strict";
/* Track pieces we own: the set as the base, more pieces on top, each with a picture,
   article number and count. Every piece counts as one of the planner's pieces (or as
   none, for accessories), and the planner plans with the sum per piece.

   Uses from app.js at run time: api, toast, esc, $. */

const parts = (() => {
  let data = null; // {types, known, parts, totals, synced}
  let editing = null; // the piece in the dialog, null = new piece
  let photo = null; // {blob, url} chosen in the dialog, "remove" = back to the drawing
  const GROUPS = ["Geraden", "Weichen", "Kurven", "Steilkurven"];
  const OTHER = "Nicht planbar";
  const el = (id) => document.getElementById(id);

  const typeOf = (id) => data.types.find((t) => t.id === id);
  const groupOf = (part) => typeOf(part.plan_type)?.group ?? OTHER;
  const cm = (n) => `${String(Math.round(n * 10) / 10).replace(".", ",")} cm`;
  const size = (t) => (t.kind === "C" ? `Radius ${cm(t.r)} · ${t.ang}°` : `${cm(t.len)} lang`);

  /* ---------- drawings: every piece to the same scale, seen from above ---------- */

  const VIEW_W = 80, VIEW_H = 46; // cm shown in a picture
  const HALF = 9.9, LANE = 4.95;
  const SURFACE = "#2b313b", EDGE = "#4a5464", SLOT = "#0b0d10", CURB_A = "#e10600", CURB_B = "#eef1f6";

  const arc = (r, a0, a1) => {
    const p = (a) => [r * Math.cos(a), r * Math.sin(a)];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return { x0, y0, x1, y1, large: Math.abs(a1 - a0) > Math.PI ? 1 : 0 };
  };
  const f = (n) => n.toFixed(2);

  function curveSvg(t) {
    const span = (t.ang * Math.PI) / 180;
    const a0 = -Math.PI / 2 - span / 2, a1 = -Math.PI / 2 + span / 2;
    const ring = (r1, r2) => {
      const o = arc(r2, a0, a1), i = arc(r1, a1, a0);
      return `M${f(o.x0)} ${f(o.y0)}A${r2} ${r2} 0 ${o.large} 1 ${f(o.x1)} ${f(o.y1)}L${f(i.x0)} ${f(i.y0)}A${r1} ${r1} 0 ${i.large} 0 ${f(i.x1)} ${f(i.y1)}Z`;
    };
    const line = (r) => {
      const a = arc(r, a0, a1);
      return `M${f(a.x0)} ${f(a.y0)}A${r} ${r} 0 ${a.large} 1 ${f(a.x1)} ${f(a.y1)}`;
    };
    /* centre the piece: middle of its outer and inner reach */
    const top = -(t.r + HALF), bottom = -(t.r - HALF) * Math.cos(span / 2);
    const cy = (top + bottom) / 2;
    const bank = t.bank
      ? `<path d="${ring(t.r + HALF - 2.2, t.r + HALF)}" fill="${CURB_B}"/><path d="${line(t.r + HALF - 1.1)}" stroke="${CURB_A}" stroke-width="2.2" stroke-dasharray="3 3" fill="none"/>`
      : "";
    return `<g transform="translate(${VIEW_W / 2} ${f(VIEW_H / 2 - cy)})">
      <path d="${ring(t.r - HALF, t.r + HALF)}" fill="${SURFACE}" stroke="${EDGE}" stroke-width=".6"/>${bank}
      <path d="${line(t.r - LANE)}" stroke="${SLOT}" stroke-width="1" fill="none"/>
      <path d="${line(t.r + LANE)}" stroke="${SLOT}" stroke-width="1" fill="none"/></g>`;
  }

  function straightSvg(t) {
    const x = (VIEW_W - t.len) / 2, y = VIEW_H / 2;
    const body = `<rect x="${f(x)}" y="${f(y - HALF)}" width="${f(t.len)}" height="${HALF * 2}" fill="${SURFACE}" stroke="${EDGE}" stroke-width=".6"/>`;
    const slot = (y0, y1) => `<path d="M${f(x)} ${f(y0)}L${f(x + t.len)} ${f(y1)}" stroke="${SLOT}" stroke-width="1"/>`;
    if (t.cross) return body + slot(y - LANE, y + LANE) + slot(y + LANE, y - LANE);
    let extra = "";
    if (t.kind === "W") {
      /* a switch: the lanes can change over in the middle */
      const mid = x + t.len / 2;
      const change = (from, to) => `<path d="M${f(mid - 14)} ${f(from)}C${f(mid)} ${f(from)} ${f(mid)} ${f(to)} ${f(mid + 14)} ${f(to)}" stroke="${SLOT}" stroke-width="1" fill="none"/>`;
      if (t.side !== "right") extra += change(y + LANE, y - LANE);
      if (t.side !== "left") extra += change(y - LANE, y + LANE);
      extra += `<rect x="${f(mid - 2)}" y="${f(y - HALF - 3)}" width="4" height="3" rx=".6" fill="#ffc533"/>`;
    }
    if (t.cu) {
      extra += `<rect x="${f(x + t.len / 2 - 7)}" y="${f(y - HALF - 9)}" width="14" height="8" rx="1.2" fill="#1f252e" stroke="${EDGE}" stroke-width=".6"/>
        <path d="M${f(x + 2)} ${f(y - HALF)}v${HALF * 2}" stroke="${CURB_B}" stroke-width="1.2" stroke-dasharray="1.5 1.5"/>`;
    }
    return body + slot(y - LANE, y - LANE) + slot(y + LANE, y + LANE) + extra;
  }

  function otherSvg() {
    const x = VIEW_W / 2, y = VIEW_H / 2;
    return `<rect x="${x - 17}" y="${y - HALF}" width="34" height="${HALF * 2}" fill="${SURFACE}" stroke="${EDGE}" stroke-width=".6" stroke-dasharray="2 1.5"/>
      <text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="11" font-weight="700" fill="#a4aebf">?</text>`;
  }

  function drawing(planType) {
    const t = typeOf(planType);
    const inner = !t ? otherSvg() : t.kind === "C" ? curveSvg(t) : straightSvg(t);
    return `<svg viewBox="0 0 ${VIEW_W} ${VIEW_H}" role="img" aria-label="Zeichnung ${esc(t?.name ?? "Zubehör")}">${inner}</svg>`;
  }

  const picture = (part) => (part.image_url
    ? `<img src="${esc(part.image_url)}" alt="${esc(part.name)}" loading="lazy">`
    : drawing(part.plan_type));

  /* ---------- page ---------- */

  const order = (part) => {
    const g = groupOf(part);
    const gi = g === OTHER ? GROUPS.length : GROUPS.indexOf(g);
    const ti = data.types.findIndex((t) => t.id === part.plan_type);
    return [gi, ti, part.builtin ? 0 : 1, part.id];
  };
  const byOrder = (a, b) => {
    const x = order(a), y = order(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };

  function tile(part) {
    const t = typeOf(part.plan_type);
    const total = data.totals[part.plan_type];
    const shared = t && data.parts.some((p) => p !== part && p.plan_type === part.plan_type && p.count);
    const role = !t ? "nur im Bestand, plant der Planer nicht"
      : part.builtin ? size(t) : `zählt als ${t.name}`;
    return `<article class="part${part.count ? "" : " none"}" data-part="${part.id}">
      <button class="part-pic" data-parts="edit" data-id="${part.id}" aria-label="${esc(part.name)} bearbeiten">${picture(part)}</button>
      <div class="part-text">
        <b>${esc(part.name)}</b>
        <span class="part-art">Art.-Nr. ${esc(part.art)}${part.builtin ? ' <span class="badge">Set</span>' : ""}</span>
        <small class="muted">${esc(role)}${shared ? ` · im Planer zusammen ${total}` : ""}</small>
        ${part.note ? `<small class="part-note">${esc(part.note)}</small>` : ""}
      </div>
      <div class="part-count">
        <button class="small" data-parts="minus" data-id="${part.id}" aria-label="Eins weniger" ${part.count ? "" : "disabled"}>−</button>
        <output aria-label="Anzahl">${part.count}</output>
        <button class="small" data-parts="plus" data-id="${part.id}" aria-label="Eins mehr">+</button>
      </div>
    </article>`;
  }

  function summary() {
    const own = data.parts.reduce((n, p) => n + p.count, 0);
    const plannable = Object.values(data.totals).reduce((n, c) => n + c, 0);
    const metres = data.types.reduce((m, t) => m + (data.totals[t.id] || 0) * (t.kind === "C" ? (t.r * t.ang * Math.PI) / 180 : t.len), 0) / 100;
    return `<b>${own}</b> Teile im Bestand · <b>${plannable}</b> davon plant der Planer ein · zusammen <b>${metres.toFixed(1).replace(".", ",")} m</b> Fahrbahn`;
  }

  function render() {
    const root = el("parts-list");
    if (!root || !data) return;
    el("parts-summary").innerHTML = summary();
    const sorted = [...data.parts].sort(byOrder);
    root.innerHTML = [...GROUPS, OTHER].map((g) => {
      const items = sorted.filter((p) => groupOf(p) === g);
      if (!items.length) return "";
      const count = items.reduce((n, p) => n + p.count, 0);
      return `<h2>${g} <span class="muted">${count}</span></h2><div class="parts-grid">${items.map(tile).join("")}</div>`;
    }).join("");
  }

  async function load() {
    data = await api("parts", "GET");
    render();
  }

  /* tell the planner (if it is open) about the new parts list */
  function changed() {
    window.dispatchEvent(new CustomEvent("parts-changed", { detail: data.totals }));
    document.getElementById("planer-frame")?.contentWindow?.postMessage({ type: "parts-changed" }, location.origin);
  }

  async function step(id, delta) {
    const part = data.parts.find((p) => p.id === id);
    const count = Math.max(0, Math.min(999, part.count + delta));
    if (count === part.count) return;
    part.count = count; // shown at once, the server follows
    render();
    await api(`parts/${id}`, "PATCH", { count });
    await load();
    changed();
  }

  /* ---------- dialog ---------- */

  function typeOptions(selected) {
    const groups = GROUPS.map((g) => `<optgroup label="${g}">${data.types.filter((t) => t.group === g)
      .map((t) => `<option value="${t.id}" ${t.id === selected ? "selected" : ""}>${esc(t.name)} · ${esc(size(t))}</option>`).join("")}</optgroup>`);
    return `<option value="" ${selected ? "" : "selected"}>Nicht planbar (Zubehör, nur im Bestand)</option>${groups.join("")}`;
  }

  function open(part) {
    editing = part;
    photo = null;
    const form = el("part-form");
    form.reset();
    form.art.value = part?.art ?? "";
    form.name.value = part?.name ?? "";
    form.count.value = part?.count ?? 1;
    form.note.value = part?.note ?? "";
    form.plan_type.innerHTML = typeOptions(part?.plan_type ?? "");
    form.plan_type.disabled = !!part?.builtin;
    el("part-type-hint").textContent = part?.builtin
      ? "Teil aus dem Set: steht immer für dieses Planer-Teil."
      : "Damit der Planer eine Schiene einbauen kann, muss sie einem Planer-Teil mit gleichen Maßen entsprechen.";
    el("part-known").innerHTML = data.known.map((k) => `<option value="${esc(k.art)}">${esc(k.name)}</option>`).join("");
    el("part-title").textContent = part ? "Schiene bearbeiten" : "Schiene hinzufügen";
    el("part-delete").hidden = !part || part.builtin;
    preview();
    el("part-dialog").showModal();
    (part ? form.count : form.art).focus();
  }

  function preview() {
    const form = el("part-form");
    const url = photo && photo !== "remove" ? photo.url : photo === "remove" ? "" : editing?.image_url ?? "";
    el("part-preview").innerHTML = url ? `<img src="${esc(url)}" alt="Foto">` : drawing(form.plan_type.value);
    el("part-photo-remove").hidden = !url;
    el("part-photo-label").textContent = url ? "Anderes Foto" : "Foto aufnehmen oder wählen";
  }

  /* photos are made smaller before they go to the server */
  async function shrink(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  }

  async function submit(event) {
    event.preventDefault();
    const form = el("part-form");
    const body = {
      art: form.art.value.trim(),
      name: form.name.value.trim(),
      plan_type: editing?.builtin ? editing.plan_type : form.plan_type.value,
      count: Number(form.count.value) || 0,
      note: form.note.value.trim(),
    };
    const saved = editing ? await api(`parts/${editing.id}`, "PUT", body) : await api("parts", "POST", body);
    if (photo === "remove") await api(`parts/${saved.id}/image`, "DELETE");
    else if (photo) {
      const res = await fetch(`/api/parts/${saved.id}/image`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: photo.blob });
      if (!res.ok) toast((await res.json().catch(() => ({}))).detail || "Foto nicht gespeichert");
    }
    el("part-dialog").close();
    toast(editing ? "Schiene gespeichert" : "Schiene hinzugefügt");
    await load();
    changed();
  }

  async function onClick(event) {
    const button = event.target.closest("[data-parts]");
    if (!button) return;
    const id = Number(button.dataset.id);
    const action = button.dataset.parts;
    if (action === "add") open(null);
    else if (action === "edit") open(data.parts.find((p) => p.id === id));
    else if (action === "plus") step(id, 1);
    else if (action === "minus") step(id, -1);
    else if (action === "cancel") el("part-dialog").close();
    else if (action === "photo-remove") {
      photo = "remove";
      preview();
    } else if (action === "delete" && editing && confirm(`„${editing.name}“ aus dem Bestand löschen?`)) {
      await api(`parts/${editing.id}`, "DELETE");
      el("part-dialog").close();
      await load();
      changed();
    }
  }

  function onInput(event) {
    const form = el("part-form");
    if (event.target === form.art) {
      /* a known article number fills in name and planner piece */
      const known = data.known.find((k) => k.art === form.art.value.trim());
      if (known && !editing?.builtin) {
        if (!form.name.value.trim() || data.known.some((k) => k.name === form.name.value)) form.name.value = known.name;
        form.plan_type.value = known.plan_type;
        preview();
      }
    } else if (event.target === form.plan_type) preview();
  }

  async function onPhoto(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const blob = await shrink(file);
      if (photo?.url) URL.revokeObjectURL(photo.url);
      photo = { blob, url: URL.createObjectURL(blob) };
      preview();
    } catch {
      toast("Das Bild lässt sich nicht lesen. Bitte ein JPG oder PNG nehmen.");
    }
    event.target.value = "";
  }

  return {
    init() {
      el("parts").addEventListener("click", onClick);
      el("part-dialog").addEventListener("click", onClick);
      el("part-form").addEventListener("submit", submit);
      el("part-form").addEventListener("input", onInput);
      el("part-photo").addEventListener("change", onPhoto);
      /* counts changed in the planner */
      addEventListener("message", (event) => {
        if (event.origin === location.origin && event.data?.type === "planer-parts" && !el("parts").hidden) load();
      });
    },
    shown: load,
  };
})();
