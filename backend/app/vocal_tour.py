"""Guided vocal walkthrough: Gemini 4 writes a cohesive tour script -> Gradium synthesizes natural WAV speech."""
import asyncio
import ipaddress
import logging
import os
import re
import urllib.parse
from pathlib import Path

import aiohttp
from dotenv import dotenv_values
from google import genai
from gradium import GradiumClient
from pydantic import BaseModel, Field, ValidationError

from . import config

logger = logging.getLogger("uvicorn.error")

_gemini_client = genai.Client(api_key=config.GEMINI_API_KEY)
_tts_semaphore = asyncio.Semaphore(2)
_ENV_PATH = Path(__file__).resolve().parents[1] / ".env"

_CANDIDATE_BASE_URLS = [
    "https://api.gradium.ai/api/",
    "https://eu.api.gradium.ai/api/",
    "https://us.api.gradium.ai/api/",
]
_working_base_url: str | None = None


class GradiumConfigError(Exception):
    """Raised when GRADIUM_API_KEY is missing."""


class GradiumSynthesisError(Exception):
    """Raised when Gradium TTS fails to return audio."""


class TourSegment(BaseModel):
    part_index: int = Field(
        ge=0,
        description="Exact integer index of this part from the provided diagram parts list",
    )
    narration: str = Field(
        min_length=1,
        description=(
            "1-2 relaxed, matter-of-fact spoken sentences (plain speech, no markdown). "
            "Use a simple spatial or functional link from the previous part and state plainly what this component does."
        ),
    )


class VocalTourPlan(BaseModel):
    intro: str = Field(
        min_length=1,
        description=(
            "1 brief, plainspoken factual sentence (8-14 words max) stating what the object is and what it does, "
            "with zero greeting, hype, or presenter filler."
        ),
    )
    segments: list[TourSegment] = Field(
        min_length=1,
        max_length=24,
        description="Ordered walkthrough covering every listed part in a logical physical or functional flow",
    )
    outro: str = Field(
        min_length=1,
        description=(
            "1 short, low-key factual closing sentence (10-16 words max) summarizing the end-to-end flow or output."
        ),
    )


PROMPT = """You are a relaxed, matter-of-fact engineer or biology lab partner casually pointing at a diagram
and stating how each part works. Keep the tone calm, understated, and strictly factual—never performative, breathy, or dramatic.

Diagram title: {title}
Exploration path: {full_path}
Diagram summary: {summary}

Parts in this diagram (format: [index] Label — Notes):
{parts_block}

Write a plainspoken tour as JSON:
1. `intro`: ONE short, factual sentence (8-14 words max) stating what "{title}" is and its core job.
   Start directly with the subject (e.g. "The human heart is a four-chambered pump that circulates blood.").
2. `segments`: Walk through EVERY listed part (`0` through `{last_index}`) in a logical physical or functional order
   (e.g. following fluid flow, airflow, signal path, or outer-to-inner structure).
   - Reference each `part_index` once.
   - Keep each `narration` to 1-2 plain, neutral sentences (~18-32 words).
   - Use simple, low-key transitions ("From there, blood moves through...", "Behind the fan sits...", "Surrounding those parts is...").
   - BANNED TONE/WORDS: Do NOT sound like an enthusiastic presenter or trailer narrator. Never use exclamation marks or hype/filler words
     like "vital", "crucial", "essential", "fascinating", "remarkable", "powerful", "massive", "seamless", "harmony", "gracefully", or "incredibly".
3. `outro`: ONE plain, low-key factual sentence (10-16 words max) summarizing the overall result or cycle.

VOICE FORMATTING RULES:
- Plain conversational English only.
- NEVER include markdown (`*`, `**`, `#`, backticks), bullet points, numbered prefixes, or bracketed source citations.
"""


