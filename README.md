# Diagram Explorer

> **Big Berlin Hack — F13 Track** · Interactive, infinitely zoomable textbook diagrams powered by **F13 Espresso**, **Google Gemini 4**, **Tavily**, **Gradium**, and **Aikido**.

## The Pitch

Static textbook diagrams stop one layer deep: you see a label like *Mitral valve* or *Combustion chamber*, open five browser tabs to understand what it actually does, and lose the big picture.

**Diagram Explorer** lets students "explode" any diagram recursively:
1. **Type any topic** (e.g., *human heart*, *plant cell*, *turbofan jet engine*) to generate a clean, labelled SVG diagram.
2. **Click any label** on the diagram to open a side panel with a plain-language explanation and a **Sources** tab of clickable, real-web citations.
3. **Click "Dive deeper"** on any part to generate a brand-new diagram of *just that component*—repeating as deep as curiosity goes, with instant cached **breadcrumbs** to jump back up.

---

## Architecture & Partner Stack

```text
POST /diagram { topic, parent_path }
  0. Cache      -> Instant hit if this breadcrumb path was already explored
  1. Gemini     -> gemini-decision-1 (v1beta Decisions API) ~200ms topic gate; rejects junk early
  2. Tavily     -> Top 5 web sources for grounded descriptions + clickable citations
  3. Gemini 4   -> gemini-4-hydrogen (thinking_level="low") structured JSON plan
                   └─ retries once with gemini-4-neon ("medium") if JSON validation fails
  4. Espresso   -> F13 OpenAI-compatible API renders the textbook SVG (2 req/s server semaphore)
  5. Sanitize   -> Strips scripts/handlers/foreignObject, tags <text data-part="i">, caches & returns
```

- **F13 Espresso** — Server-only SVG generation behind an `asyncio.Semaphore(2)` rate limiter (`~2 req/s`, 48h rotating key in Secret Manager / `.env`).
- **Google Gemini 4 + Decisions API** — Right-sized model per job (`MODEL_IDS` in `backend/app/config.py`): `gemini-decision-1` for zero-output-token gating, `gemini-4-hydrogen` (`low`) for fast free-tier planning, and `gemini-4-neon` (`medium`) as a one-shot schema validation fallback.
- **Tavily** — Grounds every part's explanation and failure-mode simulation in real, citable web URLs.
- **Gradium** — Powers the guided **Vocal Walkthrough**, synthesizing natural speech with a smooth introduction, synced part-by-part transitions across the SVG, and a cohesive wrap-up.
- **Aikido Security** — Zero secrets in code, strict SVG sanitization before DOM injection, input length bounds, locked CORS (`ALLOWED_ORIGINS`), and a non-root Docker user.

---

## Monorepo Structure

```text
diagram-explorer/
├── backend/       # Python + FastAPI API, Gemini 4 planner/gate, Espresso client, Dockerfile
├── frontend/      # React + Vite interactive diagram explorer UI
├── .gitignore     # Keeps all .env files, .venv, and node_modules out of Git
└── README.md
```

---

## Run Locally

### 1. Back-end (`backend/`)

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # paste ESPRESSO_API_KEY, GEMINI_API_KEY, TAVILY_API_KEY into backend/.env
uvicorn app.main:app --reload --port 8080
```

- Built-in test harness: `http://localhost:8080`
- Interactive OpenAPI docs: `http://localhost:8080/docs`

### 2. Front-end (`frontend/`)

```bash
cd frontend
npm install
npm run dev            # opens http://localhost:5173 (allowed by default ALLOWED_ORIGINS)
```

Set `VITE_API_URL=http://localhost:8080` in `frontend/.env.local` (or point to your Cloud Run URL in production).

---

## API Contract (`POST /diagram`)

Request:

```json
{ "topic": "left ventricle", "parent_path": ["human heart"] }
```

Response:

```json
{
  "topic": "left ventricle",
  "path": ["human heart", "left ventricle"],
  "title": "Left Ventricle",
  "summary": "Two sentences for the student.",
  "svg": "<svg ...>...<text data-part=\"0\">Mitral valve</text>...</svg>",
  "parts": [
    {
      "index": 0,
      "label": "Mitral valve",
      "description": "2-3 sentences for the side panel.",
      "sources": [{ "title": "...", "url": "https://..." }],
      "in_svg": true,
      "dive_deeper": { "topic": "Mitral valve", "parent_path": ["human heart", "left ventricle"] }
    }
  ],
  "svg_labels": ["Mitral valve"],
  "sources": [{ "title": "...", "url": "https://..." }]
}
```

---

## Deployment

- **Back-end → Google Cloud Run**: Containerized in `backend/Dockerfile` with API keys mounted from Google Secret Manager (`espresso-key`, `gemini-key`, `tavily-key`). Full commands in [`backend/README.md`](backend/README.md).
- **Front-end → Vercel**: Deployed from `frontend/` with `VITE_API_URL` pointing at Cloud Run and the Vercel domain added to Cloud Run's `ALLOWED_ORIGINS`.
