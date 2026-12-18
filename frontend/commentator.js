"use strict";

/* Live commentary. Big moments are said at once, everything else is bundled into
   one short line every N seconds, so 7 second laps do not turn into chatter.
   The sentences are editable (page "Kommentator"). Uses `speech` from sound.js
   and `secs`/`esc` from app.js (only at call time). */

const commentator = {
  lines: [],
  used: {},
  lastTalk: 0,
  lastLead: 0,
  lastPass: 0,
  lastCrash: 0,
  lastBest: 0,
  lastSector: 0,
  order: null,
  topic: null,
  halfway: false,
  seenLaps: {},

  reset() {
    this.lines = [];
    this.order = null;
    this.topic = null;
    this.halfway = false;
    this.seenLaps = {};
    this.used = {};
    this.lastTalk = Date.now();
    this.lastLead = this.lastPass = this.lastCrash = this.lastBest = this.lastSector = 0;
    this.draw();
  },

  draw() {
    document.querySelector("#ticker").innerHTML = this.lines.map((l) => `<li>${esc(l)}</li>`).join("");
  },

  /* a random sentence of a group; the recently used half is skipped */
  line(group, values = {}) {
    const all = speech.config.lines[group] ?? [];
    const recent = this.used[group] ??= [];
    const fresh = all.filter((l) => !recent.includes(l));
    const pool = fresh.length ? fresh : all;
    if (!pool.length) return "";
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    recent.push(chosen);
    while (recent.length > all.length / 2) recent.shift();
    return chosen.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
  },

  /* routine lines are dropped while the voice is busy, so nothing piles up */
  say(text, { effect, routine = false, keep = false } = {}) {
    if (!text || (routine && speech.busy)) return false;
    if (!speech.say(text, { effect, keep })) return false;
    this.lines = [text, ...this.lines].slice(0, 5);
    this.draw();
    this.lastTalk = Date.now();
    return true;
  },

  event(e) {
    const now = Date.now();
    switch (e.kind) {
      case "countdown":
        this.reset();
        return this.say(this.line("countdown"), { keep: true });
      case "race_start":
        return this.say(this.line("start", e), { effect: "horn", keep: true });
      case "false_start":
        return this.say(this.line("false_start"), { effect: "fail" });
      case "fuel_low":
        return this.say(this.line("fuel", { name: e.driver }));
      case "last_lap":
        return this.say(this.line("last_lap"), { effect: "horn", keep: true });
      case "crash":
        if (now - this.lastCrash < 8000) return false;
        this.lastCrash = now;
        return this.say(this.line(e.leader ? "crash_leader" : e.count > 1 ? "crash_again" : "crash", { name: e.driver }),
          { effect: "fail" });
      case "best_lap": {
        const record = state?.record && e.ms < state.record.ms;
        if (!record && (now - this.lastBest < speech.config.interval * 1000 || now - this.lastTalk < 8000)) return false;
        this.lastBest = now;
        const values = { name: e.driver, time: secs(e.ms, 2) };
        return this.say(this.line(record ? "record" : "best", values), { effect: record ? "cheer" : null, routine: !record });
      }
      case "sector_best": {
        /* fastest sector of the race (Check Lane): only now and then, it can happen every lap early on */
        if (now - this.lastSector < 25000 || now - this.lastBest < 8000 || now - this.lastTalk < 8000) return false;
        if (!this.say(this.line("sector", { name: e.driver, sector: e.sector }), { routine: true })) return false;
        this.lastSector = now;
        return true;
      }
      case "race_end": {
        const [first, second] = e.podium;
        if (!first) return false;
        if (e.struck) this.say(this.line("forgive"), { keep: true });
        this.say(this.line("win", { name: first }), { effect: "fanfare", keep: true });
        /* one clip per sentence, so each can come from the prepared ones */
        const [, , third] = e.podium;
        const rest = [
          e.margin_ms != null && e.margin_ms < 500 && ["photo_finish", {}],
          second && ["runners_up", { name: second }],
          third && ["third", { name: third }],
          e.last && !e.podium.includes(e.last) && ["loser", { name: e.last }],
          e.crasher && ["crasher", { name: e.crasher }],
        ].filter(Boolean);
        rest.forEach(([group, values]) => this.say(this.line(group, values), { keep: true }));
        return true;
      }
    }
    return false;
  },

  /* called with every state update during a race */
  observe(state) {
    const race = state.race;
    if (!race || state.phase !== "running" || state.paused) return;
    const now = Date.now();
    const order = race.entries.map((e) => e.controller);
    if (this.order && race.entries[0]?.laps > 0) this.overtakes(race, order, now);
    this.order = order;

    const leader = race.entries[0];
    const most = Math.max(...race.entries.map((e) => e.laps));
    if (!this.halfway && race.mode !== "time" && race.target >= 6 && most >= Math.ceil(race.target / 2)) {
      this.halfway = this.say(this.line("halfway"), { routine: true });
    }
    /* a clearly slow lap that was not already counted as a crash */
    for (const e of race.entries) {
      if (e.laps === this.seenLaps[e.controller]) continue;
      this.seenLaps[e.controller] = e.laps;
      if (e.laps > 3 && e.avg_ms && e.last_ms > e.avg_ms * 1.25 && e.last_ms < e.avg_ms * 1.6 && now - this.lastTalk > 10000) {
        this.say(this.line("slow", { name: e.say }), { routine: true });
      }
    }

    const interval = speech.config.interval * 1000;
    if (interval && now - this.lastTalk >= interval && leader?.laps > 0) {
      this.say(this.summary(race), { routine: true });
    }
  },

  overtakes(race, order, now) {
    const [first] = race.entries;
    if (order[0] !== this.order[0] && race.entries.length > 1) {
      if (now - this.lastLead < 8000) return;
      const beaten = race.entries.find((e) => e.controller === this.order[0]);
      if (beaten && this.say(this.line("lead", { name: first.say, other: beaten.say }), { effect: "cheer" })) {
        this.lastLead = this.lastPass = now;
      }
      return;
    }
    /* further back: only when it has been quiet for a moment */
    if (now - this.lastPass < 15000 || now - this.lastTalk < 7000) return;
    for (let i = 1; i < order.length; i++) {
      const before = this.order.indexOf(order[i]);
      const other = race.entries.find((e) => e.controller === this.order[i]);
      if (before > i && other && other.controller !== order[i] && race.entries[i].laps > 0) {
        const values = { name: race.entries[i].say, other: other.say, pos: i + 1 };
        const comeback = order.length > 2 && before === order.length - 1;
        if (this.say(this.line(comeback ? "comeback" : "overtake", values), { routine: true })) this.lastPass = now;
        return;
      }
    }
  },

  summary(race) {
    const [first, second] = race.entries;
    if (!second) return this.line("filler");

    /* [topic, group, values]; the previous topic is skipped so it does not repeat itself */
    const options = [];
    const add = (topic, group, values) => topic !== this.topic && options.push([topic, group, values]);
    const far = second.gap_laps || (second.gap_ms != null && second.avg_ms && second.gap_ms > second.avg_ms / 2);
    if (far) add("gap", "dominance", { name: first.say, other: second.say });
    else if (second.gap_ms != null) add("gap", "gap", { name: first.say, other: second.say, gap: secs(second.gap_ms, 1) });
    const close = race.entries.find((e, i) => i > 0 && e.int_ms != null && e.int_ms < 800);
    if (close) add("battle", "battle", { name: close.say, other: race.entries[race.entries.indexOf(close) - 1].say });
    const last = race.entries.at(-1);
    if (last.gap_laps) add("lapped", "lapped", { name: last.say });
    const wild = race.entries.filter((e) => e.crash_count >= 2).sort((a, b) => b.crash_count - a.crash_count)[0];
    if (wild) add("wild", "wild", { name: wild.say, count: Math.min(wild.crash_count, 6) });
    const clean = race.entries.find((e) => e.laps >= 8 && !e.crash_count);
    if (clean) add("clean", "clean", { name: clean.say });
    /* only the round numbers the server prepares (NUMBERS in voice.py) */
    const left = race.target - Math.max(...race.entries.map((e) => e.laps));
    if (race.mode !== "time" && [2, 3, 5, 10, 15, 20].includes(left)) add("left", "left", { left });
    add("filler", "filler", {});

    const [topic, group, values] = options[Math.floor(Math.random() * options.length)];
    this.topic = topic;
    return this.line(group, values);
  },
};
