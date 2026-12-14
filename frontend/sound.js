"use strict";

/* Voice and effects. Sentences come as mp3 from the server (cached there);
   if that fails, the browser voice takes over. */

const speech = {
  isLocal: ["localhost", "127.0.0.1"].includes(location.hostname),
  config: { voice: "browser", interval: 30, effects: true, lines: {}, voices: {} },
  pending: 0,
  chain: Promise.resolve(),
  audio: new Audio(),

  get on() {
    const saved = localStorage.getItem("tts");
    return saved === null ? this.isLocal : saved === "1";
  },

  get busy() {
    return this.pending > 0;
  },

  async load() {
    const res = await fetch("/api/commentary");
    if (res.ok) this.config = await res.json();
  },

  /* returns false if the line was dropped. `keep` lines are never dropped. */
  say(text, { effect, keep = false, force = false, preview } = {}) {
    if (!force && !this.on) return true;
    if (!keep && this.pending >= 2) return false;
    this.pending += 1;
    const clip = this.fetchClip(text, preview); // load while the previous line plays
    this.chain = this.chain.then(async () => {
      try {
        if (effect && (preview?.effects ?? this.config.effects)) await effects.play(effect);
        const url = await clip;
        if (url) await this.playClip(url);
        else await this.browserVoice(text);
      } catch (error) {
        console.warn("Sprachausgabe:", error);
      } finally {
        this.pending -= 1;
      }
    });
    return true;
  },

  async fetchClip(text, preview) {
    if ((preview?.voice ?? this.config.voice) === "browser") return null;
    try {
      const res = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice: preview?.voice, rate: preview?.rate, pitch: preview?.pitch }),
        signal: AbortSignal.timeout(9000),
      });
      return res.ok ? URL.createObjectURL(await res.blob()) : null;
    } catch {
      return null;
    }
  },

  playClip(url) {
    return new Promise((resolve, reject) => {
      const done = () => { URL.revokeObjectURL(url); resolve(); };
      this.audio.onended = done;
      this.audio.onerror = done;
      this.audio.src = url;
      this.audio.play().catch(reject);
    });
  },

  browserVoice(text) {
    if (!window.speechSynthesis) return Promise.resolve();
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "de-DE";
      const name = localStorage.getItem("voice");
      const voice = speechSynthesis.getVoices().find((v) => v.name === name);
      if (voice) u.voice = voice;
      const limit = setTimeout(resolve, 15000); // some browsers never report the end
      u.onend = u.onerror = () => { clearTimeout(limit); resolve(); };
      speechSynthesis.speak(u);
    });
  },

  fillVoices() {
    const german = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("de"));
    const saved = localStorage.getItem("voice");
    const select = document.querySelector("#tts-voice");
    select.replaceChildren(new Option("Standardstimme", ""),
      ...german.map((v) => new Option(v.name, v.name, false, v.name === saved)));
  },
};

/* short jingles, generated in the browser */
const effects = {
  context: null,

  /* browsers only allow sound after a click */
  unlock() {
    this.context ??= new AudioContext();
    this.context.resume();
  },

  tone(frequency, start, length, { type = "sawtooth", volume = 0.12, slide } = {}) {
    const ctx = this.context;
    const at = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, at);
    if (slide) osc.frequency.linearRampToValueAtTime(slide, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + length);
  },

  /* filtered noise that swells and fades: a crowd */
  cheer(start, length, volume = 0.18) {
    const ctx = this.context;
    const at = ctx.currentTime + start;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (0.7 + 0.3 * Math.sin(i / 900) * Math.sin(i / 5300));
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1100;
    filter.Q.value = 0.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + length * 0.3);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(at);
  },

  play(name) {
    if (!this.context || this.context.state !== "running") return Promise.resolve();
    let ms = 0;
    if (name === "horn") {
      [233, 294, 349].forEach((f) => this.tone(f, 0, 0.7, { volume: 0.08 }));
      ms = 700;
    } else if (name === "cheer") {
      this.cheer(0, 1.6);
      ms = 500; // the voice starts while the crowd is still going
    } else if (name === "fanfare") {
      [[392, 0], [523, 0.16], [659, 0.32], [784, 0.5]].forEach(([f, t]) => this.tone(f, t, t > 0.4 ? 0.7 : 0.16));
      this.cheer(0.4, 3, 0.22);
      ms = 1300;
    } else if (name === "fail") {
      [[311, 0], [294, 0.22], [277, 0.44]].forEach(([f, t]) => this.tone(f, t, 0.2, { volume: 0.09 }));
      this.tone(262, 0.66, 0.6, { volume: 0.09, slide: 196 });
      ms = 1000;
    }
    return new Promise((resolve) => setTimeout(resolve, ms));
  },
};

document.addEventListener("pointerdown", () => effects.unlock());
