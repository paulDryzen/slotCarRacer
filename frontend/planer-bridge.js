"use strict";
/* Connects the track planner (streckenplaner/web, loaded unchanged) with the Slotcar Manager.
   Loaded as the last script of the planner page, so it shares the planner's global scope
   (state, store, serialize, deserialize, renderPlan, ...).

   - Every layout the planner generates or shows is stored in the app's database.
     The batch the planner creates by itself on opening is only kept if someone uses it.
   - "Layout speichern" in the planner marks it as a favourite in that database, so the
     saved list is the same on every PC.
   - window.carreraBridge lets the app's track browser draw plans and make building guides.
   - The parts list comes from the app's inventory (tab "Schienen"): the planner shows the
     sum per piece, and changes made here go back there. */
(() => {
  const request = async (path, method = "GET", body) => {
    const res = await fetch(`/api/${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`Fehler ${res.status}`);
    return res.json();
  };

  document.documentElement.dataset.theme = "dark";

  let touched = false;
  for (const kind of ["pointerdown", "keydown"]) {
    addEventListener(kind, () => { touched = true; }, { capture: true });
  }

  /* the plan as a small picture for the browser */
  function thumbnail(lay) {
    const canvas = document.createElement("canvas");
    renderPlan(canvas, lay, {
      cssW: 360, maxH: 240, col: colors(), labels: false, dpr: 1, pad: 6, compact: true,
      buy: buyMarks(lay.pieces),
    });
    return canvas.toDataURL("image/png");
  }

  /* centre line from the start line (Control Unit) on, at most ~180 points */
  function centreLine(lay) {
    const cu = lay.pieces.find((p) => p.id === "cu");
    const start = cu ? cu.s0 : 0;
    const points = lay.samples
      .map((p) => ({ x: p.x, y: p.y, s: (((p.s - start) % lay.total) + lay.total) % lay.total }))
      .sort((a, b) => a.s - b.s);
    const step = Math.max(1, Math.ceil(points.length / 180));
    return points.filter((_, i) => i % step === 0).map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]);
  }

  const sent = new Set(); // sigs already in the database
  async function upload(lay, { favorite = false, name, source = "generiert" } = {}) {
    if (!lay || !lay.pieces || !lay.pieces.length) return null;
    const record = serialize(lay, (name || lay.savedName || defaultName(lay)).slice(0, 80));
    delete record.id;
    if (!favorite && sent.has(record.sig)) return null;
    sent.add(record.sig);
    const full = deserialize(record);
    if (!full) return null;
    if (lay.createdAt) record.createdAt = lay.createdAt;
    return request("layouts", "POST", {
      data: record, name: record.name, source, favorite,
      thumb: thumbnail(full), path: centreLine(full), extra_parts: buyCount(full.used),
    });
  }
  const quietly = (promise) => promise.catch((error) => console.warn("Strecke nicht gespeichert:", error));

  /* every generated batch ... */
  let batch = state.batch;
  Object.defineProperty(state, "batch", {
    configurable: true,
    enumerable: true,
    get: () => batch,
    set(value) {
      batch = value;
      if (value && touched) value.list.forEach((lay) => quietly(upload(lay)));
    },
  });
  /* ... and every layout that is shown: picked variant, own build, swapped pieces */
  const showCurrentOriginal = window.showCurrent;
  window.showCurrent = function (...args) {
    showCurrentOriginal.apply(this, args);
    const lay = current();
    if (lay && touched) quietly(upload(lay, { source: lay.custom ? "gespeichert" : "generiert" }));
    updateStar();
  };

  /* a star next to the plan title: keep this layout as a favourite, for good */
  const favourites = new Map(); // sig -> layout id in the database
  const sigOf = (lay) => serialize(lay, "x").sig;
  const star = document.createElement("button");
  star.type = "button";
  star.className = "btn gen-only carrera-star";
  document.querySelector("#planTitle")?.after(star);
  const style = document.createElement("style");
  style.textContent = `.carrera-star { margin-left: 10px; font-weight: 700; }
    .carrera-star.on { color: var(--accent); border-color: var(--accent); }
    .plan-head h2 { display: inline-block; }
    .carrera-note { margin: 2px 0 8px; font-size: 12px; color: var(--muted); }`;
  document.head.append(style);
  function updateStar() {
    const lay = current();
    star.hidden = !lay;
    if (!lay) return;
    const on = favourites.has(sigOf(lay));
    star.classList.toggle("on", on);
    star.textContent = on ? "★ Favorit" : "☆ Als Favorit merken";
    star.title = on ? "Ist in den Favoriten. Klicken nimmt sie wieder heraus." : "Diese Strecke für immer in den Favoriten behalten";
  }
  star.addEventListener("click", async () => {
    const lay = current();
    if (!lay) return;
    star.disabled = true;
    try {
      const id = favourites.get(sigOf(lay));
      if (id) {
        await request(`layouts/${id}`, "PATCH", { favorite: false });
        favourites.delete(sigOf(lay));
        setAct("Aus den Favoriten genommen. Die Strecke bleibt im Streckenbrowser.");
      } else {
        const saved = await upload(lay, { favorite: true, source: lay.custom ? "gespeichert" : "generiert" });
        if (saved) favourites.set(saved.sig, saved.id);
        setAct("Als Favorit gespeichert. Im Streckenbrowser unter „★ Favoriten“.", "ok");
      }
      updateStar();
      refreshSaved();
    } catch (error) {
      setAct("Konnte den Favoriten nicht speichern.", true);
    } finally {
      star.disabled = false;
    }
  });

  /* the planner's "saved layouts" now live in the app database (favourites) */
  let refreshTimer = null;
  function refreshSaved() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => {
      try {
        const { items } = await request("layouts?filter=favorite&full=1&limit=1000");
        store.items = items.map((x) => ({ ...x.data, id: String(x.id), name: x.name }));
        items.forEach((x) => sent.add(x.sig));
        favourites.clear();
        items.forEach((x) => favourites.set(x.sig, x.id));
        updateStar();
        store.ready = true;
        renderSaved();
        updateActions();
      } catch (error) {
        setAct("Gespeicherte Strecken sind gerade nicht erreichbar.", true);
      }
    }, 150);
  }
  store.kind = "db";
  store.memOnly = false;
  store.col = {
    doc: (id) => ({
      async set(body) {
        const lay = deserialize({ ...body, id });
        if (!lay) throw new Error("ungültig");
        lay.createdAt = body.createdAt;
        await upload(lay, { favorite: true, name: body.name, source: "gespeichert" });
        refreshSaved();
      },
      async delete() { // only leaves the favourites, the layout stays in the browser
        await request(`layouts/${id}`, "PATCH", { favorite: false });
        refreshSaved();
      },
    }),
  };
  const renderSavedOriginal = window.renderSaved;
  window.renderSaved = function (...args) {
    renderSavedOriginal.apply(this, args);
    const where = document.querySelector("#savedWhere");
    if (where) where.textContent = "In der Carrera-Datenbank, auf jedem PC gleich. Alle erzeugten Strecken stehen im Streckenbrowser.";
  };
  refreshSaved();

  /* ---------- parts list shared with the app's inventory ---------- */

  let inventory = null; // the last answer of /api/parts

  function showCounts(totals) {
    const before = JSON.stringify(state.inv);
    for (const t of TYPES) state.inv[t.id] = Math.min(t.max || 999, totals[t.id] ?? 0);
    if (JSON.stringify(state.inv) === before) return false;
    save();
    renderParts();
    updateUsed(state.hi >= 0 ? state.hist[state.hi] : null);
    if (!B.on) showCurrent();
    renderVariants();
    return true;
  }

  async function loadInventory() {
    inventory = await request("parts");
    if (!inventory.synced) {
      /* the first time: the counts this planner had so far become the inventory */
      await request("parts/planner-counts", "POST", { counts: state.inv, as_set: true });
      inventory = await request("parts");
    }
    if (showCounts(inventory.totals) && !touched) generate(); // the first batch fits the real parts
  }

  let pushing = null;
  function pushCounts(counts) {
    clearTimeout(pushing);
    pushing = setTimeout(async () => {
      try {
        await request("parts/planner-counts", "POST", { counts });
        inventory = await request("parts");
        parent.postMessage({ type: "planer-parts" }, location.origin);
      } catch (error) {
        console.warn("Bestand nicht gespeichert:", error);
      }
    }, 400);
  }

  /* runs after the planner's own handlers (they were added first) */
  document.addEventListener("click", (event) => {
    if (event.target.closest(".stepper button[data-id]")) pushCounts({ ...state.inv });
  });
  $("#resetInv").addEventListener("click", () => {
    /* the set's pieces back to the set's numbers; pieces added in the app stay */
    if (!inventory) return;
    const counts = {};
    for (const t of TYPES) {
      const added = inventory.parts.filter((p) => !p.builtin && p.plan_type === t.id).reduce((n, p) => n + p.count, 0);
      counts[t.id] = t.def + added;
    }
    showCounts(counts);
    pushCounts(counts);
  });
  addEventListener("message", (event) => {
    if (event.origin === location.origin && event.data?.type === "parts-changed") {
      loadInventory().catch((error) => console.warn("Bestand nicht geladen:", error));
    }
  });
  const note = document.createElement("p");
  note.className = "carrera-note";
  note.textContent = "Derselbe Bestand wie unter „Schienen“ in der App. Dort lassen sich weitere Schienen mit Foto eintragen.";
  $("#groups").before(note);
  loadInventory().catch((error) => console.warn("Bestand nicht geladen:", error));

  /* for the app's track browser */
  window.carreraBridge = {
    draw(canvas, record, width, maxHeight) {
      const lay = deserialize(record);
      if (!lay) return false;
      renderPlan(canvas, lay, {
        cssW: width, maxH: maxHeight, col: colors(), labels: true, dpr: window.devicePixelRatio || 1,
        W: lay.W, D: lay.D, cut: lay.cut, box: true, buy: buyMarks(lay.pieces),
      });
      return true;
    },
    /* only the track (no room, no grid) for the race view, with the mapping from planner
       coordinates (cm, y up) to picture coordinates, so the app can put the cars on it */
    raceTrack(record, cssW, maxH, dpr) {
      const lay = deserialize(record);
      if (!lay) return null;
      const m = HW + (lay.buf || 0) + 2;
      const xs = lay.samples.map((q) => q.x), ys = lay.samples.map((q) => q.y);
      const [x0, x1, y0, y1] = [Math.min(...xs) - m, Math.max(...xs) + m, Math.min(...ys) - m, Math.max(...ys) + m];
      const pad = 4;
      let scale = (cssW - 2 * pad) / (x1 - x0);
      if ((y1 - y0) * scale + 2 * pad > maxH) scale = (maxH - 2 * pad) / (y1 - y0);
      const cssH = Math.round((y1 - y0) * scale + 2 * pad);
      const ox = (cssW - (x1 - x0) * scale) / 2 - x0 * scale, oy = pad + y1 * scale;
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const g = canvas.getContext("2d"), col = colors();
      g.setTransform(dpr * scale, 0, 0, -dpr * scale, dpr * ox, dpr * oy);
      drawGroup(g, lay.pieces.filter((p) => !(p.elev > 0)), col, lay, false, scale);
      drawGroup(g, lay.pieces.filter((p) => p.elev > 0), col, lay, true, scale);
      /* driving direction */
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.strokeStyle = "rgba(255,255,255,.7)";
      g.lineWidth = 1.4;
      g.lineCap = "round";
      const step = Math.max(140, lay.total / 6);
      for (let s = step * 0.6; s < lay.total; s += step) {
        const q = lay.samples.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
        if (lay.pieces[q.pi].id === "cu") continue;
        const [x, y] = [ox + q.x * scale, oy - q.y * scale], a = -q.h * D2R, L = Math.max(3, 2.2 * scale);
        g.beginPath();
        g.moveTo(x - L * Math.cos(a) + L * 0.54 * Math.sin(a), y - L * Math.sin(a) - L * 0.54 * Math.cos(a));
        g.lineTo(x, y);
        g.lineTo(x - L * Math.cos(a) - L * 0.54 * Math.sin(a), y - L * Math.sin(a) + L * 0.54 * Math.cos(a));
        g.stroke();
      }
      /* Check Lanes as share of the lap from the start of the Control Unit track (where the ring path starts) */
      const cu = lay.pieces.find((p) => p.id === "cu");
      const start = cu ? cu.s0 : 0;
      const checks = lay.pieces.filter((p) => p.id === "cl")
        .map((p) => ((((p.s0 + p.s1) / 2 - start) % lay.total) + lay.total) % lay.total / lay.total)
        .sort((a, b) => a - b);
      return { url: canvas.toDataURL("image/png"), w: cssW, h: cssH, scale, ox, oy, checks };
    },
    parts(record) {
      const counts = {};
      for (const p of record.pieces) counts[p.id] = (counts[p.id] || 0) + 1;
      return TYPES.filter((t) => counts[t.id]).map((t) => ({
        name: t.name, code: t.code, article: t.art || "", count: counts[t.id],
        side: t.kind === "C" ? record.pieces.filter((p) => p.id === t.id && p.sign > 0).length : null,
      }));
    },
    guide(record, name, format) {
      return downloadGuide(deserialize(record), name, format);
    },
    open(record, name) {
      loadSaved({ ...record, name });
    },
  };
  parent.postMessage({ type: "planer-ready" }, location.origin);
})();
