"""Step 2: Gemini 4 reads the sources and plans the diagram as structured JSON."""
from google import genai
from pydantic import BaseModel, Field, ValidationError

from . import config

_client = genai.Client(api_key=config.GEMINI_API_KEY)


class Part(BaseModel):
    label: str = Field(min_length=1, max_length=60, description="1-3 word label, exactly as it should appear in the diagram")
    description: str = Field(min_length=1, description="2-3 simple sentences: what this part is and what it does")
    sources: list[int] = Field(default_factory=list, description="Indexes of the sources that support the description (can be empty)")


class Plan(BaseModel):
    title: str = Field(min_length=1)
    summary: str = Field(min_length=1, description="Two sentences explaining the topic to a student")
    espresso_prompt: str = Field(min_length=1, description="Request for the text-to-SVG model, under 400 characters")
    parts: list[Part] = Field(min_length=1, max_length=12)


PROMPT = """You help students explore a topic by "exploding" diagrams: every labelled part
of a diagram can be clicked to get its own diagram.

Topic: {topic}
Where the student came from (outer to inner): {path}

Sources:
{sources}

Return JSON with:
- title: a short title for the diagram.
- summary: two simple sentences explaining the topic, using the sources.
- parts: 4 to 8 visible components of the topic. Each label is 1-3 words, a real
  sub-part that could itself be drawn as a diagram. Each description is 2-3 sentences a
  student understands, based on the sources, and lists the indexes of the sources it used.
- espresso_prompt: a request for a text-to-SVG model. Phrase it like a textbook figure, e.g.
  "a labelled cross-section diagram of the human heart, with labels: Left ventricle, Aorta, ...".
  Include every part label verbatim. Mention the context from the path if it helps
  (e.g. "the nucleus of a plant cell"). Under 400 characters.
"""


async def _generate_plan(model: str, thinking_level: str, prompt: str) -> Plan:
    interaction = await _client.aio.interactions.create(
        model=model,
        input=prompt,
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
    source_text = "\n\n".join(
        f"[{i}] {s['title']} ({s['url']})\n{s['content']}" for i, s in enumerate(sources)
    ) or "(no sources found: use well-established textbook knowledge)"
    prompt = PROMPT.format(topic=topic, path=" > ".join(path) or "(start)", sources=source_text)

    try:
        return await _generate_plan(config.MODEL_IDS["plan"], "low", prompt)
    except (ValidationError, ValueError):
        # Retry once with Neon at medium thinking if Hydrogen's JSON fails schema validation.
        return await _generate_plan(config.MODEL_IDS["fallback"], "medium", prompt)
