"""Commentator voice: editable sentences and speech from Microsoft's online voices.

Every sentence is synthesised once and cached as mp3, so repeats work offline.
The text (including driver names) is sent to Microsoft for that.

ElevenLabs voices ("eleven:<voice id>") can be prepared outside the app (one mp3 per
sentence, named like path() does) and copied into the same cache. The app never calls
ElevenLabs: a sentence that was not prepared (new driver, live numbers like {gap}) is
spoken by the fallback voice instead.
"""

import asyncio
import hashlib
import json
import logging
import re
from itertools import permutations
from pathlib import Path
from typing import Literal

import edge_tts
from pydantic import BaseModel, Field, field_validator

from .lines import DEFAULT_LINES

log = logging.getLogger(__name__)

TIMEOUT = 8
WORKERS = 3  # parallel requests while preparing clips
MAX_FAILURES = 6  # in a row, then preparing stops

# Values a placeholder can take, so its sentences can be prepared in advance.
# Must match what commentator.js fills in. {gap} and {time} are spoken on demand.
NUMBERS = {"pos": range(1, 7), "count": range(2, 7), "left": (2, 3, 5, 10, 15, 20), "sector": range(1, 4)}


def fill(line: str, values: dict) -> str:
    return re.sub(r"\{(\w+)\}", lambda m: str(values.get(m.group(1), m.group(0))), line)


def all_texts(lines: dict, names: list[str], tracks: list[str]) -> list[str]:
    """Every sentence these drivers can trigger. Single names first, pairs last."""
    single, pairs = [], []
    for group in lines.values():
        for line in group:
            keys = set(re.findall(r"\{(\w+)\}", line))
            if keys & {"gap", "time"}:
                continue
            variants = [{}]
            if "name" in keys:
                variants = ([{"name": a, "other": b} for a, b in permutations(names, 2)]
                            if "other" in keys else [{"name": a} for a in names])
            for key, choices in (("track", tracks), *NUMBERS.items()):
                if key in keys:
                    variants = [{**v, key: c} for v in variants for c in choices]
            (pairs if "other" in keys else single).extend(fill(line, v) for v in variants)
    return list(dict.fromkeys(single + pairs))

VOICES = {
    "browser": "Stimme des Browsers (offline)",
    "de-AT-JonasNeural": "Jonas (Österreich)",
    "de-DE-ChristophNeural": "Christoph",
    "de-CH-JanNeural": "Jan (Schweiz)",
    "de-DE-TanjaNeural": "Tanja",
    "de-AT-IngridNeural": "Ingrid (Österreich)",
    "de-CH-LeniNeural": "Leni (Schweiz)",
    "en-US-AndrewMultilingualNeural": "Andrew (mehrsprachig)",
    "en-US-BrianMultilingualNeural": "Brian (mehrsprachig)",
}
ELEVEN = "eleven:"
FALLBACK = ("de-AT-JonasNeural", 18, 12)  # for sentences an ElevenLabs voice does not have


def is_eleven(voice: str) -> bool:
    return voice.startswith(ELEVEN)


class Commentary(BaseModel):
    voice: str = "browser"  # online voices are opt-in
    rate: int = Field(18, ge=-50, le=100)
    pitch: int = Field(12, ge=-50, le=50)
    interval: Literal[0, 15, 30, 60] = 30
    effects: bool = True
    lines: dict[str, list[str]] = Field(default_factory=lambda: {k: list(v) for k, v in DEFAULT_LINES.items()})

    @field_validator("voice")
    @classmethod
    def known_voice(cls, value):
        if value not in VOICES:
            raise ValueError("Unbekannte Stimme")
        return value

    @field_validator("lines")
    @classmethod
    def tidy(cls, value):
        """Unknown groups are dropped, missing ones filled with the defaults."""
        out = {}
        for key, default in DEFAULT_LINES.items():
            lines = [line.strip()[:200] for line in value.get(key, default) if line.strip()]
            out[key] = lines[:30]
        return out


class Voice:
    def __init__(self, data_dir: Path):
        # shared by demo and real mode
        self.file = data_dir / "commentary.json"
        self.cache = data_dir / "audio" / "cache"
        self.task = None
        self.done = self.total = 0
        self.error = ""

    def load(self) -> Commentary:
        try:
            return Commentary.model_validate_json(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return Commentary()

    def save(self, config: Commentary):
        data = config.model_dump()
        # only keep edited groups, so new default sentences show up after an update
        data["lines"] = {k: v for k, v in data["lines"].items() if v != DEFAULT_LINES[k]}
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")

    def path(self, text: str, voice: str, rate: int, pitch: int) -> Path:
        if is_eleven(voice):  # prepared as they are, speed and pitch do not apply
            rate = pitch = 0
        key = hashlib.sha1(f"{voice}|{rate}|{pitch}|{text}".encode()).hexdigest()
        return self.cache / f"{key}.mp3"

    # ---- preparing clips in the background ----

    def prepare(self, names: list[str], tracks: list[str]):
        """(Re)start preparing every clip these drivers can trigger."""
        config = self.load()
        if self.task:
            self.task.cancel()
        self.task, self.error = None, ""
        if config.voice == "browser" or not names:
            self.total = self.done = 0
            return
        texts = all_texts(config.lines, names, tracks)
        settings = (config.voice, config.rate, config.pitch)
        missing = [t for t in texts if not self.path(t, *settings).exists()]
        self.total, self.done = len(texts), len(texts) - len(missing)
        if missing and is_eleven(config.voice):
            # cannot be made here: say so, and prepare the fallback voice for those sentences
            self.error = (f"{len(missing)} Sätze sind nicht vorbereitet (neue Fahrer oder Sätze), "
                          f"die spricht {VOICES[FALLBACK[0]].split(' (')[0]}.")
            missing = [t for t in missing if not self.path(t, *FALLBACK).exists()]
            if missing:
                self.task = asyncio.create_task(self._work(missing, FALLBACK, count=False))
        elif missing:
            self.task = asyncio.create_task(self._work(missing, settings))

    async def _work(self, texts: list[str], settings: tuple, count: bool = True):
        queue = iter(texts)
        failures = 0

        async def worker():
            nonlocal failures
            for text in queue:  # the iterator is shared by all workers
                if failures >= MAX_FAILURES:
                    return
                try:
                    await self.speak(text, *settings)
                    failures = 0
                    self.done += count
                except Exception as exc:
                    failures += 1
                    self.error = f"Sprachdienst nicht erreichbar: {exc or type(exc).__name__}"
                    log.warning(self.error)
                    await asyncio.sleep(2)

        await asyncio.gather(*(worker() for _ in range(WORKERS)))

    def status(self) -> dict:
        return {"done": self.done, "total": self.total, "error": self.error,
                "running": bool(self.task and not self.task.done())}

    async def speak(self, text: str, voice: str, rate: int, pitch: int) -> Path:
        path = self.path(text, voice, rate, pitch)
        if path.exists():
            return path
        if is_eleven(voice):
            return await self.speak(text, *FALLBACK)
        self.cache.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix(f".{id(asyncio.current_task())}.part")
        try:
            speech = edge_tts.Communicate(text, voice, rate=f"{rate:+d}%", pitch=f"{pitch:+d}Hz")
            await asyncio.wait_for(speech.save(str(partial)), TIMEOUT)
            if not path.exists():  # someone else may have been faster
                partial.replace(path)
        finally:
            partial.unlink(missing_ok=True)
        return path
