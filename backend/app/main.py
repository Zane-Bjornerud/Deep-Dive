"""POST /diagram: gate -> sources -> plan -> SVG -> locate & point clickable labels."""
import logging
import time
from collections import OrderedDict
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import config, espresso, gate, locator, part_detail, planner, sources, svg_tools, what_if

logger = logging.getLogger("uvicorn.error")

app = FastAPI(title="Diagram Explorer")
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


class DiagramRequest(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    parent_path: list[str] = Field(default_factory=list, max_length=12)


class WhatIfRequest(BaseModel):
    part: str = Field(min_length=1, max_length=120)
    path: list[str] = Field(min_length=1, max_length=12)
    other_parts: list[str] = Field(default_factory=list, max_length=20)


class PartDetailRequest(BaseModel):
    part: str = Field(min_length=1, max_length=120)
    path: list[str] = Field(min_length=1, max_length=12)


# Tiny in-memory LRU cache: clicking back to a part you've seen is instant,
# and repeated demo clicks don't burn API quota. Resets when the server restarts.
_cache: OrderedDict[str, dict] = OrderedDict()
_what_if_cache: OrderedDict[str, dict] = OrderedDict()
_part_detail_cache: OrderedDict[str, dict] = OrderedDict()
_raw_svg_hashes: dict[str, str] = {}
CACHE_SIZE = 200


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
async def diagram(req: DiagramRequest):
    t0 = time.perf_counter()
    topic = req.topic.strip()
    if not topic:
        raise HTTPException(400, "Topic cannot be empty.")
    path = [p.strip()[:120] for p in req.parent_path if p.strip()]
    key = " > ".join(path + [topic]).lower()
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]

    t_gate = time.perf_counter()
    try:
        diagrammable = await gate.is_diagrammable(topic, path)
    except Exception as e:
        raise HTTPException(502, f"Topic check failed: {e}")
    gate_ms = int((time.perf_counter() - t_gate) * 1000)
    if not diagrammable:
        raise HTTPException(
            400,
            "That doesn't look like a diagrammable topic. Try an object, organ, machine, or process (e.g. 'human heart' or 'jet engine').",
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
        raise HTTPException(502, f"Planning failed: {e}")
    if plan is None:
        raise HTTPException(502, "Planning returned no result")
    plan_ms = int((time.perf_counter() - t_plan) * 1000)

    labels = [p.label for p in plan.parts]
    parent_key = " > ".join(path).lower() if path else ""
    parent_hash = _raw_svg_hashes.get(parent_key, "")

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
    locate_ms = 0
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
        "diagram topic=%r total=%dms (gate=%d tavily=%d plan=%d espresso=%d locate=%d missing=%d promoted_svg=%d dup_zoom=%s)",
        topic,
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


@app.post("/what-if")
async def what_if_endpoint(req: WhatIfRequest):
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

    query = what_if.build_failure_query(part, path)
    try:
        found = await sources.search(query, max_results=4)
    except Exception:
        found = []

    try:
        sim = await what_if.simulate(part, path, other_parts, found)
    except Exception as e:
        raise HTTPException(502, f"What-if simulation failed: {e}")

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
async def part_detail_endpoint(req: PartDetailRequest):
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

    query = _build_search_query(part, path)
    try:
        found = await sources.search(query, max_results=3)
    except Exception:
        found = []

    try:
        detail = await part_detail.describe_part(part, path, found)
    except Exception as e:
        raise HTTPException(502, f"Part description failed: {e}")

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

