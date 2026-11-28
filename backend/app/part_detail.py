"""Lazy on-demand explanation for unplanned native SVG labels clicked by the student."""
from google import genai
from pydantic import BaseModel, Field, ValidationError

from . import config

_client = genai.Client(api_key=config.GEMINI_API_KEY)


class PartDetailPlan(BaseModel):
    description: str = Field(
        min_length=1,
        description="3-4 clear, accurate sentences explaining what this part is, how it works, and its role in the root subject",
    )
    sources: list[int] = Field(
        default_factory=list,
        description="Indexes of the provided web sources supporting this description",
    )


PROMPT = """You help students explore an interactive diagram by explaining ONE clicked label accurately and clearly.

Root subject: {root_topic}
Full diagram path: {full_path}
Clicked SVG label: "{part}"

Web sources from Tavily:
{sources}

Stay strictly inside the domain of "{root_topic}".
Return JSON with:
- description: 3 to 4 clear, informative sentences a student understands (covering what "{part}" is, where it sits
  in "{full_path}", and how it works), grounded in the sources.
- sources: indexes of the Tavily sources you used.
"""


async def _generate_detail(model: str, thinking_level: str, prompt: str) -> PartDetailPlan:
    interaction = await _client.aio.interactions.create(
        model=model,
        input=prompt,
        store=False,
        generation_config={"thinking_level": thinking_level},
        response_format={
            "type": "text",
            "mime_type": "application/json",
            "schema": PartDetailPlan.model_json_schema(),
        },
    )
    if not interaction.output_text:
        raise ValueError(f"Empty output from {model}")
    return PartDetailPlan.model_validate_json(interaction.output_text)


async def describe_part(part: str, path: list[str], sources: list[dict]) -> PartDetailPlan:
    root_topic = path[0] if path else part
    full_path = " > ".join(path) if path else part
    source_text = "\n\n".join(
        f"[{i}] {s['title']} ({s['url']})\n{s['content']}" for i, s in enumerate(sources)
    ) or "(no sources found: use well-established textbook knowledge)"

    prompt = PROMPT.format(root_topic=root_topic, full_path=full_path, part=part, sources=source_text)
    try:
        return await _generate_detail(config.MODEL_IDS["plan"], "low", prompt)
    except (ValidationError, ValueError):
        return await _generate_detail(config.MODEL_IDS["fallback"], "medium", prompt)
