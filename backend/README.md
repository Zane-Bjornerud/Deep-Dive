# DeepDive — Back-End (`backend/`)

Async **Python + FastAPI** service powering topic gating, web-grounded diagram planning, **F13 Espresso** vector generation, multimodal photo-to-diagram hotspot mapping, causal failure simulation, and **Gradium** neural TTS walkthroughs.

---

## Module Map (`backend/app/`)

| File | Responsibility |
| :--- | :--- |
| `main.py` | FastAPI app, CORS & HTTP security headers middleware, per-IP sliding-window rate limiter, in-memory LRU caches, and all 7 HTTP endpoints. |
| `config.py` | Reads API keys, `MODEL_IDS`, `ALLOWED_ORIGINS`, and `RATE_LIMIT_PER_MIN` strictly from environment variables. |
| `gate.py` | `v1beta` **Gemini Decisions API** (`gemini-decision-1`) calibrated `noul` gates (`~200ms`, `0` output tokens) for both text topics (`is_diagrammable`) and uploaded images (`is_image_diagrammable`). |
| `sources.py` | Warm `httpx.AsyncClient` wrapper around **Tavily Search API** with server-side `http(s)` URL validation and length caps. |
| `planner.py` | **Gemini 4 Hydrogen** (`thinking_level="low"`, **Neon** `"medium"` fallback) structured planner classifying `diagram_kind` (`"physical"` vs. `"schematic"`), parts, citations, prompts, and schematic edges. |
| `vision_planner.py` | Pure-Python `PNG`/`JPEG`/`WebP` magic-byte & dimension validator (`≤4 MB`, `≤8192px`, `≤25 MP`) + Gemini 4 multimodal `box_2d` (`[ymin, xmin, ymax, xmax]` in `0..1000`) component detector. |
| `espresso.py` | **F13 Espresso** OpenAI-compatible SVG client behind `asyncio.Semaphore(2)` (`~2 req/s` cap) with `Retry-After` backoff on `429`/`502`/`504`. |
| `locator.py` | Uses Gemini 4 Hydrogen + `<2 KB` SVG shape bounding-box summaries to place exact `(anchor_x, anchor_y)` pointer pins for any planned parts Espresso didn't label natively. |
| `svg_tools.py` | `defusedxml`-backed SVG sanitizer, canonical synonym/Latin-plural label matcher, non-crossing margin callout injector, `build_photo_svg` overlay builder, `build_schematic_svg` block-and-arrow renderer, and duplicate-parent zoom cropper. |
| `part_detail.py` | Lazy on-demand 3–4 sentence grounded breakdown for promoted native Espresso `<text>` labels. |
| `what_if.py` | Tavily + Gemini 4 Hydrogen failure-mode simulator mapping downstream ripple effects onto sibling SVG parts. |
| `vocal_tour.py` | Cohesive lab-partner tour script generator + **Gradium** (`gradium>=0.6.5`) `audio/wav` synthesizer with `https://*.gradium.ai` SSRF protection. |
| `static/index.html` | Minimal zero-dependency same-origin test page served at `GET /`. |

---

## Run Locally

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # paste ESPRESSO_API_KEY, GEMINI_API_KEY, TAVILY_API_KEY, GRADIUM_API_KEY
uvicorn app.main:app --reload --port 8080
```

- **Interactive Swagger / OpenAPI UI:** `http://localhost:8080/docs`
- **Health Check:** `http://localhost:8080/health` → `{"ok": true}`
- **Built-in Minimal Test Page:** `http://localhost:8080/`

---

## Endpoints

### 1. `POST /diagram`
Generates an interactive SVG diagram for a root topic or recursive `"Dive deeper"` sub-part.

```json
// Request
{ "topic": "left ventricle", "parent_path": ["human heart"] }
```

```json
// Response
{
  "topic": "left ventricle",
  "path": ["human heart", "left ventricle"],
  "title": "Left Ventricle Cross-Section",
  "summary": "Thick-walled lower left chamber that pumps oxygenated blood into the systemic aorta.",
  "svg": "<svg ...>...</svg>",
  "parts": [
    {
      "index": 0,
      "label": "Mitral valve",
      "description": "3-4 grounded sentences...",
      "lazy": false,
      "sources": [{ "title": "...", "url": "https://..." }],
      "in_svg": true,
      "dive_deeper": { "topic": "Mitral valve", "parent_path": ["human heart", "left ventricle"] }
    }
  ],
  "svg_labels": ["Mitral valve"],
  "sources": [{ "title": "...", "url": "https://..." }]
}
```

### 2. `POST /diagram-from-image`
Validates an uploaded/pasted image (`PNG`, `JPEG`, or `WebP`), embeds the exact image inside an interactive `<svg data-photo-diagram="true">`, and attaches `box_2d` hotspots, edge pills, and Tavily citations.

```json
{ "image_base64": "<base64>", "mime_type": "image/jpeg", "hint": "optional caption or focus" }
```

### 3. `POST /part-detail`
Hydrates descriptions and citations on demand when a student clicks an unplanned native Espresso `<text>` label (`lazy: true`).

```json
{ "part": "Superior vena cava", "path": ["Human heart"] }
```

### 4. `POST /what-if`
Simulates real clinical or engineering failure cascades when `part` fails within `path`.

```json
{ "part": "Mitral valve", "path": ["Human heart"], "other_parts": ["Left atrium", "Left ventricle", "Aorta"] }
```

### 5. `POST /vocal-tour/script` & `POST /vocal-tour/speech`
Generates a structured walkthrough script (`intro`, ordered `segments`, `outro`) and synthesizes `audio/wav` audio clips via **Gradium**.

---

## Deploy to Google Cloud Run

```bash
gcloud auth login
gcloud config set project YOUR_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com

# Store keys in Secret Manager (never passed as plain env vars in repo)
printf '%s' "$ESPRESSO_API_KEY" | gcloud secrets create espresso-key --data-file=-
printf '%s' "$GEMINI_API_KEY"   | gcloud secrets create gemini-key   --data-file=-
printf '%s' "$TAVILY_API_KEY"   | gcloud secrets create tavily-key   --data-file=-
printf '%s' "$GRADIUM_API_KEY"  | gcloud secrets create gradium-key  --data-file=-

PROJECT_NUMBER=$(gcloud projects describe "$(gcloud config get-value project)" --format='value(projectNumber)')
for s in espresso-key gemini-key tavily-key gradium-key; do
  gcloud secrets add-iam-policy-binding "$s" \
    --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
    --role=roles/secretmanager.secretAccessor
done

cd backend
gcloud run deploy deepdive-api --source . --region europe-west1 \
  --allow-unauthenticated --timeout 300 --memory 512Mi --max-instances 3 \
  --set-secrets ESPRESSO_API_KEY=espresso-key:latest,GEMINI_API_KEY=gemini-key:latest,TAVILY_API_KEY=tavily-key:latest,GRADIUM_API_KEY=gradium-key:latest \
  --set-env-vars "^@^ALLOWED_ORIGINS=http://localhost:5173,https://deepdive-lac.vercel.app"
```

> **Rotating the 48h Espresso key:**
> `printf '%s' "$NEW_KEY" | gcloud secrets versions add espresso-key --data-file=-` followed by re-running `gcloud run deploy` to roll out a fresh revision.
