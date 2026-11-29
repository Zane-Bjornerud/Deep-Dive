"""POST /diagram: gate -> sources -> plan -> SVG -> locate & point clickable labels."""
import asyncio
import logging
import time
from collections import OrderedDict, deque
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from . import (
    config,
    espresso,
    gate,
    locator,
    part_detail,
    planner,
    sources,
    svg_tools,
    vision_planner,
    vocal_tour,
    what_if,
)

logger = logging.getLogger("uvicorn.error")

app = FastAPI(title="DeepDive")
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    raw_path = request.scope.get("path", "")
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    if raw_path == "/":
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
        )
    elif not raw_path.startswith(("/docs", "/redoc", "/openapi.json")):
        response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    return response


_rate_buckets: dict[str, deque[float]] = {}


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        # Cloud Run appends the connecting client IP right before its load balancer
        parts = [p.strip() for p in forwarded.split(",") if p.strip()]
        if parts:
            return parts[-1][:64]
    return (request.client.host if request.client else "local")[:64]


def _enforce_rate_limit(request: Request) -> None:
    now = time.monotonic()
    ip = _client_ip(request)
    bucket = _rate_buckets.get(ip)
    if bucket is None:
        if len(_rate_buckets) >= 2048:
            # Evict oldest tracked IP bucket to bound memory
            _rate_buckets.pop(next(iter(_rate_buckets)), None)
        bucket = deque()
        _rate_buckets[ip] = bucket
    cutoff = now - 60.0
    while bucket and bucket[0] < cutoff:
        bucket.popleft()
    if len(bucket) >= config.RATE_LIMIT_PER_MIN:
        raise HTTPException(
            429,
            "Rate limit reached. Please wait a moment before generating more diagrams.",
        )
    bucket.append(now)


class DiagramRequest(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    parent_path: list[str] = Field(default_factory=list, max_length=12)


class PhotoDiagramRequest(BaseModel):
    image_base64: str = Field(min_length=20, max_length=5_600_000)
    mime_type: str = Field(default="image/jpeg", max_length=40)
    hint: str = Field(default="", max_length=120)


class WhatIfRequest(BaseModel):
    part: str = Field(min_length=1, max_length=120)
    path: list[str] = Field(min_length=1, max_length=12)
    other_parts: list[str] = Field(default_factory=list, max_length=20)


class PartDetailRequest(BaseModel):
    part: str = Field(min_length=1, max_length=120)
    path: list[str] = Field(min_length=1, max_length=12)


class VocalTourPartInput(BaseModel):
    index: int = Field(ge=0, le=50)
    label: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=1200)


class VocalTourScriptRequest(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    summary: str = Field(default="", max_length=1200)
    path: list[str] = Field(min_length=1, max_length=12)
    parts: list[VocalTourPartInput] = Field(min_length=1, max_length=24)


class VocalTourSpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1200)
    voice_id: str | None = Field(default=None, max_length=40)


# Tiny in-memory LRU cache: clicking back to a part you've seen is instant,
# and repeated demo clicks don't burn API quota. Resets when the server restarts.
_cache: OrderedDict[str, dict] = OrderedDict()
_photo_cache: OrderedDict[str, dict] = OrderedDict()
_what_if_cache: OrderedDict[str, dict] = OrderedDict()
_part_detail_cache: OrderedDict[str, dict] = OrderedDict()
_vocal_script_cache: OrderedDict[str, dict] = OrderedDict()
_vocal_audio_cache: OrderedDict[str, bytes] = OrderedDict()
_raw_svg_hashes: dict[str, str] = {}
CACHE_SIZE = 200
AUDIO_CACHE_SIZE = 120


def _build_search_query(topic: str, path: list[str]) -> str:
    """Always preserve the root domain + immediate parent so deep dives never drift off-domain."""
    if not path:
        return f"{topic}, diagram and main parts explained"
    root = path[0]
    parent = path[-1]
    if root.lower() == parent.lower():
        return f"{topic} of {root}, internal components and cross-section explained"
    return f"{topic} in {root} {parent}, internal components explained"


