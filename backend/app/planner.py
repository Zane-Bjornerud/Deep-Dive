"""Step 2: Gemini 4 reads the sources and plans the diagram as structured JSON."""
from google import genai
from pydantic import BaseModel, Field, ValidationError

from . import config

_client = genai.Client(api_key=config.GEMINI_API_KEY)


class Part(BaseModel):
    label: str = Field(min_length=1, max_length=60, description="1-3 word label, exactly as it should appear in the diagram")
    description: str = Field(min_length=1, description="3-4 clear sentences: what this part is, how it works, and what it does within the root subject")
    sources: list[int] = Field(default_factory=list, description="Indexes of the sources that support the description (can be empty)")


class Plan(BaseModel):
    title: str = Field(min_length=1, description="Specific title reflecting the domain, e.g. 'Turbofan Combustion Chamber'")
    summary: str = Field(min_length=1, description="2 clear sentences explaining this exact part in context of the root topic")
    espresso_prompt: str = Field(min_length=1, description="Primary text-to-SVG prompt, zoomed in on this exact part, under 320 characters")
    closeup_prompt: str = Field(
        default="",
        description="Alternative isolated close-up SVG prompt focusing solely on internal sub-parts if the primary prompt matches the parent diagram",
    )
    parts: list[Part] = Field(min_length=1, max_length=12)


PROMPT = """You help students explore a topic by "exploding" diagrams: every labelled part
of a diagram can be clicked to get a NEW, zoomed-in diagram of ONLY that part.

Root domain (stay strictly in this domain!): {root_topic}
Full exploration path (outer to inner): {path}
Current component to zoom in on: {topic}

Sources:
{sources}

CRITICAL RULES:
1. Stay 100% locked to the domain of "{root_topic}". Never drift to a different machine, organism, or field
   (for example, if the path is "Turbofan jet engine > Core engine > Combustion chamber", you MUST describe a
   jet gas-turbine annular combustor—fuel injector nozzles, flame liner, swirl vanes, igniter plug—NEVER a
   car 4-stroke piston cylinder or spark plug).
2. When exploring a sub-part (path is not "(start)"), the diagram MUST be a zoomed-in close-up of "{topic}"
   alone—NOT a wide view of the whole "{root_topic}" again.

Return JSON with:
- title: a specific, domain-qualified title (e.g. "Turbofan Combustion Chamber" or "Turbofan Core Engine").
- summary: 2 clear sentences explaining "{topic}" specifically in the context of "{root_topic}", using the sources.
- parts: 5 to 8 major visible components of "{topic}" (within "{root_topic}"). Each label is 1-3 words,
  a real sub-part that could itself be drawn as a diagram. Each description is 3-4 clear, informative sentences a
  student understands (covering structure, mechanism, and role), grounded in the sources, listing source indexes used.
- espresso_prompt: a request for a text-to-SVG model. Ask for a clean, minimalist flat-vector textbook
  diagram on a white background with distinct colored shapes. If diving deeper, explicitly request an
  ISOLATED CLOSE-UP CROSS-SECTION of ONLY "{topic}" (using domain-specific terminology for "{root_topic}",
  NOT drawing the whole outer "{root_topic}"), with clear <text> labels and pointer lines for every part
  verbatim. Keep under 320 characters.
- closeup_prompt: a second, differently worded SVG prompt that describes an isolated schematic cross-section
  of the internal sub-parts ({topic}'s sub-components) without naming the broad outer parent object, under
  280 characters.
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