def _clean_spoken_text(text: str) -> str:
    cleaned = re.sub(r"[*_`#]+", "", text or "")
    cleaned = re.sub(r"\[[0-9,\s]+\]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _read_env_map() -> dict[str, str]:
    if _ENV_PATH.is_file():
        return {
            k: (v or "").strip()
            for k, v in dotenv_values(_ENV_PATH).items()
            if k is not None
        }
    return {}


def _sanitize_base_url(raw_url: str, api_key: str = "") -> str:
    val = (raw_url or "").strip().strip("'\"")
    if not val or (api_key and val == api_key):
        return ""
    candidate = val if "://" in val else f"https://{val}"
    if candidate.startswith("wss://"):
        candidate = "https://" + candidate[len("wss://") :]

    try:
        parsed = urllib.parse.urlparse(candidate)
    except ValueError:
        return ""

    # Strictly require HTTPS on official Gradium domains (prevents SSRF / metadata probing)
    if parsed.scheme != "https":
        logger.warning("Ignoring non-HTTPS GRADIUM_BASE_URL; using default Gradium endpoint.")
        return ""
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return ""
    try:
        ipaddress.ip_address(host)
        logger.warning("Ignoring IP-literal GRADIUM_BASE_URL; using default Gradium endpoint.")
        return ""
    except ValueError:
        pass

    is_valid_labels = "." in host and all(0 < len(lbl) <= 63 for lbl in host.split("."))
    is_gradium_domain = host == "gradium.ai" or host.endswith(".gradium.ai")
    if not (is_valid_labels and is_gradium_domain):
        logger.warning("Ignoring untrusted GRADIUM_BASE_URL host; using default Gradium endpoint.")
        return ""

    # Strip trailing /speech/tts if someone pasted a full WebSocket endpoint URL from docs
    clean_path = re.sub(r"/speech/tts/?$", "/", parsed.path or "/api/")
    if not clean_path.endswith("/"):
        clean_path += "/"
    netloc = f"{host}:{parsed.port}" if parsed.port else host
    return urllib.parse.urlunparse(("https", netloc, clean_path, "", "", ""))


def resolve_gradium_key() -> str:
    file_cfg = _read_env_map()
    if "GRADIUM_API_KEY" in file_cfg and file_cfg["GRADIUM_API_KEY"]:
        return file_cfg["GRADIUM_API_KEY"].strip("'\"")
    return os.environ.get("GRADIUM_API_KEY", "").strip().strip("'\"") or config.GRADIUM_API_KEY


def has_api_key() -> bool:
    return bool(resolve_gradium_key())


DEFAULT_FACTUAL_VOICE_ID = "LFZvm12tW_z0xfGo"  # Kent (relaxed, steady, factual English voice)
_LEGACY_SOFT_DEFAULT_VOICE = "YTpq7expH9539ERJ"


def resolve_voice_id(requested_voice_id: str | None = None) -> str:
    if requested_voice_id:
        cand = requested_voice_id.strip().strip("'\"")
        if 0 < len(cand) <= 40:
            return cand

    file_cfg = _read_env_map()
    raw = (
        file_cfg.get("GRADIUM_VOICE_ID")
        if "GRADIUM_VOICE_ID" in file_cfg
        else os.environ.get("GRADIUM_VOICE_ID", "").strip()
    )
    cleaned = (raw or "").strip().strip("'\"")
    # Guard against accidentally pasting the 68-char API key or keeping the old soft Emma default
    if len(cleaned) > 40 or cleaned == _LEGACY_SOFT_DEFAULT_VOICE:
        return DEFAULT_FACTUAL_VOICE_ID
    return cleaned or DEFAULT_FACTUAL_VOICE_ID


def _resolve_explicit_base_url(api_key: str = "") -> str:
    file_cfg = _read_env_map()
    if _ENV_PATH.is_file():
        raw = file_cfg.get("GRADIUM_BASE_URL", "")
    else:
        raw = os.environ.get("GRADIUM_BASE_URL", "").strip() or config.GRADIUM_BASE_URL
    return _sanitize_base_url(raw, api_key=api_key)


async def _call_gemini_script(model: str, thinking_level: str, prompt: str) -> VocalTourPlan:
    interaction = await _gemini_client.aio.interactions.create(
        model=model,
        input=prompt,
        store=False,
        generation_config={"thinking_level": thinking_level},
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": VocalTourPlan.model_json_schema(),
        },
    )
    if not interaction.output_text:
        raise ValueError(f"Empty tour script output from {model}")
    return VocalTourPlan.model_validate_json(interaction.output_text)


