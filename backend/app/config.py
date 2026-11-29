"""All settings come from environment variables, so no secret ever lives in the code."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")
load_dotenv()  # fallback if .env is in cwd; no-op on Cloud Run


def _require(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing environment variable {name}. See .env.example.")
    return value


def _env(name: str, default: str) -> str:
    return os.environ.get(name, "").strip() or default


ESPRESSO_API_KEY = _require("ESPRESSO_API_KEY")
GEMINI_API_KEY = _require("GEMINI_API_KEY")
TAVILY_API_KEY = _require("TAVILY_API_KEY")

# Gradium TTS settings (checked on-demand so the rest of the API still boots before key is pasted)
GRADIUM_API_KEY = os.environ.get("GRADIUM_API_KEY", "").strip()
GRADIUM_VOICE_ID = _env("GRADIUM_VOICE_ID", "LFZvm12tW_z0xfGo")
GRADIUM_BASE_URL = os.environ.get("GRADIUM_BASE_URL", "").strip()

# Right-sized Gemini model per job, each overridable via environment variable.
MODEL_IDS = {
    "gate": _env("GEMINI_GATE_MODEL", "gemini-decision-1"),
    "plan": _env("GEMINI_PLAN_MODEL", _env("GEMINI_MODEL", "gemini-4-hydrogen")),
    "fallback": _env("GEMINI_FALLBACK_MODEL", "gemini-4-neon"),
}

ALLOWED_ORIGINS = [
    o.strip() for o in os.environ.get("ALLOWED_ORIGINS", "http://localhost:5173").split(",") if o.strip()
]
RATE_LIMIT_PER_MIN = max(5, int(_env("RATE_LIMIT_PER_MIN", "45")))