@app.get("/")
def test_page():
    """Minimal test front-end. Same origin as the API, so no CORS setup needed."""
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/diagram")
async def diagram(req: DiagramRequest, request: Request):
    t0 = time.perf_counter()
    topic = req.topic.strip()
    if not topic:
        raise HTTPException(400, "Topic cannot be empty.")
    path = [p.strip()[:120] for p in req.parent_path if p.strip()]
    key = " > ".join(path + [topic]).lower()
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]

    _enforce_rate_limit(request)
    t_gate = time.perf_counter()
    try:
        diagrammable = await gate.is_diagrammable(topic, path)
    except Exception as e:
        logger.warning("Topic gate failed (%s)", type(e).__name__)
        raise HTTPException(502, "Topic validation service is temporarily unavailable. Please try again.")
    gate_ms = int((time.perf_counter() - t_gate) * 1000)
    if not diagrammable:
        raise HTTPException(
            400,
            "Please enter a concrete physical thing with distinct parts—like an organ, cell, plant, or machine (e.g. 'human heart', 'plant cell', or 'turbofan jet engine').",
        )

    t_tavily = time.perf_counter()
    query = _build_search_query(topic, path)
    try:
        found = await sources.search(query)
    except Exception:
        found = []  # search is a nice-to-have; Gemini can still plan without it
    tavily_ms = int((time.perf_counter() - t_tavily) * 1000)

    t_plan = time.perf_counter()
    try:
        plan = await planner.plan(topic, path, found)
    except Exception as e:
        logger.warning("Diagram planning failed (%s)", type(e).__name__)
        raise HTTPException(502, "Diagram planning failed. Please try again.")
    if plan is None:
        raise HTTPException(502, "Planning returned no result")
    plan_ms = int((time.perf_counter() - t_plan) * 1000)

    labels = [p.label for p in plan.parts]
    parent_key = " > ".join(path).lower() if path else ""
    parent_hash = _raw_svg_hashes.get(parent_key, "")

    espresso_ms = 0
    locate_ms = 0
    missing: list[tuple[int, str]] = []
    extra_native_labels: list[str] = []
    duplicated_parent = False

    if getattr(plan, "diagram_kind", "physical") == "schematic":
        # Computational / ML / block-architecture diagrams render directly as clean vector schematics
        # instead of F13 Espresso (which is trained strictly on physical objects).
        svg = svg_tools.sanitize(
            svg_tools.build_schematic_svg(plan.title, plan.parts, getattr(plan, "edges", []))
        )
        raw_hash = svg_tools.raw_svg_fingerprint(svg)
        in_svg = set(range(len(plan.parts)))
        svg_labels = list(labels)
    else:
        t_espresso = time.perf_counter()
        try:
            try:
                svg = await espresso.draw(plan.espresso_prompt)
            except espresso.EspressoError as e:
                if e.code != "unsupported_request":
                    raise
                domain_phrase = f"{plan.title}" if path else topic
                svg = await espresso.draw(
                    f"clean minimalist flat-vector textbook cross-section diagram of {domain_phrase}, distinct colored parts, white background"
                )
        except espresso.EspressoError as e:
            raise HTTPException(502, f"Espresso failed: {e.code}")

        clean_svg = svg_tools.sanitize(svg)
        raw_hash = svg_tools.raw_svg_fingerprint(clean_svg)
        duplicated_parent = bool(parent_hash and raw_hash == parent_hash)

        # If Espresso returned the exact same SVG as the parent layer, retry once with an isolated close-up prompt
        if duplicated_parent:
            retry_prompt = (
                plan.closeup_prompt.strip()
                if plan.closeup_prompt and plan.closeup_prompt.strip()
                else f"isolated close-up technical cross-section schematic of {plan.title} showing {', '.join(labels[:5])}, detail view only, white background"
            )
            try:
                retry_svg = svg_tools.sanitize(await espresso.draw(retry_prompt))
                retry_hash = svg_tools.raw_svg_fingerprint(retry_svg)
                clean_svg = retry_svg
                raw_hash = retry_hash
                duplicated_parent = retry_hash == parent_hash
            except espresso.EspressoError:
                pass

        espresso_ms = int((time.perf_counter() - t_espresso) * 1000)

        svg, svg_labels, in_svg, extra_native_labels = svg_tools.tag_native_parts(
            clean_svg,
            labels,
            promote_unplanned=True,
            diagram_topic=topic,
        )

        # Locate exact (anchor_x, anchor_y) points inside the SVG for any planned parts Espresso didn't label
        missing = [(i, label) for i, label in enumerate(labels) if i not in in_svg]
        locate_context = f"{plan.title} ({' > '.join(path + [topic])})" if path else plan.title
        if missing:
            t_locate = time.perf_counter()
            anchors = await locator.locate_missing_parts(locate_context, svg, missing)
            if duplicated_parent:
                svg = svg_tools.zoom_viewbox_to_anchors(svg, anchors)
            svg = svg_tools.inject_pointed_labels(svg, anchors)
            for idx, label in missing:
                in_svg.add(idx)
                svg_labels.append(label)
            locate_ms = int((time.perf_counter() - t_locate) * 1000)

    total_ms = int((time.perf_counter() - t0) * 1000)
    logger.info(
        "diagram topic=%r kind=%s total=%dms (gate=%d tavily=%d plan=%d espresso=%d locate=%d missing=%d promoted_svg=%d dup_zoom=%s)",
        topic,
        getattr(plan, "diagram_kind", "physical"),
        total_ms,
        gate_ms,
        tavily_ms,
        plan_ms,
        espresso_ms,
        locate_ms,
        len(missing),
        len(extra_native_labels),
        duplicated_parent,
    )

    parts_payload = [
        {
            "index": i,
            "label": p.label,
            "description": p.description,
            "lazy": False,
            "sources": [
                {"title": found[n]["title"], "url": found[n]["url"]}
                for n in dict.fromkeys(p.sources)  # dedupe, keep order
                if 0 <= n < len(found)
            ],
            "in_svg": i in in_svg,
            # "Dive deeper": POST this body back to /diagram as-is
            "dive_deeper": {"topic": p.label, "parent_path": path + [topic]},
        }
        for i, p in enumerate(plan.parts)
    ]

    # Promote every unplanned native <text> label in Espresso's SVG as a clickable lazy-loaded part
    base_len = len(parts_payload)
    for k, extra_label in enumerate(extra_native_labels):
        idx = base_len + k
        parts_payload.append(
            {
                "index": idx,
                "label": extra_label,
                "description": "",
                "lazy": True,
                "sources": [],
                "in_svg": True,
                "dive_deeper": {"topic": extra_label, "parent_path": path + [topic]},
            }
        )

    result = {
        "topic": topic,
        "path": path + [topic],
        "title": plan.title,
        "summary": plan.summary,
        "svg": svg,
        "parts": parts_payload,
        "svg_labels": svg_labels,
        "sources": [{"title": s["title"], "url": s["url"]} for s in found],
    }
    _cache[key] = result
    _raw_svg_hashes[key] = raw_hash
    if len(_cache) > CACHE_SIZE:
        evicted_key, _ = _cache.popitem(last=False)
        _raw_svg_hashes.pop(evicted_key, None)
    return result