async def generate_script(
    title: str,
    summary: str,
    path: list[str],
    parts: list[dict],
) -> dict:
    full_path = " > ".join(path) if path else title
    valid_parts = {int(p["index"]): p for p in parts}
    ordered_inputs = [valid_parts[k] for k in sorted(valid_parts.keys())]

    parts_block = "\n".join(
        f"[{p['index']}] {p['label']} — {p.get('description') or ' Visible component in this diagram; explain its structure and role accurately.'}"
        for p in ordered_inputs
    )

    prompt = PROMPT.format(
        title=title,
        full_path=full_path,
        summary=summary or f"Interactive cross-section diagram of {title}.",
        parts_block=parts_block,
        last_index=ordered_inputs[-1]["index"] if ordered_inputs else 0,
    )

    try:
        plan = await _call_gemini_script(config.MODEL_IDS["plan"], "low", prompt)
    except (ValidationError, ValueError):
        plan = await _call_gemini_script(config.MODEL_IDS["fallback"], "medium", prompt)

    seen: set[int] = set()
    normalized_segments: list[dict] = []
    for seg in plan.segments:
        idx = seg.part_index
        if idx not in valid_parts or idx in seen:
            continue
        narration = _clean_spoken_text(seg.narration)
        if not narration:
            continue
        seen.add(idx)
        normalized_segments.append(
            {
                "part_index": idx,
                "label": valid_parts[idx]["label"],
                "narration": narration,
            }
        )

    # Guarantee 100% of parts in the diagram are walked through even if the model skipped one
    for p in ordered_inputs:
        idx = int(p["index"])
        if idx in seen:
            continue
        prev_label = normalized_segments[-1]["label"] if normalized_segments else title
        desc = _clean_spoken_text(p.get("description", ""))
        fallback_line = (
            f"Moving next from {prev_label} to {p['label']}. {desc}"
            if desc
            else f"Moving next from {prev_label}, let's look at {p['label']}, another key structure within {title}."
        )
        seen.add(idx)
        normalized_segments.append(
            {
                "part_index": idx,
                "label": p["label"],
                "narration": fallback_line,
            }
        )

    intro = _clean_spoken_text(plan.intro) or f"{title} works through several connected components."
    outro = _clean_spoken_text(plan.outro) or f"Together, each part keeps {title} functioning as one system."

    return {
        "title": title,
        "path": path,
        "intro": intro,
        "segments": normalized_segments,
        "outro": outro,
    }


async def _tts_once(base_url: str, api_key: str, voice_id: str, text: str) -> bytes:
    client = GradiumClient(base_url=base_url, api_key=api_key)
    fallback_voices = [voice_id, "KWJiFWu2O9nMPYcR", "3jUdJyOi9pgbxBTK", ""]
    tried: set[str] = set()
    result = None
    last_exc: Exception | None = None

    for vid in fallback_voices:
        if vid in tried:
            continue
        tried.add(vid)
        setup: dict[str, str] = {"output_format": "wav"}
        if vid:
            setup["voice_id"] = vid
        try:
            result = await client.tts(setup=setup, text=text)
            break
        except Exception as exc:
            last_exc = exc
            if vid and "voice" in str(exc).lower():
                continue
            raise

    if result is None:
        raise last_exc or GradiumSynthesisError("Gradium TTS failed.")
    if not result.raw_data:
        raise GradiumSynthesisError("Gradium returned empty audio data.")
    return result.raw_data


async def synthesize_wav(text: str, voice_id: str | None = None) -> bytes:
    global _working_base_url

    api_key = resolve_gradium_key()
    if not api_key:
        raise GradiumConfigError(
            "Missing GRADIUM_API_KEY in backend/.env. Add your Gradium API key to enable Vocal Walkthrough."
        )

    clean_text = _clean_spoken_text(text)
    if not clean_text:
        raise GradiumSynthesisError("Cannot synthesize empty text.")

    resolved_voice = resolve_voice_id(voice_id)
    explicit_url = _resolve_explicit_base_url(api_key=api_key)

    async with _tts_semaphore:
        if explicit_url:
            try:
                return await _tts_once(explicit_url, api_key, resolved_voice, clean_text)
            except Exception as exc:
                logger.warning("Gradium TTS failed on explicit base URL (%s)", type(exc).__name__)
                raise GradiumSynthesisError("Gradium voice synthesis service failed. Please try again.") from exc

        candidates = (
            [_working_base_url] + [u for u in _CANDIDATE_BASE_URLS if u != _working_base_url]
            if _working_base_url
            else list(_CANDIDATE_BASE_URLS)
        )

        last_err: Exception | None = None
        for url in candidates:
            try:
                audio = await _tts_once(url, api_key, resolved_voice, clean_text)
                _working_base_url = url
                return audio
            except aiohttp.ClientResponseError as exc:
                last_err = exc
                if exc.status in (401, 403):
                    continue
                break
            except Exception as exc:
                last_err = exc
                err_s = str(exc).lower()
                if "401" in err_s or "403" in err_s or "unauthorized" in err_s or "invalid api key" in err_s:
                    continue
                break

        logger.warning("Gradium TTS failed across candidate regions (%s)", type(last_err).__name__ if last_err else "unknown")
        raise GradiumSynthesisError("Gradium voice synthesis failed. Check your GRADIUM_API_KEY and try again.")
