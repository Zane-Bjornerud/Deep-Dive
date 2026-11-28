"""Step 2: Gemini 4 reads the sources and plans the diagram as structured JSON."""
from typing import Literal

from google import genai
from pydantic import BaseModel, Field, ValidationError

from . import config

_client = genai.Client(api_key=config.GEMINI_API_KEY)


class Part(BaseModel):
    label: str = Field(min_length=1, max_length=60, description="1-3 word label, exactly as it should appear in the diagram")
    description: str = Field(min_length=1, description="3-4 clear sentences: what this part is, how it works, and what it does within the root subject")
    sources: list[int] = Field(default_factory=list, description="Indexes of the sources that support the description (can be empty)")
    col: int = Field(
        default=0,
        ge=0,
        le=5,
        description="For schematic diagrams: left-to-right flow stage column (0 = input/earliest stage .. 4 = final output)",
    )
    row: int = Field(
        default=1,
        ge=0,
        le=3,
        description="For schematic diagrams: vertical track (0 = upper branch, 1 = main central spine, 2 = lower/feedback branch)",
    )
    role: Literal["input", "process", "core", "output", "loss_or_control"] = Field(
        default="process",
        description="Functional role of this component (used to color-code schematic architecture blocks)",
    )


class SchematicEdge(BaseModel):
    from_part: int = Field(ge=0, le=11, description="Source part index in `parts`")
    to_part: int = Field(ge=0, le=11, description="Target part index in `parts`")
    label: str = Field(
        default="",
        max_length=26,
        description="Concise 1-3 word flow label on the arrow (e.g. 'token embeds', 'hidden state h', 'scalar score', 'gradient')",
    )


class Plan(BaseModel):
    title: str = Field(min_length=1, description="Specific title reflecting the domain, e.g. 'LLM Reward Model Architecture'")
    summary: str = Field(min_length=1, description="2 clear sentences explaining this exact part in context of the root topic")
    diagram_kind: Literal["physical", "schematic"] = Field(
        default="physical",
        description=(
            "'physical' ONLY for tangible physical structures with physical anatomy/geometry (organs, cells, organisms, plants, "
            "mechanical engines, vehicles, physical hardware). "
            "'schematic' for computational, neural/ML, algorithmic, data-flow, signal-processing, or logical block-architecture topics."
        ),
    )
    espresso_prompt: str = Field(min_length=1, description="Primary text-to-SVG prompt, zoomed in on this exact part, under 320 characters")
    closeup_prompt: str = Field(
        default="",
        description="Alternative isolated close-up SVG prompt focusing solely on internal sub-parts if the primary prompt matches the parent diagram",
    )
    parts: list[Part] = Field(min_length=1, max_length=12)
    edges: list[SchematicEdge] = Field(
        default_factory=list,
        max_length=18,
        description="Directed flow arrows between `parts` indexes (populate 4-10 edges whenever diagram_kind='schematic')",
    )


PROMPT = """You help students explore a topic by "exploding" diagrams: every labelled part
of a diagram can be clicked to get a NEW, zoomed-in diagram of ONLY that part.

Root domain (stay strictly in this domain!): {root_topic}
Full exploration path (outer to inner): {path}
Current component to zoom in on: {topic}

Sources:
{sources}

CRITICAL RULES:
1. Stay 100% locked to the domain of "{root_topic}". Never drift to a different machine, organism, or field.
2. When exploring a sub-part (path is not "(start)"), the diagram MUST be a zoomed-in breakdown of "{topic}"
   alone—NOT a wide view of the whole "{root_topic}" again.
3. Choose `diagram_kind` accurately:
   - `"physical"`: tangible physical objects with physical geometry (organs, cells, plants, organisms, engines, machines, physical devices).
   - `"schematic"`: neural networks, ML/AI models (e.g. Reward Model, LoRA, Transformer, W_down, Attention), algorithms,
     data/training pipelines, mathematical modules, or logical block architectures.

Return JSON with:
- title: a specific, domain-qualified title (e.g. "LLM Reward Model Architecture" or "Turbofan Combustion Chamber").
- summary: 2 clear sentences explaining "{topic}" specifically in the context of "{root_topic}", using the sources.
- diagram_kind: `"physical"` or `"schematic"`.
- parts: 5 to 8 major components of "{topic}" (within "{root_topic}"). Each label is 1-3 words.
  Each description is 3-4 clear, informative sentences grounded in the sources, listing source indexes used.
  If `diagram_kind` is `"schematic"`, ALSO assign each part:
  - `col` (0..4 left-to-right stage from inputs on the left to outputs on the right) and `row` (0 = upper branch,
    1 = main spine, 2 = lower/loss/feedback branch) so every part sits in a distinct `(col, row)` cell.
  - `role` (`"input"`, `"process"`, `"core"`, `"output"`, or `"loss_or_control"`).
- edges: If `diagram_kind` is `"schematic"`, list 4 to 10 directed connections (`from_part`, `to_part` using 0-based
  indexes into `parts`, plus a short 1-3 word `label` like `"hidden state"`, `"logits"`, `"scalar reward"`, `"loss update"`).
  Leave `[]` if `diagram_kind` is `"physical"`.
- espresso_prompt: a text-to-SVG prompt (<320 chars) for physical cross-sections (still provide a short summary string if schematic).
- closeup_prompt: an alternative close-up prompt (<280 chars).
"""


async def _generate_plan(model: str, thinking_level: str, prompt: str) -> Plan:
    interaction = await _client.aio.interactions.create(
        model=model,
        input=prompt,
        store=False,
        generation_config={"thinking_level": thinking_level},
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": Plan.model_json_schema(),
        },
    )
    if not interaction.output_text:
        raise ValueError(f"Empty output from {model}")
    return Plan.model_validate_json(interaction.output_text)


async def plan(topic: str, path: list[str], sources: list[dict]) -> Plan:
    root_topic = path[0] if path else topic
    source_text = "\n\n".join(
        f"[{i}] {s['title']} ({s['url']})\n{s['content']}" for i, s in enumerate(sources)
    ) or "(no sources found: use well-established textbook knowledge)"
    prompt = PROMPT.format(
        root_topic=root_topic,
        topic=topic,
        path=" > ".join(path) or "(start)",
        sources=source_text,
    )

    try:
        return await _generate_plan(config.MODEL_IDS["plan"], "low", prompt)
    except (ValidationError, ValueError):
        # Retry once with Neon at medium thinking if Hydrogen's JSON fails schema validation.
        return await _generate_plan(config.MODEL_IDS["fallback"], "medium", prompt)