def _match_sources_for_part(label: str, desc: str, found: list[dict]) -> list[dict]:
    if not found:
        return []
    label_low = label.lower()
    words = [w for w in label_low.split() if len(w) >= 4]
    matched = []
    for s in found:
        hay = f"{s.get('title', '')} {s.get('content', '')}".lower()
        if label_low in hay or any(w in hay for w in words):
            matched.append({"title": s["title"], "url": s["url"]})
    if matched:
        return matched[:3]
    _ = desc
    return [{"title": s["title"], "url": s["url"]} for s in found[:2]]


@app.post("/diagram-from-image")
async def diagram_from_image(req: PhotoDiagramRequest, request: Request):
    t0 = time.perf_counter()
    try:
        clean_b64, actual_mime, img_hash, img_w, img_h = vision_planner.validate_and_normalize_image(
            req.image_base64, req.mime_type
        )
    except vision_planner.ImageValidationError as e:
        raise HTTPException(400, str(e))

    clean_hint = req.hint.strip()[:120]
    photo_key = f"v2::{img_hash}::{clean_hint.lower()}"
    if photo_key in _photo_cache:
        _photo_cache.move_to_end(photo_key)
        return _photo_cache[photo_key]

    _enforce_rate_limit(request)
    t_gate = time.perf_counter()
    try:
        diagrammable = await gate.is_image_diagrammable(clean_b64, actual_mime, clean_hint)
    except Exception as e:
        logger.warning("Image gate failed (%s)", type(e).__name__)
        raise HTTPException(502, "Image check service is temporarily unavailable. Please try again.")
    gate_ms = int((time.perf_counter() - t_gate) * 1000)

    if not diagrammable:
        raise HTTPException(
            400,
            "That photo doesn't show a recognizable diagram, slide, sketch, or physical structure. "
            "Try uploading a textbook figure, paper diagram, whiteboard sketch, organ, cell, or machine.",
        )

    t_plan = time.perf_counter()
    try:
        plan = await vision_planner.plan_from_image(clean_b64, actual_mime, clean_hint)
    except Exception as e:
        logger.warning("Photo analysis failed (%s)", type(e).__name__)
        raise HTTPException(502, "Photo analysis failed. Please try again.")
    plan_ms = int((time.perf_counter() - t_plan) * 1000)

    topic = plan.topic.strip() or plan.title.strip()
    search_q = plan.search_query.strip() or f"{topic}, diagram and main components explained"

    t_tavily = time.perf_counter()
    try:
        found = await sources.search(search_q)
    except Exception:
        found = []
    tavily_ms = int((time.perf_counter() - t_tavily) * 1000)

    # Preserve the student's exact uploaded image and overlay interactive bounding-box hotspots + clickable pills
    svg = svg_tools.sanitize(
        svg_tools.build_photo_svg(
            image_b64=clean_b64,
            mime_type=actual_mime,
            img_w=img_w,
            img_h=img_h,
            parts=[
                {"index": i, "label": p.label, "box_2d": p.box_2d}
                for i, p in enumerate(plan.parts)
            ],
        )
    )
    raw_hash = img_hash
    svg_labels = [p.label for p in plan.parts]
    matched_from_photo = [p.label for p in plan.parts if p.from_image_label]

    parts_payload = [
        {
            "index": i,
            "label": p.label,
            "description": p.description,
            "lazy": False,
            "from_photo": p.from_image_label,
            "sources": _match_sources_for_part(p.label, p.description, found),
            "in_svg": True,
            "dive_deeper": {"topic": p.label, "parent_path": [topic]},
        }
        for i, p in enumerate(plan.parts)
    ]

    result = {
        "topic": topic,
        "path": [topic],
        "title": plan.title,
        "summary": plan.summary,
        "svg": svg,
        "parts": parts_payload,
        "svg_labels": svg_labels,
        "sources": [{"title": s["title"], "url": s["url"]} for s in found],
        "photo_origin": {
            "detected_topic": topic,
            "matched_labels_count": len(matched_from_photo),
            "matched_labels": matched_from_photo,
        },
    }

    total_ms = int((time.perf_counter() - t0) * 1000)
    logger.info(
        "diagram-from-image topic=%r size=%dx%d total=%dms (gate=%d plan=%d tavily=%d parts=%d)",
        topic,
        img_w,
        img_h,
        total_ms,
        gate_ms,
        plan_ms,
        tavily_ms,
        len(parts_payload),
    )

    topic_key = topic.lower()
    _cache[topic_key] = result
    _raw_svg_hashes[topic_key] = raw_hash
    if len(_cache) > CACHE_SIZE:
        evicted_key, _ = _cache.popitem(last=False)
        _raw_svg_hashes.pop(evicted_key, None)

    _photo_cache[photo_key] = result
    if len(_photo_cache) > CACHE_SIZE:
        _photo_cache.popitem(last=False)

    return result


