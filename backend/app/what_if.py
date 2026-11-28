"""What-if failure simulator: Tavily grounds real failure modes -> Gemini 4 Hydrogen explains the cascade."""
from google import genai
from pydantic import BaseModel, Field, ValidationError

from . import config

_client = genai.Client(api_key=config.GEMINI_API_KEY)


class RippleEffect(BaseModel):
    target: str = Field(
        min_length=1,
        max_length=80,
        description="Affected downstream part (use the exact sibling part label when one is affected) or system stage",
    )
    impact: str = Field(
        min_length=1,
        description="1-2 clear, accurate sentences explaining what happens at this stage",
    )


class WhatIfPlan(BaseModel):
    headline: str = Field(
        min_length=1,
        max_length=100,
        description="Concise name of the real failure mode, condition, or breakdown",
    )
    summary: str = Field(
        min_length=1,
        description="2-3 clear, accurate sentences explaining what happens when this part fails or is removed",
    )
    effects: list[RippleEffect] = Field(
        min_length=2,
        max_length=4,
        description="2 to 4 ordered step-by-step downstream consequences across the system",
    )
    real_world_note: str = Field(
        min_length=1,
        description="1 sentence naming a real-world clinical condition, engineering failure mode, or safety mechanism",
    )
    sources: list[int] = Field(
        default_factory=list,
        description="Indexes of the provided web sources supporting this analysis",
    )


PROMPT = """You help students understand how a system works by accurately explaining what happens
when ONE specific component fails, clogs, ruptures, or stops functioning.

Root system: {root_topic}
Full diagram path: {full_path}
Failing component: "{part}"
Other parts visible in the current diagram: {other_parts}

Web sources from Tavily:
{sources}

Stay strictly inside the domain of "{root_topic}" and use concrete, accurate facts from the sources
(avoid vague generic statements or sci-fi exaggeration):
- For anatomy/biology: describe the real physiological disruption and clinical condition.
- For engineering/physics: describe the real mechanical, thermal, electrical, or fluid-dynamic failure mode.
- For conceptual/historical/earth systems: describe the realistic systemic breakdown or counterfactual impact.

Return JSON with:
- headline: short accurate title of the failure mode (e.g. "Mitral Regurgitation" or "Turbine Thermal Creep").
- summary: 2-3 clear sentences a student understands explaining what immediately goes wrong and why.
- effects: 2 to 4 ordered ripple steps showing how the failure propagates. Whenever one of the other visible parts
  ({other_parts}) is directly affected, use its exact label as `target`.
- real_world_note: 1 concrete sentence on the real-world symptom, failure symptom, or protective design safeguard.
- sources: indexes of the Tavily sources used.
"""


def build_failure_query(part: str, path: list[str]) -> str:
    root = path[0] if path else ""
    parent = path[-1] if path else ""
    if not root:
        return f"what happens when {part} fails or malfunctions"
    if root.lower() == parent.lower():
        return f"what happens if {part} fails or malfunctions in {root}"
    return f"what happens if {part} fails or malfunctions in {root} {parent}"


async def _generate_what_if(model: str, thinking_level: str, prompt: str) -> WhatIfPlan:
    interaction = await _client.aio.interactions.create(
        model=model,
        input=prompt,
        store=False,
        generation_config={"thinking_level": thinking_level},
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": WhatIfPlan.model_json_schema(),
        },
    )
    if not interaction.output_text:
        raise ValueError(f"Empty output from {model}")
    return WhatIfPlan.model_validate_json(interaction.output_text)


async def simulate(
    part: str,
    path: list[str],
    other_parts: list[str],
    sources: list[dict],
) -> WhatIfPlan:
    root_topic = path[0] if path else part
    full_path = " > ".join(path) if path else part
    source_text = "\n\n".join(
        f"[{i}] {s['title']} ({s['url']})\n{s['content']}" for i, s in enumerate(sources)
    ) or "(no sources found: use well-established textbook science/engineering knowledge)"

    prompt = PROMPT.format(
        root_topic=root_topic,
        full_path=full_path,
        part=part,
        other_parts=", ".join(other_parts) if other_parts else "(none listed)",
        sources=source_text,
    )

    try:
        return await _generate_what_if(config.MODEL_IDS["plan"], "low", prompt)
    except (ValidationError, ValueError):
        return await _generate_what_if(config.MODEL_IDS["fallback"], "medium", prompt)
