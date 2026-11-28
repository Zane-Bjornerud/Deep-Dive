"""Step 3: F13 Espresso turns the planned prompt into an SVG."""
import asyncio

import httpx

from . import config

URL = "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1/chat/completions"

# Espresso allows 2 requests/second per user, so never send more than 2 at once.
_slots = asyncio.Semaphore(2)
_http = httpx.AsyncClient(timeout=180.0)


class EspressoError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code = status, code


async def draw(prompt: str, attempts: int = 3) -> str:
    async with _slots:
        for attempt in range(attempts):
            resp = await _http.post(
                URL,
                headers={"Authorization": f"Bearer {config.ESPRESSO_API_KEY}"},
                json={"model": "espresso", "messages": [{"role": "user", "content": prompt}]},
            )
            if resp.status_code == 200:
                return resp.json()["choices"][0]["message"]["content"]
            error = (
                resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
            ).get("error", {})
            retryable = resp.status_code in (429, 502, 504)
            if not retryable or attempt == attempts - 1:
                raise EspressoError(resp.status_code, error.get("code", "unknown"), error.get("message", resp.text[:200]))
            await asyncio.sleep(float(resp.headers.get("Retry-After", 1 + attempt)))
    raise AssertionError("unreachable")