@app.post("/what-if")
async def what_if_endpoint(req: WhatIfRequest, request: Request):
    t0 = time.perf_counter()
    part = req.part.strip()
    if not part:
        raise HTTPException(400, "Part cannot be empty.")
    path = [p.strip()[:120] for p in req.path if p.strip()]
    other_parts = [p.strip()[:80] for p in req.other_parts if p.strip() and p.strip().lower() != part.lower()]

    key = f"{' > '.join(path).lower()} :: {part.lower()}"
    if key in _what_if_cache:
        _what_if_cache.move_to_end(key)
        return _what_if_cache[key]

    _enforce_rate_limit(request)
    query = what_if.build_failure_query(part, path)
    try:
        found = await sources.search(query, max_results=4)
    except Exception:
        found = []

    try:
        sim = await what_if.simulate(part, path, other_parts, found)
    except Exception as e:
        logger.warning("What-if simulation failed (%s)", type(e).__name__)
        raise HTTPException(502, "Failure simulation is temporarily unavailable. Please try again.")

    other_norm = {p.lower(): p for p in other_parts}
    result = {
        "part": part,
        "path": path,
        "headline": sim.headline,
        "summary": sim.summary,
        "effects": [
            {
                "target": e.target,
                "impact": e.impact,
                "matched_part": other_norm.get(e.target.strip().lower()),
            }
            for e in sim.effects
        ],
        "real_world_note": sim.real_world_note,
        "sources": [
            {"title": found[n]["title"], "url": found[n]["url"]}
            for n in dict.fromkeys(sim.sources)
            if 0 <= n < len(found)
        ]
        or [{"title": s["title"], "url": s["url"]} for s in found[:3]],
    }

    total_ms = int((time.perf_counter() - t0) * 1000)
    logger.info("what-if part=%r path=%r total=%dms", part, path, total_ms)

    _what_if_cache[key] = result
    if len(_what_if_cache) > CACHE_SIZE:
        _what_if_cache.popitem(last=False)
    return result


