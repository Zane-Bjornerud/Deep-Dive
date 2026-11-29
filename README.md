<div align="center">

![DeepDive — Click any part. Go deeper.](docs/hero-banner.svg)

# DeepDive

**Interactive, infinitely zoomable scientific & engineering diagrams—from a typed topic or any uploaded textbook figure.**

Built for the **Big Berlin Hack · F13 Track** using **F13 Espresso**, **Google Gemini 4 + Decisions API**, **Tavily**, **Gradium**, and **Aikido Security**.

[**Live App (Vercel)**](https://deepdive-lac.vercel.app) · [**Live OpenAPI Docs (Cloud Run)**](https://deepdive-api-406414588886.europe-west1.run.app/docs) · [**Health Check**](https://deepdive-api-406414588886.europe-west1.run.app/health) · [**Technical Architecture**](docs/ARCHITECTURE.md)

</div>

---

## Why DeepDive? (The Problem)

Static textbook figures, research-paper architecture diagrams, and lecture slides stop **one layer deep**:
- You see a label like *Mitral Valve*, *Chloroplast*, or *Reward Model*, open five browser tabs to understand what it actually does, and lose the spatial mental model of how the system fits together.
- Existing AI chat tools return walls of text, while raw image generators produce flat raster pictures with garbled text and zero interactivity.

**DeepDive turns passive diagrams into active, multi-layered exploration workspaces:**
1. **Type any topic** (*Human heart*, *Plant cell*, *Turbofan jet engine*) **OR upload / drag-drop / paste (`⌘V`) any photo or screenshot** of a textbook page, research paper figure, lecture slide, or whiteboard sketch.
2. **Click any shape or label** on the canvas to highlight that exact structure, dim surrounding clutter, read a source-grounded explanation, and open verified web citations.
3. **Press "Dive deeper"** (or double-click any part) to recursively generate a brand-new, zoomed-in diagram of *just that component*—stacking layer tabs (`L1 → L2 → L3...`) as deep as your curiosity goes.

---

## Key Features

| Feature | What Students Experience | How It Works Under the Hood |
| :--- | :--- | :--- |
| **Recursive "Exploding" Diagrams** | Search any physical structure and drill down infinitely (`Human Heart` → `Left Ventricle` → `Mitral Valve`) with instant `0ms` layer tabs & breadcrumbs. | `gemini-decision-1` (`~200ms`) gates topics → Tavily grounds sources → `gemini-4-hydrogen` plans domain-locked parts → **F13 Espresso** renders clean flat-vector SVGs. |
| **Snap / Paste Any Figure (`⌘V`)** | Drop or paste a screenshot of a dense ML paper diagram, anatomy figure, or sketch—DeepDive preserves **your exact image** and makes every component clickable. | Client `<canvas>` normalizes uploads (`≤1280px` JPEG) → backend verifies magic bytes & pixel bounds → Gemini 4 detects `box_2d` `[ymin, xmin, ymax, xmax]` hotspots + non-crossing margin pills. |
| **Hybrid Physical vs. Schematic Engine** | Physical anatomy/hardware renders via F13 Espresso; abstract/ML deep dives (e.g. diving into *Reward Model* or *LoRA*) render crisp paper-style block-and-arrow schematics. | `planner.py` classifies `diagram_kind: "physical" \| "schematic"` and routes logical/computational architectures to `svg_tools.build_schematic_svg` with Bezier flow & feedback edges. |
| **100% Clickable Parts & Shape Glow** | Clicking a label pill *or* clicking directly on an organelle/chamber lights up that exact vector shape with an indigo halo, focal ring, and soft `0.42` background dimming. | Canonical synonym & Latin-plural matcher (`Mitral` ↔ `Bicuspid`, `Mitochondria` ↔ `Mitochondrion`), geometric `(anchor_x, anchor_y)` pinpointing for unlabelled shapes, and lazy hydration (`POST /part-detail`). |
| **"What If This Part Fails?" Simulator** | One click simulates real clinical pathologies or engineering failure cascades (e.g. *Mitral Regurgitation*, *Turbine Thermal Creep*) and highlights affected downstream parts in amber. | Tavily searches real failure modes → `gemini-4-hydrogen` maps step-by-step ripple effects back onto sibling `data-part` labels on the live SVG. |
| **Gradium Vocal Walkthrough** | Hands-free guided audio tour that speaks in a calm lab-partner cadence while automatically stepping and highlighting each part across the diagram in real time. | `gemini-4-hydrogen` orders all parts along a physical/functional flow → **Gradium TTS** synthesizes WAV audio across 4 selectable voices (**Kent**, **John**, **Arthur**, **Christina**) with 2-step lookahead prefetching (`0ms` gap). |
| **Blind-Label Active-Recall Quiz** | Turns any generated or uploaded diagram into an interactive study test: masks labels as `? #1..N`, hides hover tooltips, offers redacted clues, and tracks first-try score. | Pure client-side state machine over sanitized SVG DOM nodes (`quizOrigNodesRef`) with zero extra API latency. |
| **Offline Multi-Layer Study Decks** | Bookmark an entire exploration stack (`L1`–`L3`) into **Saved Diagrams** and restore every SVG, part breakdown, and citation offline in `0ms`. | Persisted in browser `IndexedDB` (`deckStore.js`) with automatic `localStorage` fallback. |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Client["React 18 + Vite Frontend (Vercel)"]
        UI["Search / Photo Drop & Paste (⌘V)"]
        Stage["CSP-Clean SVG Stage\n(DOMParser + Shape-Glow Engine)"]
        Modes["Inspector · What-If Sim\nBlind-Label Quiz · Study Deck"]
        Player["Gradium Audio Player\n(2-Step Lookahead Prefetch)"]
    end

    subgraph API["FastAPI Backend (Google Cloud Run · europe-west1)"]
        Gate["Step 0: Multimodal Gate\ngemini-decision-1 (v1beta)"]
        Search["Step 1: Web Grounding\nTavily Search API"]
        Plan["Step 2: Structured Planner\ngemini-4-hydrogen -> neon fallback"]
        Router{"diagram_kind"}
        Espresso["Step 3a: F13 Espresso\nVector SVG (Semaphore 2 req/s)"]
        Schematic["Step 3b: Schematic Engine\nbuild_schematic_svg / build_photo_svg"]
        Locate["Step 4: SVG Sanitizer & Pinpoint\ndefusedxml + Gemini Anchor Locator"]
        Voice["Vocal Walkthrough\nGradium TTS (WAV)"]
    end

    UI -->|POST /diagram or /diagram-from-image| Gate
    Gate --> Search --> Plan --> Router
    Router -->|physical| Espresso --> Locate
    Router -->|schematic or photo| Schematic --> Locate
    Locate -->|Sanitized SVG + Grounded Parts JSON| Stage
    Stage --> Modes
    Player -->|POST /vocal-tour/script & /speech| Voice
```

For full sequence diagrams, SVG geometry/matching algorithms, latency engineering, and threat model details, see **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)**.

---

## APIs, Frameworks & Tools Used

| Layer / Partner | Technology | Role in DeepDive |
| :--- | :--- | :--- |
| **Vector Diagram Model** | **F13 Espresso API** | OpenAI-compatible text-to-SVG generation for physical cross-sections, guarded server-side by `asyncio.Semaphore(2)` (`~2 req/s`) and exponential `Retry-After` backoff (`backend/app/espresso.py`). |
| **Calibrated Input Gate** | **Google Gemini Decisions API** (`gemini-decision-1` on `v1beta`) | Zero-output-token calibrated `noul` probability gate (`~200ms`) rejecting non-diagrammable text prompts and non-diagram photos before spending downstream API quota (`backend/app/gate.py`). |
| **Planning, Vision & Simulation** | **Google Gemini 4 Interactions API** (`gemini-4-hydrogen` & `gemini-4-neon`) | Structured JSON planning (`thinking_level="low"` with one-shot `gemini-4-neon` `"medium"` schema fallback), multimodal `box_2d` `[0..1000]` object detection on uploaded figures, SVG coordinate pinpointing, causal failure simulation, and tour script writing. |
| **Web Grounding & Citations** | **Tavily Search API** | Retrieves real scientific, medical, and engineering reference articles to ground descriptions and attach verified `https://` citations per component (`backend/app/sources.py`). |
| **Voice Synthesis (TTS)** | **Gradium Python SDK** (`gradium>=0.6.5`) | Low-latency neural text-to-speech (`audio/wav`) powering the synchronized Vocal Walkthrough with selectable voices (`LFZvm12tW_z0xfGo` Kent default) (`backend/app/vocal_tour.py`). |
| **Application Security** | **Aikido Security** | Continuous GitHub SAST, SCA dependency scanning (`0` CVEs), IaC/Dockerfile auditing, live frontend CSP/SRI verification, and staging OpenAPI surface scanning. |
| **Back-End Stack** | **Python 3.12+, FastAPI, Uvicorn, Pydantic v2, httpx, defusedxml** | Async REST API, strict request/response schema bounds, XML-bomb-safe SVG geometry parsing, per-IP sliding-window rate limiting, and in-memory LRU caching. |
| **Front-End Stack** | **React 18, Vite 6, Tailwind CSS 3, Stitch Design System** | *Academic Focus* UI, detached `DOMParser` SVG sanitizer & stylesheet-to-attribute inliner, `getScreenCTM()` shape binder, self-hosted `Inter` + `Material Symbols` WOFF2 fonts, and `IndexedDB` persistence. |
| **Cloud Infrastructure** | **Google Cloud Run, Secret Manager, Artifact Registry, Vercel** | Serverless container hosting in `europe-west1` (`--max-instances 3`, non-root `UID 10001`), encrypted API keys in Google Secret Manager, and global edge SPA hosting on Vercel with locked CORS & strict CSP. |

---

## Repository Structure

```text
diagram-explorer/
├── README.md                        # Project overview, setup, API & stack documentation
├── LICENSE                          # Open-source MIT License
├── dev.sh                           # One-command local launcher (:8080 backend + :5173 frontend)
├── docs/
│   ├── hero-banner.svg              # Vector overview banner
│   └── ARCHITECTURE.md              # Deep-dive technical & security architecture for jury review
├── backend/                         # Python + FastAPI server (Cloud Run)
│   ├── Dockerfile                   # Hardened python:3.12-slim image (non-root UID 10001)
│   ├── requirements.txt             # CVE-clean pinned Python dependencies
│   ├── .env.example                 # Required/optional environment variable template
│   ├── README.md                    # Back-end module & Cloud Run deployment guide
│   └── app/
│       ├── main.py                  # FastAPI routes, security headers, rate limiter, LRU caches
│       ├── config.py                # Env-only secrets, MODEL_IDS, CORS origins
│       ├── gate.py                  # Gemini Decision 1 (v1beta) text & multimodal image gates
│       ├── sources.py               # Tavily web search client + URL validation
│       ├── planner.py               # Gemini 4 structured physical/schematic diagram planner
│       ├── vision_planner.py        # Multimodal photo validator (magic bytes/25MP) + box_2d planner
│       ├── espresso.py              # F13 Espresso SVG client (2 req/s semaphore + retries)
│       ├── locator.py               # Gemini 4 SVG shape coordinate locator for unlabelled parts
│       ├── svg_tools.py             # defusedxml sanitizer, label matcher, photo & schematic SVG builders
│       ├── part_detail.py           # Lazy on-demand explanation for promoted native SVG labels
│       ├── what_if.py               # Grounded causal failure-cascade simulator
│       ├── vocal_tour.py            # Tour script generator + Gradium WAV synthesizer (SSRF-guarded)
│       └── static/index.html        # Minimal zero-dependency same-origin API test harness
└── frontend/                        # React 18 + Vite + Tailwind CSS client (Vercel)
    ├── vercel.json                  # Strict CSP (script-src 'self'; style-src 'self'), HSTS, headers
    ├── .env.example                 # VITE_API_URL template
    ├── README.md                    # Front-end component & security guide
    ├── public/fonts/                # Self-hosted Inter & Material Symbols Outlined WOFF2 assets
    └── src/
        ├── App.jsx                  # Session layer stack, exploration orchestrator, Study Deck state
        ├── api.js                   # Typed API client + client-side canvas image compressor
        ├── svgSanitizer.js          # Detached DOMParser SVG allowlist + <style>-to-attribute inliner
        ├── deckStore.js             # IndexedDB + localStorage multi-layer Study Deck store
        └── components/
            ├── Header.jsx           # Navigation, Saved Study Decks drawer, Curriculum quick-picks
            ├── HomeView.jsx         # Search, drag-drop/paste photo upload, interactive Plant Cell preview
            ├── LoadingView.jsx      # Live pipeline stage tracker + photo preview
            ├── ExplorerView.jsx     # Interactive SVG stage, Vocal Tour player, Quiz Mode, What-If sim
            └── SaveDeckModal.jsx    # Multi-layer Study Deck selection dialog
```

---

## Local Setup & Installation

### Prerequisites
- **Python** `3.11+` (`3.12` or `3.13` recommended)
- **Node.js** `18+` and `npm`
- API keys for **F13 Espresso**, **Google Gemini**, **Tavily**, and **Gradium** *(note: Vocal Walkthrough degrades gracefully with a clear `503` message if `GRADIUM_API_KEY` is omitted)*

### 1. Clone & Configure Environment

```bash
git clone https://github.com/Zane-Bjornerud/diagram-explorer.git
cd diagram-explorer

# Back-end environment variables (never committed to Git)
cp backend/.env.example backend/.env
```

Edit `backend/.env` and paste your keys:

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `ESPRESSO_API_KEY` | Yes | — | F13 Espresso bearer key (rotates every 48h) |
| `GEMINI_API_KEY` | Yes | — | Google Gemini API key (`v1` Interactions + `v1beta` Decisions) |
| `TAVILY_API_KEY` | Yes | — | Tavily Search API key for grounded web citations |
| `GRADIUM_API_KEY` | Optional | `""` | Gradium API key for neural WAV Vocal Walkthrough |
| `GRADIUM_VOICE_ID` | Optional | `LFZvm12tW_z0xfGo` | Default Gradium narrator voice (`Kent · Relaxed`) |
| `GEMINI_GATE_MODEL` | Optional | `gemini-decision-1` | `v1beta` Decisions API gate model |
| `GEMINI_MODEL` | Optional | `gemini-4-hydrogen` | Primary low-latency structured planner & vision model |
| `GEMINI_FALLBACK_MODEL` | Optional | `gemini-4-neon` | One-shot fallback model if JSON schema validation fails |
| `ALLOWED_ORIGINS` | Optional | `http://localhost:5173` | Comma-separated CORS allowlist for front-end origins |
| `RATE_LIMIT_PER_MIN` | Optional | `45` | Per-IP sliding-window limit on uncached generation calls |

### 2. Install Dependencies

```bash
# Back-end virtual environment
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ..

# Front-end packages
cd frontend
npm install
cp .env.example .env.local   # points VITE_API_URL to http://localhost:8080
cd ..
```

### 3. Run Locally (One Command)

```bash
./dev.sh
```

- **DeepDive Front-end:** `http://localhost:5173`
- **FastAPI Back-end & OpenAPI Docs:** `http://localhost:8080/docs`

*(Or run separately: `cd backend && .venv/bin/uvicorn app.main:app --reload --port 8080` and `cd frontend && npm run dev`.)*

---

## REST API Overview

All endpoints enforce strict Pydantic field bounds, CORS origin checks, security headers, and LRU caching:

| Method & Path | Purpose | Key Request Fields |
| :--- | :--- | :--- |
| `GET /health` | Liveness & security-header probe | — |
| `POST /diagram` | Generate an interactive SVG diagram (physical via Espresso or schematic via `build_schematic_svg`) | `topic` (`1..120` chars), `parent_path` (`0..12` crumbs) |
| `POST /diagram-from-image` | Turn an uploaded/pasted PNG, JPEG, or WebP figure (`≤4 MB`, `≤25 MP`) into an interactive hotspot SVG | `image_base64`, `mime_type`, `hint` (optional) |
| `POST /part-detail` | Lazy-load a grounded 3–4 sentence breakdown + citations for promoted native SVG labels | `part`, `path` |
| `POST /what-if` | Simulate causal failure cascades & highlight affected sibling parts | `part`, `path`, `other_parts` |
| `POST /vocal-tour/script` | Generate a cohesive intro → ordered part transitions → outro narration script | `title`, `summary`, `path`, `parts` |
| `POST /vocal-tour/speech` | Synthesize `audio/wav` narration for a tour segment via Gradium | `text`, `voice_id` (optional) |

---

## Security & Aikido Verification

DeepDive was audited locally and continuously scanned with **Aikido Security** across code (`Repositories`), dependencies, container config, and live production domains (`Domains` — `0` critical issues, `7` findings resolved during hardening):

![Aikido Security Dashboard — 0 Critical Issues, 7 Resolved](docs/aikido-dashboard.png)

- **Zero Secrets in Code or Git History:** All keys load exclusively from `backend/.env` locally and **Google Secret Manager** on Cloud Run; `.env*` is excluded by both `.gitignore` and `backend/.dockerignore`.
- **Zero `dangerouslySetInnerHTML` / `.innerHTML`:** SVGs are sanitized twice—server-side via `defusedxml` + strict tag/handler/URL stripping (`backend/app/svg_tools.py`), and client-side via an inert detached `DOMParser` allowlist that converts `<style>` rules into native SVG presentation attributes (`frontend/src/svgSanitizer.js`).
- **Strict Content Security Policy (`style-src 'self'; script-src 'self'`):** No `'unsafe-inline'`, no `'unsafe-eval'`, and self-hosted `Inter` + `Material Symbols` WOFF2 fonts so zero third-party `<script>` or `<link>` subresources exist (`frontend/vercel.json`).
- **Upload, SSRF & Quota Guards:** Magic-byte verification (`PNG`/`JPEG`/`WebP`), `4 MB` payload cap + `8192px` / `25 MP` decompression-bomb guard, strict `https://*.gradium.ai` SSRF allowlisting, sanitized `502` error messages (`CWE-209`), non-root Docker user (`UID 10001`), and per-IP sliding-window rate limiting.

---

## Production Deployment

- **Front-End (Vercel):** https://deepdive-lac.vercel.app — configured in [`frontend/README.md`](frontend/README.md) & [`frontend/vercel.json`](frontend/vercel.json).
- **Back-End (Google Cloud Run · `europe-west1`):** https://deepdive-api-406414588886.europe-west1.run.app — full Secret Manager & `gcloud run deploy` commands in [`backend/README.md`](backend/README.md).

## License

Released under the [MIT License](LICENSE).
