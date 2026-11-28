"""Locate exact (anchor_x, anchor_y) coordinates inside an Espresso SVG for any unlabelled parts."""
from typing import Literal

from google import genai
from pydantic import BaseModel, Field

from . import config, svg_tools

_client = genai.Client(api_key=config.GEMINI_API_KEY)


class PartAnchor(BaseModel):
    index: int = Field(description="Part index from the provided list")
    anchor_x: float = Field(description="Exact X coordinate inside viewBox pointing directly onto this part")
    anchor_y: float = Field(description="Exact Y coordinate inside viewBox pointing directly onto this part")
    side: Literal["left", "right"] = Field(description="Closer margin side ('left' or 'right') for the label pill")


class AnchorPlan(BaseModel):
    anchors: list[PartAnchor]


PROMPT = """You are placing diagram pointer pins onto an existing SVG illustration of "{topic}".

Below is the SVG viewBox and a summary of every major shape's id/class, fill color, center (cx,cy), and bbox (x1,y1,x2,y2):
{geometry}

Place one pointer anchor (anchor_x, anchor_y) directly ON the visual shape/region that represents each part below.
Use the shape colors, ids, relative anatomical/structural positions (top/bottom/left/right/center), and bounding boxes to pick accurate coordinates inside the viewBox.
Choose side="left" if the part is on the left half of the diagram, or side="right" if on the right half (balancing sides when near center).

Parts to locate:
{parts}
"""


async def locate_missing_parts(
    topic: str,
    svg: str,
    missing: list[tuple[int, str]],
) -> list[dict]:
    """Return [{index, label, anchor_x, anchor_y, side}] pointing to the actual SVG items."""
    vx, vy, vw, vh = svg_tools.parse_viewbox(svg)
    geometry = svg_tools.extract_geometry_summary(svg)
    parts_lines = "\n".join(f"- index {idx}: {label}" for idx, label in missing)
    label_by_idx = dict(missing)

    anchors_by_idx: dict[int, PartAnchor] = {}
    try:
        interaction = await _client.aio.interactions.create(
            model=config.MODEL_IDS["plan"],
            input=PROMPT.format(topic=topic, geometry=geometry, parts=parts_lines),
            store=False,
            generation_config={"thinking_level": "low"},
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": AnchorPlan.model_json_schema(),
            },
        )
        if interaction.output_text:
            parsed = AnchorPlan.model_validate_json(interaction.output_text)
            for a in parsed.anchors:
                if a.index in label_by_idx:
                    anchors_by_idx[a.index] = a
    except Exception:
        pass

    results: list[dict] = []
    n = len(missing)
    for pos, (idx, label) in enumerate(missing):
        a = anchors_by_idx.get(idx)
        if a is not None:
            results.append(
                {
                    "index": idx,
                    "label": label,
                    "anchor_x": a.anchor_x,
                    "anchor_y": a.anchor_y,
                    "side": a.side,
                }
            )
        else:
            side = "left" if pos < n // 2 else "right"
            results.append(
                {
                    "index": idx,
                    "label": label,
                    "anchor_x": vx + (vw * 0.34 if side == "left" else vw * 0.66),
                    "anchor_y": vy + vh * (0.2 + 0.6 * (pos / max(n - 1, 1))),
                    "side": side,
                }
            )
    return results