@app.post("/part-detail")
async def part_detail_endpoint(req: PartDetailRequest, request: Request):
    t0 = time.perf_counter()
    part = req.part.strip()
    if not part:
        raise HTTPException(400, "Part cannot be empty.")
    path = [p.strip()[:120] for p in req.path if p.strip()]
    diagram_key = " > ".join(path).lower()
    detail_key = f"{diagram_key} :: {part.lower()}"

    if detail_key in _part_detail_cache:
        _part_detail_cache.move_to_end(detail_key)
        return _part_detail_cache[detail_key]

    _enforce_rate_limit(request)
    query = _build_search_query(part, path)
    try:
        found = await sources.search(query, max_results=3)
    except Exception:
        found = []

    try:
        detail = await part_detail.describe_part(part, path, found)
    except Exception as e:
        logger.warning("Part description failed (%s)", type(e).__name__)
        raise HTTPException(502, "Part description is temporarily unavailable. Please try again.")

    resolved_sources = [
        {"title": found[n]["title"], "url": found[n]["url"]}
        for n in dict.fromkeys(detail.sources)
        if 0 <= n < len(found)
    ] or [{"title": s["title"], "url": s["url"]} for s in found[:2]]

    payload = {
        "part": part,
        "path": path,
        "description": detail.description,
        "sources": resolved_sources,
    }

    # Backfill into _cache so reloading this diagram keeps the hydrated description
    if diagram_key in _cache:
        for p_obj in _cache[diagram_key].get("parts", []):
            if p_obj.get("label", "").strip().lower() == part.lower():
                p_obj["description"] = detail.description
                p_obj["sources"] = resolved_sources
                p_obj["lazy"] = False

    logger.info("part-detail part=%r path=%r total=%dms", part, path, int((time.perf_counter() - t0) * 1000))

    _part_detail_cache[detail_key] = payload
    if len(_part_detail_cache) > CACHE_SIZE:
        _part_detail_cache.popitem(last=False)
    return payload


