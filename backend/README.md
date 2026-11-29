# DeepDive: back-end

Type a topic, get a labelled diagram. Click any part, get that part's diagram. Repeat.

```text
POST /diagram {topic, parent_path}
  0. Gate     -> gemini-decision-1 (v1beta Decisions API) rejects non-topics in ~200ms
  1. Tavily   -> 5 web sources about the topic        (grounding + citations)
  2. Gemini 4 -> gemini-4-hydrogen ("low") structured JSON plan: parts, facts, Espresso prompt
                 (retries once with gemini-4-neon at "medium" if JSON validation fails)
  3. Espresso -> SVG (server-side 2 req/s semaphore)
  4. Sanitize -> strip scripts/handlers/foreignObject, tag matching <text> with data-part="<index>"
  5. Cache    -> LRU cache by path, return JSON
```

## Run locally

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # then paste your keys (ESPRESSO, GEMINI, TAVILY, GRADIUM) into .env
uvicorn app.main:app --reload --port 8080
```

Open http://localhost:8080 for the test page (type a topic, click a label, read About/Sources,
press Dive deeper), or http://localhost:8080/docs: FastAPI generates an interactive page where you can try the endpoint.
(Why FastAPI: request validation and those docs come free from the type hints.)

## Models (`app/config.py`)

`MODEL_IDS` centralizes each Gemini job and allows env-var overrides:
- `gate` (`GEMINI_GATE_MODEL`, default `gemini-decision-1`): `v1beta` Decisions API calibrated `noul` check before calling Tavily or Espresso.
- `plan` (`GEMINI_PLAN_MODEL` / `GEMINI_MODEL`, default `gemini-4-hydrogen`): `v1` Interactions API at `thinking_level="low"`.
- `fallback` (`GEMINI_FALLBACK_MODEL`, default `gemini-4-neon`): One-shot retry at `thinking_level="medium"` if Hydrogen's JSON fails Pydantic validation.

## API

`POST /diagram`

```json
{ "topic": "left ventricle", "parent_path": ["human heart"] }
```

Start with `parent_path: []`. For "Dive deeper", POST the part's `dive_deeper` object back to `/diagram` as-is.

Response:

```json
{
  "topic": "left ventricle",
  "path": ["human heart", "left ventricle"],
  "title": "...",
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
  "svg_labels": ["every text label found in the SVG"],
  "sources": [{ "title": "...", "url": "https://..." }]
}
```

Front-end tip: parse and mount `svg` through a detached `DOMParser` allowlist sanitizer (`frontend/src/svgSanitizer.js`),
add CSS `[data-part]{cursor:pointer}`, and use one click handler that reads `event.target.closest("[data-part]").dataset.part`.
Parts with `in_svg: false` were not found in the picture: show them as buttons beside it.

Expect 10 to 60 seconds per new diagram (Espresso is the slow step), so show a loading state.
Revisiting a path is instant thanks to the cache.

## Deploy to Google Cloud Run

Why Cloud Run: you give it a container, it gives you an HTTPS URL, scales to zero when idle
(so it costs nearly nothing), and keys live in Secret Manager instead of the repo.

One-time setup (needs a Google Cloud project with billing on):

```bash
gcloud auth login
gcloud config set project YOUR_PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com

# Store each key as a secret (export the four keys in your shell first)
printf '%s' "$ESPRESSO_API_KEY" | gcloud secrets create espresso-key --data-file=-
printf '%s' "$GEMINI_API_KEY"   | gcloud secrets create gemini-key   --data-file=-
printf '%s' "$TAVILY_API_KEY"   | gcloud secrets create tavily-key   --data-file=-
printf '%s' "$GRADIUM_API_KEY"  | gcloud secrets create gradium-key  --data-file=-

# Let Cloud Run's default service account read them
PROJECT_NUMBER=$(gcloud projects describe $(gcloud config get-value project) --format='value(projectNumber)')
for s in espresso-key gemini-key tavily-key gradium-key; do
  gcloud secrets add-iam-policy-binding $s \
    --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
    --role=roles/secretmanager.secretAccessor
done
```

Deploy (run from `backend/`; Cloud Build builds the Dockerfile for you):

```bash
cd backend
gcloud run deploy deepdive-api --source . --region europe-west1 \
  --allow-unauthenticated --timeout 300 --memory 512Mi --max-instances 3 \
  --set-secrets ESPRESSO_API_KEY=espresso-key:latest,GEMINI_API_KEY=gemini-key:latest,TAVILY_API_KEY=tavily-key:latest,GRADIUM_API_KEY=gradium-key:latest \
  --set-env-vars ALLOWED_ORIGINS=http://localhost:5173
```

It prints the service URL. Later, add your deployed front-end's URL to `ALLOWED_ORIGINS`
(use `^` as the separator for comma lists: `--set-env-vars "^@^ALLOWED_ORIGINS=http://localhost:5173,https://your-app.vercel.app"`).

Notes:
- `--max-instances 3` caps cost if someone hammers the public URL. It also keeps the cache useful,
  since each instance has its own cache.
- The Espresso key expires after 48 hours. Add the new one with
  `printf '%s' "$NEW_KEY" | gcloud secrets versions add espresso-key --data-file=-`
  and re-run the deploy command so a new revision picks it up.

## Security (for the Aikido scan)

- No keys in code: everything is read from env vars; `.env` is git-ignored and docker-ignored.
- SVG is sanitised (scripts, event handlers, `javascript:` links, `foreignObject` removed) before it reaches the browser.
- Input lengths are validated; CORS allows only listed origins; container runs as a non-root user.
