"""POST /diagram: gate -> sources -> plan -> SVG, with clickable parts."""
from collections import OrderedDict
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import config, espresso, gate, planner, sources, svg_tools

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


# Tiny in-memory LRU cache: clicking back to a part you've seen is instant,
# and repeated demo clicks don't burn API quota. Resets when the server restarts.
_cache: OrderedDict[str, dict] = OrderedDict()
CACHE_SIZE = 200


@app.get("/")
def test_page():
    """Minimal test front-end. Same origin as the API, so no CORS setup needed."""
    return FileResponse(Path(__file__).parent / "static" / "index.html")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/diagram")
async def diagram(req: DiagramRequest):
    topic = req.topic.strip()
    if not topic:
        raise HTTPException(400, "Topic cannot be empty.")
    path = [p.strip()[:120] for p in req.parent_path if p.strip()]
    key = " > ".join(path + [topic]).lower()
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]

    try:
        diagrammable = await gate.is_diagrammable(topic, path)
    except Exception as e:
        raise HTTPException(502, f"Topic check failed: {e}")
    if not diagrammable:
        raise HTTPException(
            400,
            "That doesn't look like a diagrammable topic. Try an object, organ, machine, or process (e.g. 'human heart' or 'jet engine').",
        )

    query = f"{topic} in {path[-1]}, explained" if path else f"{topic}, explained with its parts"
    try:
        found = await sources.search(query)
    except Exception:
        found = []  # search is a nice-to-have; Gemini can still plan without it

    try:
        plan = await planner.plan(topic, path, found)
    except Exception as e:
        raise HTTPException(502, f"Planning failed: {e}")
    if plan is None:
        raise HTTPException(502, "Planning returned no result")

    try:
        try:
            svg = await espresso.draw(plan.espresso_prompt)
        except espresso.EspressoError as e:
            if e.code != "unsupported_request":
                raise
            # 422 means "nothing to draw": rephrase once in plain textbook words
            svg = await espresso.draw(f"a labelled diagram of {topic}")
    except espresso.EspressoError as e:
        raise HTTPException(502, f"Espresso failed: {e.code}")

    labels = [p.label for p in plan.parts]
    svg, svg_labels, in_svg = svg_tools.tag_parts(svg_tools.sanitize(svg), labels)

    result = {
        "topic": topic,
        "path": path + [topic],
        "title": plan.title,
        "summary": plan.summary,
        "svg": svg,
        "parts": [
            {
                "index": i,
                "label": p.label,
                "description": p.description,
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
        ],
        "svg_labels": svg_labels,
        "sources": [{"title": s["title"], "url": s["url"]} for s in found],
    }
    _cache[key] = result
    if len(_cache) > CACHE_SIZE:
        _cache.popitem(last=False)
    return result