@app.post("/vocal-tour/script")
async def vocal_tour_script_endpoint(req: VocalTourScriptRequest, request: Request):
    if not vocal_tour.has_api_key():
        raise HTTPException(
            503,
            "Missing GRADIUM_API_KEY in backend/.env. Paste your Gradium API key into backend/.env and click again.",
        )

    t0 = time.perf_counter()
    path = [p.strip()[:120] for p in req.path if p.strip()]
    parts_dicts = [
        {"index": p.index, "label": p.label.strip(), "description": p.description.strip()}
        for p in req.parts
        if p.label.strip()
    ]
    if not parts_dicts:
        raise HTTPException(400, "Diagram has no parts to narrate.")

    sig = "|".join(f"{p['index']}:{p['label'].lower()}" for p in parts_dicts)
    cache_key = f"v3::{' > '.join(path).lower()} :: {sig}"
    if cache_key in _vocal_script_cache:
        _vocal_script_cache.move_to_end(cache_key)
        return _vocal_script_cache[cache_key]

    _enforce_rate_limit(request)
    try:
        script = await vocal_tour.generate_script(
            title=req.title.strip(),
            summary=req.summary.strip(),
            path=path,
            parts=parts_dicts,
        )
    except Exception as e:
        logger.warning("Vocal walkthrough script failed (%s)", type(e).__name__)
        raise HTTPException(502, "Vocal walkthrough script is temporarily unavailable. Please try again.")

    logger.info(
        "vocal-tour-script path=%r parts=%d total=%dms",
        path,
        len(parts_dicts),
        int((time.perf_counter() - t0) * 1000),
    )

    _vocal_script_cache[cache_key] = script
    if len(_vocal_script_cache) > CACHE_SIZE:
        _vocal_script_cache.popitem(last=False)
    return script


@app.post("/vocal-tour/speech")
async def vocal_tour_speech_endpoint(req: VocalTourSpeechRequest, request: Request):
    text = req.text.strip()
    if not text:
        raise HTTPException(400, "Speech text cannot be empty.")

    if not vocal_tour.has_api_key():
        raise HTTPException(
            503,
            "Missing GRADIUM_API_KEY in backend/.env. Paste your Gradium API key into backend/.env and click again.",
        )

    resolved_voice = vocal_tour.resolve_voice_id(req.voice_id)
    audio_key = f"{resolved_voice}::{text}"
    if audio_key in _vocal_audio_cache:
        _vocal_audio_cache.move_to_end(audio_key)
        return Response(content=_vocal_audio_cache[audio_key], media_type="audio/wav")

    _enforce_rate_limit(request)
    t0 = time.perf_counter()
    try:
        wav_bytes = await vocal_tour.synthesize_wav(text, voice_id=resolved_voice)
    except vocal_tour.GradiumConfigError as e:
        raise HTTPException(503, str(e))
    except Exception as e:
        logger.warning("Gradium voice synthesis failed (%s)", type(e).__name__)
        raise HTTPException(502, "Gradium voice synthesis is temporarily unavailable. Please try again.")

    logger.info(
        "vocal-tour-speech chars=%d bytes=%d total=%dms",
        len(text),
        len(wav_bytes),
        int((time.perf_counter() - t0) * 1000),
    )

    _vocal_audio_cache[audio_key] = wav_bytes
    if len(_vocal_audio_cache) > AUDIO_CACHE_SIZE:
        _vocal_audio_cache.popitem(last=False)
    return Response(content=wav_bytes, media_type="audio/wav")


