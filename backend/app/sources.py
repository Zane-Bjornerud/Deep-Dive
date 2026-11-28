"""Step 1: Tavily web search, so Gemini's facts are grounded in real, citable pages."""
import httpx

from . import config

TAVILY_URL = "https://api.tavily.com/search"

# Reuse one AsyncClient so TCP/TLS connections stay warm across clicks.
_http = httpx.AsyncClient(timeout=5.0)


async def search(query: str, max_results: int = 4) -> list[dict]:
    resp = await _http.post(
        TAVILY_URL,
        headers={"Authorization": f"Bearer {config.TAVILY_API_KEY}"},
        json={"query": query, "max_results": max_results, "search_depth": "basic"},
    )
    resp.raise_for_status()
    return [
        {"title": r.get("title", ""), "url": r.get("url", ""), "content": r.get("content", "")[:600]}
        for r in resp.json().get("results", [])
    ]
