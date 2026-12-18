"use strict";
/* Webcam picture with race overlays, full screen, race recordings and instant replays.

   Runs in the browser of the PC the camera is plugged into. The picture is drawn into a
   canvas together with the overlays, so a recording shows the same as the screen.
   Recordings go to the server piece by piece (data/videos), so a closed window loses
   at most the last few seconds.

   Uses from app.js / commentator.js at run time: state, received, api, toast, esc, secs,
   clock, ink, gapText, commentator. */

const camera = (() => {
  const SETTINGS_KEY = "camera";
  const settings = Object.assign(
    { on: false, device: "", quality: "720", record: true, replays: true },
    JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"));
  const save = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

  const SIZES = { 720: [1280, 720], 1080: [1920, 1080] };
  const BITRATE = { 720: 3_000_000, 1080: 6_000_000 };
  const FPS = 30;
  const BUFFER_FPS = 12; // frames per second kept for replays
  const BUFFER_MS = 15000; // replays can reach this far back
  const AFTER_CRASH_MS = 2000; // replays also show what happened right after
  const RACE_TAIL_MS = 8000; // the recording keeps running this long after the result

  const el = (id) => document.getElementById(id);
  let W = 1280, H = 720, k = 1;
  let canvas, ctx, src, sctx, video;
  let stream = null;
  let running = false;
  let problem = "";
  let ticker = null;

  const frames = []; // replay buffer: {t, blob} JPEG pictures of the camera alone
  let buffering = 0;
  const trackImage = new Image(); // the planner's drawing of the track, for the test picture
  let lastFrameAt = 0;
  const replays = []; // waiting to be shown
  let replay = null; // being shown
  let rec = null; // recording in progress
  let recordedKey = null; // the race whose recording is already done
  let banner = null; // {text, color, until}
  let subtitle = { text: "", at: 0 };
  let lastLine = "";

  /* ---------- camera ---------- */

  async function startCamera() {
    stopStream();
    problem = "";
    if (settings.device !== "test") {
      if (!navigator.mediaDevices?.getUserMedia) {
        problem = "Die Kamera geht nur im Browser des PCs, an dem sie steckt (Adresse http://localhost:…).";
      } else {
        const [w, h] = SIZES[settings.quality];
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              deviceId: settings.device ? { exact: settings.device } : undefined,
              width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: FPS },
            },
          });
          video.srcObject = stream;
          await video.play();
        } catch (error) {
          problem = error.name === "NotAllowedError"
            ? "Der Browser darf die Kamera nicht benutzen. Oben in der Adressleiste erlauben."
            : "Keine Kamera gefunden. Ist sie eingesteckt und nicht in einem anderen Programm offen?";
          stream = null;
        }
      }
    }
    [W, H] = SIZES[settings.quality];
    k = H / 720;
    canvas.width = src.width = W;
    canvas.height = src.height = H;
    running = true;
    ticker.postMessage("go");
    listDevices();
    updateUI();
  }

  function stopStream() {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) video.srcObject = null;
  }

  async function stopCamera() {
    if (rec) await stopRecording();
    running = false;
    ticker.postMessage("stop");
    stopStream();
    frames.length = 0;
    replays.length = 0;
    replay = null;
    updateUI();
  }

  async function listDevices() {
    const select = el("cam-device");
    if (!select || !navigator.mediaDevices?.enumerateDevices) return;
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const choices = [["", "Standard-Kamera"],
      ...devices.filter((d) => d.deviceId).map((d, i) => [d.deviceId, d.label || `Kamera ${i + 1}`]),
      ["test", "Testbild (ohne Kamera)"]];
    select.innerHTML = choices.map(([id, label]) =>
      `<option value="${esc(id)}" ${id === settings.device ? "selected" : ""}>${esc(label)}</option>`).join("");
  }

  /* ---------- drawing ---------- */

  function tick() {
    if (!running) return;
    const now = performance.now();
    drawSource(now);
    ctx.drawImage(src, 0, 0);
    if (replay) drawReplay(now);
    drawOverlay(now);
    if (settings.replays && now - lastFrameAt >= 1000 / BUFFER_FPS) {
      lastFrameAt = now;
      keepFrame(now);
    }
    followRace(now);
  }

  /* the camera picture, filling the frame; a test picture without a camera */
  function drawSource(now) {
    if (stream && video.readyState >= 2 && video.videoWidth) {
      const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
      const w = video.videoWidth * scale, h = video.videoHeight * scale;
      sctx.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
      return;
    }
    sctx.fillStyle = "#101418";
    sctx.fillRect(0, 0, W, H);
    sctx.strokeStyle = "#1c232c";
    sctx.lineWidth = 1;
    for (let x = 0; x < W; x += 40 * k) { sctx.beginPath(); sctx.moveTo(x, 0); sctx.lineTo(x, H); sctx.stroke(); }
    for (let y = 0; y < H; y += 40 * k) { sctx.beginPath(); sctx.moveTo(0, y); sctx.lineTo(W, y); sctx.stroke(); }
    const ring = document.getElementById("ring-path");
    if (ring) {
      const [, , vw, vh] = (document.getElementById("ring").getAttribute("viewBox") || "0 0 320 180").split(/\s+/).map(Number);
      const scale = Math.min(W / vw, H / vh) * 0.8;
      sctx.save();
      sctx.translate((W - vw * scale) / 2, (H - vh * scale) / 2);
      sctx.scale(scale, scale);
      const href = ring.classList.contains("on-plan") && document.getElementById("ring-img").getAttribute("href");
      if (href) {
        if (trackImage.src !== href) trackImage.src = href;
        if (trackImage.complete) sctx.drawImage(trackImage, 0, 0, vw, vh);
      } else {
        sctx.strokeStyle = "#3a4452";
        sctx.lineWidth = 16;
        sctx.lineJoin = "round";
        sctx.stroke(new Path2D(ring.getAttribute("d")));
      }
      for (const dot of document.querySelectorAll("[data-dot]")) {
        const m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(dot.getAttribute("transform") || "");
        if (!m) continue;
        sctx.fillStyle = dot.querySelector("circle")?.getAttribute("fill") || "#999";
        sctx.beginPath();
        sctx.arc(+m[1], +m[2], 7, 0, Math.PI * 2);
        sctx.fill();
      }
      sctx.restore();
    }
    sctx.fillStyle = "#5b6676";
    sctx.font = `700 ${22 * k}px "Segoe UI", sans-serif`;
    sctx.textAlign = "center";
    sctx.fillText(problem ? "KEINE KAMERA" : "TESTBILD", W / 2, H - 70 * k);
    sctx.font = `${16 * k}px "Cascadia Mono", Consolas, monospace`;
    sctx.fillText(new Date().toLocaleTimeString("de-DE"), W / 2, H - 44 * k);
    sctx.textAlign = "left";
  }

  function box(x, y, w, h, fill, radius = 6 * k) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }

  function text(value, x, y, { font = "600 20px", color = "#eef1f6", align = "left", max } = {}) {
    const [weight, size] = font.split(" ");
    const mono = font.includes("mono");
    ctx.font = `${weight} ${parseFloat(size) * k}px ${mono ? '"Cascadia Mono", Consolas, monospace' : '"Segoe UI", sans-serif'}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    let s = String(value);
    if (max) while (s.length > 1 && ctx.measureText(s).width > max) s = s.slice(0, -2) + "…";
    ctx.fillText(s, x, y);
  }

  const PANEL = "rgba(10, 12, 16, 0.82)";
  const PURPLE = "#c18cff", GREEN = "#2fd67b", YELLOW = "#ffc533", RED = "#e10600";

  function drawOverlay(now) {
    const s = state;
    if (!s) return;
    ctx.save();
    if (s.race) {
      drawTower(s.race, s.phase);
      drawHeader(s, s.race, now);
      drawFastest(s.race);
      if (s.phase === "finished") drawWinner(s.race);
    } else {
      const track = s.tracks.find((t) => t.id === s.setup.track_id);
      box(24 * k, 24 * k, 360 * k, 44 * k, PANEL);
      text(`SLOTCAR · ${track?.name ?? ""}`, 40 * k, 46 * k, { font: "700 18px", max: 330 * k });
    }
    drawLights(s);
    drawBanner(now);
    drawSubtitle(now);
    ctx.restore();
  }

  function drawTower(race, phase) {
    const x = 24 * k, rowH = 42 * k, gap = 4 * k, w = 440 * k;
    const best = Math.min(...race.entries.map((e) => e.best ?? Infinity));
    race.entries.forEach((e, i) => {
      const y = 24 * k + i * (rowH + gap);
      box(x, y, w, rowH, PANEL);
      box(x, y, 44 * k, rowH, e.color);
      text(i + 1, x + 22 * k, y + rowH / 2, { font: "800 24px", color: ink(e.color), align: "center" });
      text(e.name, x + 56 * k, y + rowH / 2, { font: "700 20px", max: 150 * k });
      const tag = e.crash ? ["ABFLUG", RED] : e.in_pit ? ["BOX", YELLOW] : e.finished ? ["ZIEL", "#eef1f6"] : null;
      if (tag) text(tag[0], x + 214 * k, y + rowH / 2, { font: "800 13px", color: tag[1] });
      const lastColor = e.last_valid === false ? "#ff7b76" : e.last_ms && e.last_ms === best ? PURPLE
        : e.last_ms && e.last_ms === e.best ? GREEN : "#eef1f6";
      text(secs(e.last_ms), x + 340 * k, y + rowH / 2, { font: "600 18px mono", color: lastColor, align: "right" });
      const gapValue = i === 0 ? (race.mode === "forgive" ? `Ø ${secs(e.counted_ms && e.laps ? e.counted_ms / Math.max(1, e.laps - (e.struck_ms?.length ?? 0)) : null, 2)}` : `${e.laps} Rd`)
        : gapText(e.gap_ms, e.gap_laps);
      text(gapValue, x + w - 12 * k, y + rowH / 2, { font: "600 18px mono", color: "#a4aebf", align: "right" });
    });
  }

  function drawHeader(s, race, now) {
    const w = 330 * k, x = W - w - 24 * k, y = 24 * k;
    box(x, y, w, 92 * k, PANEL);
    const [flag, color] = s.phase === "finished" ? ["ERGEBNIS", "#eef1f6"] : s.phase === "finishing" ? ["ZIEL", "#eef1f6"]
      : s.phase === "false_start" ? ["FEHLSTART", YELLOW] : s.paused ? ["PAUSE", YELLOW]
      : s.phase === "running" ? ["GRÜN", GREEN] : ["START", YELLOW];
    box(x + 12 * k, y + 12 * k, 112 * k, 26 * k, color, 4 * k);
    text(flag, x + 68 * k, y + 25 * k, { font: "800 15px", color: "#0b0d10", align: "center" });
    text(race.track_name, x + 136 * k, y + 25 * k, { font: "600 16px", color: "#a4aebf", max: w - 148 * k });
    let progress;
    if (race.mode === "time") {
      const since = Date.now() - received;
      const live = ["running", "finishing"].includes(s.phase) && !s.paused;
      progress = `REST ${clock(race.target * 1000 - race.elapsed_ms - (live ? since : 0) + 999)}`;
    } else {
      const lead = Math.max(0, ...race.entries.map((e) => e.laps));
      progress = `RUNDE ${Math.min(lead + 1, race.target)}/${race.target}`;
    }
    text(progress, x + 12 * k, y + 64 * k, { font: "800 34px mono" });
  }

  function drawFastest(race) {
    const fastest = race.entries.filter((e) => e.best).sort((a, b) => a.best - b.best)[0];
    if (!fastest) return;
    const w = 330 * k, x = 24 * k, y = H - 24 * k - 64 * k;
    box(x, y, w, 64 * k, PANEL);
    text("SCHNELLSTE RUNDE", x + 14 * k, y + 18 * k, { font: "700 13px", color: "#a4aebf" });
    text(secs(fastest.best), x + 14 * k, y + 44 * k, { font: "800 26px mono", color: PURPLE });
    text(fastest.name, x + 150 * k, y + 44 * k, { font: "700 18px", max: w - 164 * k });
  }

  function drawWinner(race) {
    const winner = race.entries[0];
    if (!winner?.laps) return;
    const w = 560 * k, h = 96 * k, x = (W - w) / 2, y = H * 0.38;
    box(x, y, w, h, "rgba(10, 12, 16, 0.9)", 10 * k);
    box(x, y, w, 6 * k, winner.color, 3 * k);
    text("SIEGER", W / 2, y + 30 * k, { font: "800 16px", color: YELLOW, align: "center" });
    text(winner.name, W / 2, y + 64 * k, { font: "800 38px", align: "center", max: w - 40 * k });
  }

  function drawLights(s) {
    const starting = ["arming", "countdown", "false_start"].includes(s.phase);
    if (!starting && s.lights < 8) return;
    const on = s.lights === 1 || s.lights >= 8 ? 5 : s.lights >= 2 && s.lights <= 6 ? s.lights - 1 : 0;
    const r = 24 * k, step = 66 * k, cx = W / 2 - 2 * step, cy = 64 * k;
    box(cx - 44 * k, cy - 40 * k, 4 * step + 88 * k, s.phase === "false_start" ? 118 * k : 80 * k, PANEL, 12 * k);
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i < on ? "#ff1a10" : "#2a0b0a";
      ctx.beginPath();
      ctx.arc(cx + i * step, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (s.phase === "false_start") {
      text(`FEHLSTART – neuer Start in ${s.restart_in} s`, W / 2, cy + 52 * k, { font: "800 20px", color: YELLOW, align: "center" });
    }
  }

  function drawBanner(now) {
    if (!banner || now > banner.until) return;
    ctx.font = `800 ${30 * k}px "Segoe UI", sans-serif`;
    const w = ctx.measureText(banner.text).width + 60 * k, h = 58 * k, x = (W - w) / 2, y = H * 0.24;
    box(x, y, w, h, banner.color, 8 * k);
    text(banner.text, W / 2, y + h / 2, { font: "800 30px", color: banner.ink ?? "#fff", align: "center" });
  }

  function drawSubtitle(now) {
    const line = commentator.lines?.[0] ?? "";
    if (line !== lastLine) {
      lastLine = line;
      subtitle = { text: line, at: now };
    }
    if (!subtitle.text || now - subtitle.at > 6000) return;
    ctx.font = `600 ${22 * k}px "Segoe UI", sans-serif`;
    const maxW = W * (replay ? 0.44 : 0.62), words = subtitle.text.split(" "), lines = [""];
    for (const word of words) {
      const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
      if (ctx.measureText(next).width > maxW && lines[lines.length - 1]) lines.push(word);
      else lines[lines.length - 1] = next;
    }
    const shown = lines.slice(0, 2);
    const w = Math.max(...shown.map((l) => ctx.measureText(l).width)) + 40 * k, h = shown.length * 30 * k + 18 * k;
    /* during a replay (bottom right) the line moves to the left, above the fastest lap */
    const x = replay ? 24 * k : (W - w) / 2;
    const y = replay ? H - 112 * k - h : H - 24 * k - h;
    box(x, y, w, h, "rgba(0, 0, 0, 0.7)", 8 * k);
    shown.forEach((l, i) => text(l, x + w / 2, y + 24 * k + i * 30 * k, { font: "600 22px", align: "center" }));
  }

  /* ---------- instant replays ---------- */

  function keepFrame(now) {
    if (buffering > 2) return; // the PC is busy: skip a frame rather than pile up work
    buffering++;
    const small = new OffscreenCanvas(640, 360);
    small.getContext("2d").drawImage(src, 0, 0, 640, 360);
    small.convertToBlob({ type: "image/jpeg", quality: 0.75 }).then((blob) => {
      frames.push({ t: now, blob });
      while (frames.length && frames[0].t < now - BUFFER_MS) frames.shift();
    }).finally(() => buffering--);
  }

  function queueReplay(e) {
    const race = state?.race;
    setTimeout(() => {
      const end = performance.now();
      /* a crash found by its slow lap happened earlier than the message: look further back */
      const back = e.detection === "manual" ? 8000 + AFTER_CRASH_MS : BUFFER_MS;
      const clip = frames.filter((f) => f.t >= end - back);
      if (clip.length < BUFFER_FPS * 2) return;
      replays.push({ clip, title: `ABFLUG · ${e.driver}`, detail: `R${e.controller} · Runde ${e.lap}`,
        key: race?.started_at ?? "", color: race?.entries.find((x) => x.controller === e.controller)?.color ?? RED });
      if (!replay) nextReplay();
    }, AFTER_CRASH_MS);
  }

  function nextReplay() {
    const next = replays.shift();
    if (!next) return;
    const out = new OffscreenCanvas(640, 360);
    const visible = document.createElement("canvas"); // MediaRecorder needs a real canvas
    visible.width = 640;
    visible.height = 360;
    replay = { ...next, start: performance.now(), t0: next.clip[0].t, index: -1, bitmaps: new Map(), out, visible };
    const mime = pickMime();
    if (mime && typeof MediaRecorder !== "undefined") {
      const recorder = new MediaRecorder(visible.captureStream(BUFFER_FPS), { mimeType: mime, videoBitsPerSecond: 1_500_000 });
      const parts = [];
      recorder.ondataavailable = (ev) => ev.data.size && parts.push(ev.data);
      recorder.onstop = () => upload("replay", next.key, `${next.title} (${next.detail})`, mime, new Blob(parts, { type: mime }),
        next.clip[next.clip.length - 1].t - next.clip[0].t);
      recorder.start();
      replay.recorder = recorder;
    }
  }

  function bitmap(i) {
    if (!replay.bitmaps.has(i) && replay.clip[i]) replay.bitmaps.set(i, createImageBitmap(replay.clip[i].blob));
    return replay.bitmaps.get(i);
  }

  function drawReplay(now) {
    const r = replay;
    const elapsed = now - r.start;
    let i = r.index;
    while (i + 1 < r.clip.length && r.clip[i + 1].t - r.t0 <= elapsed) i++;
    if (i !== r.index) {
      r.index = i;
      for (let j = i + 1; j < i + 6; j++) bitmap(j); // decode a little ahead
      for (const [j, promise] of r.bitmaps) if (j < i - 1) { promise.then((b) => b.close()); r.bitmaps.delete(j); }
      bitmap(i).then((b) => {
        if (replay !== r) return;
        const c = r.visible.getContext("2d");
        c.drawImage(b, 0, 0);
        c.fillStyle = "rgba(0,0,0,.65)";
        c.fillRect(0, 0, 640, 34);
        c.fillStyle = r.color;
        c.fillRect(0, 0, 8, 34);
        c.font = '800 18px "Segoe UI", sans-serif';
        c.fillStyle = "#fff";
        c.textBaseline = "middle";
        c.fillText(`REPLAY · ${r.title.replace("ABFLUG · ", "Abflug ")}`, 18, 17);
        c.textAlign = "right";
        c.fillStyle = "#a4aebf";
        c.fillText(r.detail, 628, 17);
        c.textAlign = "left";
      });
    }
    /* picture in picture, bottom right */
    const w = W * 0.42, h = w * 9 / 16, x = W - w - 24 * k, y = H - h - 24 * k;
    box(x - 4 * k, y - 4 * k, w + 8 * k, h + 8 * k, r.color, 8 * k);
    ctx.drawImage(r.visible, x, y, w, h);
    if (elapsed > r.clip[r.clip.length - 1].t - r.t0 + 400) {
      r.recorder?.stop();
      for (const promise of r.bitmaps.values()) promise.then((b) => b.close());
      replay = null;
      setTimeout(nextReplay, 600);
    }
  }

  /* ---------- recordings ---------- */

  function pickMime() {
    if (typeof MediaRecorder === "undefined") return "";
    return ["video/mp4;codecs=avc1.42E01F", "video/mp4;codecs=avc1", "video/webm;codecs=vp9",
      "video/webm;codecs=vp8", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  }

  async function upload(kind, key, title, mime, blob, duration) {
    try {
      const made = await api("videos", "POST", { kind, race_started: key, title, mime });
      await fetch(`/api/videos/${made.id}/chunk`, { method: "POST", body: blob });
      await api(`videos/${made.id}/done`, "POST", { duration_ms: Math.round(duration) });
      refreshList();
    } catch (error) {
      console.warn("Video nicht gespeichert:", error);
    }
  }

  async function startRecording(kind, key, title) {
    const mime = pickMime();
    if (!mime) {
      toast("Dieser Browser kann nicht aufnehmen.");
      return;
    }
    rec = { pending: true, kind, key };
    try {
      const made = await api("videos", "POST", { kind, race_started: key ?? "", title, mime });
      const recorder = new MediaRecorder(canvas.captureStream(FPS), { mimeType: mime, videoBitsPerSecond: BITRATE[settings.quality] });
      const r = { id: made.id, kind, key, recorder, started: performance.now(), bytes: 0, chain: Promise.resolve(), stopAt: null };
      recorder.ondataavailable = (ev) => {
        if (!ev.data.size) return;
        r.bytes += ev.data.size;
        r.chain = r.chain.then(() => fetch(`/api/videos/${r.id}/chunk`, { method: "POST", body: ev.data }))
          .catch((error) => console.warn("Aufnahme-Stück fehlt:", error));
      };
      r.finished = new Promise((resolve) => {
        recorder.onstop = () => r.chain.then(() => api(`videos/${r.id}/done`, "POST",
          { duration_ms: Math.round(performance.now() - r.started) })).finally(() => { refreshList(); resolve(); });
      });
      recorder.start(4000);
      rec = r;
    } catch (error) {
      rec = null;
    }
    updateUI();
  }

  async function stopRecording() {
    const r = rec;
    if (!r || r.pending) return;
    rec = null;
    if (r.kind === "race") recordedKey = r.key;
    r.recorder.stop();
    updateUI();
    await r.finished;
  }

  /* start with the race, stop a little after the result, or when it is aborted */
  function followRace(now) {
    const race = state?.race;
    const key = race?.started_at ?? null;
    if (rec && !rec.pending && rec.kind === "race") {
      if (key !== rec.key) stopRecording();
      else if (state.phase === "finished" && !rec.stopAt) rec.stopAt = now + RACE_TAIL_MS;
      else if (rec.stopAt && now > rec.stopAt) stopRecording();
    } else if (!rec && settings.record && key && key !== recordedKey && state.phase !== "finished") {
      startRecording("race", key, `${race.track_name} · ${new Date().toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}`);
    }
    const badge = el("cam-rec");
    if (badge) {
      badge.hidden = !rec || rec.pending;
      if (rec && !rec.pending) badge.textContent = `● REC ${clock(now - rec.started)} · ${size(rec.bytes)}`;
    }
  }

  /* ---------- page ---------- */

  function updateUI() {
    const toggle = el("cam-toggle");
    if (!toggle) return;
    toggle.textContent = running ? "Kamera ausschalten" : "Kamera einschalten";
    toggle.classList.toggle("primary", !running);
    el("cam-rec-btn").textContent = rec && rec.kind === "manual" ? "Aufnahme stoppen" : "Jetzt aufnehmen";
    el("cam-rec-btn").disabled = !running || (rec && rec.kind !== "manual");
    el("cam-full").disabled = !running;
    el("cam-stage").hidden = !running;
    el("cam-status").textContent = problem || (!running ? "Kamera ist aus. Einschalten, dann erscheint hier das Bild mit den Rennanzeigen."
      : rec?.kind === "race" ? "Das Rennen wird aufgenommen." : settings.record
        ? "Beim nächsten Rennstart beginnt die Aufnahme automatisch." : "Automatische Aufnahme ist aus.");
    el("cam-status").classList.toggle("warn", !!problem);
  }

  const size = (bytes) => (bytes > 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`).replace(".", ",");
  const KIND = { race: "Rennen", replay: "Replay", manual: "Aufnahme" };

  function videoList(items, empty) {
    if (!items.length) return `<p class="muted">${empty}</p>`;
    return `<div class="video-list">${items.map((v) => `<div class="video-item" data-video="${v.id}">
      <div class="video-meta"><span class="badge ${v.kind}">${KIND[v.kind] ?? v.kind}</span>
        <b>${esc(v.title || v.file)}</b>
        <small class="muted">${new Date(v.created_at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}
          · ${clock(v.duration_ms)} · ${size(v.size)}${v.done ? "" : " · unvollständig"}</small></div>
      <div class="bar tight">
        <button data-cam="play" data-id="${v.id}" data-mime="${esc(v.mime)}">Abspielen</button>
        <a href="/api/videos/${v.id}/file?download=true"><button type="button">Herunterladen</button></a>
        <button data-cam="delete" data-id="${v.id}">Löschen</button>
      </div></div>`).join("")}</div>`;
  }

  async function refreshList() {
    const box = el("cam-videos");
    if (!box || box.closest("section").hidden) return;
    box.innerHTML = videoList(await api("videos?limit=40", "GET"),
      "Noch keine Aufnahmen. Rennen mit eingeschalteter Kamera werden automatisch aufgenommen.");
  }

  async function raceVideos(key, holder) {
    if (!holder || !key) return;
    const items = await api(`videos?race_started=${encodeURIComponent(key)}`, "GET");
    holder.innerHTML = items.length ? `<h3>Videos zu diesem Rennen</h3>${videoList(items, "")}` : "";
  }

  /* the picture covers the window (works from every tab), and the screen where the browser allows it */
  async function fullscreen() {
    if (!running) await startCamera();
    const stage = el("cam-stage");
    stage.hidden = false;
    stage.classList.add("cam-full");
    document.body.append(stage);
    try {
      await stage.requestFullscreen();
    } catch {
      /* not allowed here: the window-filling picture stays */
    }
  }

  function leaveFullscreen() {
    const stage = el("cam-stage");
    if (!stage.classList.contains("cam-full")) return;
    stage.classList.remove("cam-full");
    el("cam-stage-home").append(stage);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    updateUI();
  }

  function onFullscreenChange() {
    if (!document.fullscreenElement) leaveFullscreen();
  }

  async function onClick(event) {
    const button = event.target.closest("[data-cam]");
    if (!button) return;
    const action = button.dataset.cam;
    if (action === "toggle") {
      settings.on = !running;
      save();
      return running ? stopCamera() : startCamera();
    }
    if (action === "full") return fullscreen();
    if (action === "exit") return leaveFullscreen();
    if (action === "rec") {
      if (rec?.kind === "manual") return stopRecording();
      return startRecording("manual", state?.race?.started_at ?? "", `Aufnahme ${new Date().toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}`);
    }
    if (action === "play") {
      const item = button.closest(".video-item");
      const old = item.querySelector("video");
      if (old) return old.remove();
      item.insertAdjacentHTML("beforeend", `<video controls autoplay src="/api/videos/${button.dataset.id}/file"></video>`);
      return;
    }
    if (action === "delete" && confirm("Dieses Video endgültig löschen? Das lässt sich nicht rückgängig machen.")) {
      await api(`videos/${button.dataset.id}`, "DELETE");
      button.closest(".video-item").remove();
    }
  }

  function onChange(event) {
    const t = event.target;
    if (t.id === "cam-device") settings.device = t.value;
    else if (t.id === "cam-quality") settings.quality = t.value;
    else if (t.id === "cam-record") settings.record = t.checked;
    else if (t.id === "cam-replays") settings.replays = t.checked;
    else return;
    save();
    if (running && ["cam-device", "cam-quality"].includes(t.id)) {
      if (rec) toast("Neue Kamera-Einstellung gilt nach der laufenden Aufnahme.");
      else startCamera();
    }
    updateUI();
  }

  return {
    init() {
      canvas = el("cam-canvas");
      ctx = canvas.getContext("2d");
      src = document.createElement("canvas");
      sctx = src.getContext("2d");
      video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.className = "cam-source";
      document.body.append(video);
      /* a worker clock keeps drawing (and recording) when the window is in the background */
      ticker = new Worker(URL.createObjectURL(new Blob([`let t = null;
        onmessage = (e) => { clearInterval(t); if (e.data === "go") t = setInterval(() => postMessage(0), ${Math.round(1000 / FPS)}); };`],
      { type: "text/javascript" })));
      ticker.onmessage = tick;
      el("cam-quality").value = settings.quality;
      el("cam-record").checked = settings.record;
      el("cam-replays").checked = settings.replays;
      for (const root of [el("camera"), el("cam-stage")]) {
        root.addEventListener("click", onClick);
        root.addEventListener("change", onChange);
      }
      document.addEventListener("click", (event) => {
        if (event.target.closest("#stats [data-cam]")) onClick(event);
      });
      document.addEventListener("fullscreenchange", onFullscreenChange);
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") leaveFullscreen();
      });
      listDevices();
      updateUI();
      if (settings.on) startCamera();
    },
    shown() {
      updateUI();
      refreshList();
    },
    event(e) {
      const now = performance.now();
      if (e.kind === "crash") {
        banner = { text: `ABFLUG · ${e.driver}`, color: RED, until: now + 4000 };
        if (running && settings.replays) queueReplay(e);
      } else if (e.kind === "best_lap") {
        banner = { text: `BESTZEIT · ${e.driver} · ${secs(e.ms)}`, color: PURPLE, until: now + 4000 };
      } else if (e.kind === "race_start") {
        banner = { text: "GRÜN!", color: GREEN, ink: "#00210f", until: now + 2500 };
      } else if (e.kind === "last_lap") {
        banner = { text: "ZIELFLAGGE", color: "#eef1f6", ink: "#000", until: now + 3000 };
      }
    },
    active: () => running,
    fullscreen,
    raceVideos,
  };
})();
