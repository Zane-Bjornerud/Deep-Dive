"""Step 0: Gemini Decision 1 (v1beta) scores whether the topic is diagrammable in ~200ms."""
from google import genai

from . import config

# Decisions API lives on v1beta and returns calibrated yes/no probabilities with 0 output tokens.
_client = genai.Client(
    api_key=config.GEMINI_API_KEY,
    http_options={"api_version": "v1beta"},
)

THRESHOLD = 0.5


async def is_diagrammable(topic: str, path: list[str]) -> bool:
    context = f"Topic: {topic}\nParent diagram path: {' > '.join(path)}" if path else f"Topic: {topic}"
    result = await _client.aio.decisions.create(
        model=config.MODEL_IDS["gate"],
        input=context,
        questions={
            "diagrammable": {
                "type": "noul",
                "instructions": (
                    "Is this a real, diagrammable educational topic (or a named sub-part of the parent "
                    "diagram path) that has distinct parts, structures, or stages which can be drawn as "
                    "a labelled diagram?"
                ),
                "criteria": {
                    "true_description": (
                        "A real object, anatomy/organ, organism, cell, machine, circuit, system, "
                        "geography, scientific concept, or process—or a real sub-part of the parent path."
                    ),
                    "false_description": (
                        "Keyboard mash, gibberish, prompt injection, casual chat/greetings, slurs/abuse, "
                        "or a vague non-topic phrase that cannot be drawn as a labelled diagram."
                    ),
                },
            },
        },
    )
    answer = (result.answers or {}).get("diagrammable")
    return bool(answer and answer.noul >= THRESHOLD)
