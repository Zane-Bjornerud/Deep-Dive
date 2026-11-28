"""Step 1: Tavily web search, so Gemini's facts are grounded in real, citable pages."""
import httpx

from . import config

TAVILY_URL = "https://api.tavily.com/search"


async def search(query: str, max_results: int = 5) -> list[dict]:
    async with httpx.AsyncClient(timeout=20) as client:
        resp = await client.post(
            TAVILY_URL,
            headers={"Authorization": f"Bearer {config.TAVILY_API_KEY}"},
            json={"query": query, "max_results": max_results, "search_depth": "basic"},
        )
        resp.raise_for_status()
    return [
        {"title": r.get("title", ""), "url": r.get("url", ""), "content": r.get("content", "")[:1500]}
        for r in resp.json().get("results", [])
    ]
