"""Step 1: Tavily web search, so Gemini's facts are grounded in real, citable pages."""
import urllib.parse

import httpx

from . import config

TAVILY_URL = "https://api.tavily.com/search"

# Reuse one AsyncClient so TCP/TLS connections stay warm across clicks.
_http = httpx.AsyncClient(timeout=5.0)


def _is_safe_http_url(raw_url: str) -> bool:
    val = (raw_url or "").strip()
    if not val or len(val) > 1000:
        return False
    try:
        parsed = urllib.parse.urlparse(val)
    except ValueError:
        return False
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


async def search(query: str, max_results: int = 4) -> list[dict]:
    resp = await _http.post(
        TAVILY_URL,
        headers={"Authorization": f"Bearer {config.TAVILY_API_KEY}"},
        json={"query": query, "max_results": max_results, "search_depth": "basic"},
    )
    resp.raise_for_status()
    results: list[dict] = []
    for r in resp.json().get("results", []):
        url = (r.get("url") or "").strip()
        if not _is_safe_http_url(url):
            continue
        results.append(
            {
                "title": (r.get("title") or "").strip()[:240],
                "url": url,
                "content": (r.get("content") or "").strip()[:600],
            }
        )
    return results
