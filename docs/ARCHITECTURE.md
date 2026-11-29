# DeepDive — Technical Architecture & Engineering Notes

This document provides an under-the-hood walkthrough of DeepDive's pipeline design, SVG geometry algorithms, multimodal vision overlay, rate-limit engineering, and security architecture for technical evaluation.

---

## 1. End-to-End Request Lifecycles

### A. Text Topic → Interactive Physical or Schematic Diagram (`POST /diagram`)

```mermaid
sequenceDiagram
    autonumber
    actor Student
    participant FE as React Frontend (Vercel)
    participant API as FastAPI (Cloud Run)
    participant Gate as Gemini Decision 1 (v1beta)
    participant Tavily as Tavily Search
    participant Plan as Gemini 4 Hydrogen / Neon
    participant Esp as F13 Espresso API

    Student->>FE: Enter topic or click "Dive deeper"
    FE->>API: POST /diagram { topic, parent_path }
    API->>API: Check path LRU cache (_cache)
    API->>Gate: Calibrated noul check (~200ms, 0 output tokens)
    Gate-->>API: noul >= 0.5 (diagrammable)
    API->>Tavily: Search domain-qualified query (top 4 sources)
    Tavily-->>API: Grounded titles, URLs, excerpts
    API->>Plan: Plan structured JSON (diagram_kind, parts, prompts, edges)
    alt diagram_kind == "physical"
        API->>Esp: Render flat-vector textbook SVG (Semaphore <= 2 req/s)
        Esp-->>API: Raw <svg>
        API->>API: defusedxml sanitize + canonical/synonym label matching
        opt Unlabelled planned parts remain
            API->>Plan: Locate exact (anchor_x, anchor_y) from <2KB SVG bbox summary
            API->>API: Expand viewBox margins & inject non-crossing elbow pointers
        end
    else diagram_kind == "schematic"
        API->>API: Render paper-style block & Bezier-arrow SVG (build_schematic_svg)
    end
    API-->>FE: Sanitized SVG + grounded parts + dive_deeper payloads
    FE->>FE: Detached DOMParser sanitize + getScreenCTM() shape-glow binding
```

### B. Uploaded / Pasted Figure → Interactive Hotspot Diagram (`POST /diagram-from-image`)

```mermaid
sequenceDiagram
    autonumber
    actor Student
    participant FE as React Frontend
    participant API as FastAPI
    participant Gate as Gemini Decision 1 (v1beta)
    participant Vis as Gemini 4 Hydrogen (Vision)
    participant Tavily as Tavily Search

    Student->>FE: Upload, drag-drop, or paste (⌘V) textbook/paper/slide image
    FE->>FE: Canvas normalize (<=1280px JPEG on #ffffff backdrop)
    FE->>API: POST /diagram-from-image { image_base64, mime_type, hint }
    API->>API: Verify <=4MB, PNG/JPEG/WebP magic bytes, <=8192px / <=25MP header dims
    API->>Gate: Multimodal is_image_diagrammable check (~200ms)
    Gate-->>API: noul >= 0.5
    API->>Vis: Extract canonical topic, descriptions & tight [ymin,xmin,ymax,xmax] (0-1000)
    Vis-->>API: PhotoPlan JSON
    API->>Tavily: Ground subject & match citations per detected component
    API->>API: build_photo_svg (embed exact user image + hotspot rects + edge pills)
    API-->>FE: Interactive photo-backed SVG + grounded parts
```

---

## 2. Core Engineering Decisions

### 2.1 Right-Sized Gemini Model Routing (`backend/app/config.py`)
Every AI step uses the smallest, fastest model that preserves accuracy:
1. **Input Gating (`gemini-decision-1` on `v1beta`):** Returns calibrated `noul` probabilities in `~200ms` with **zero output tokens**, rejecting gibberish, chat, or non-diagram photos before touching Tavily or F13 Espresso.
2. **Structured Planning & Multimodal Detection (`gemini-4-hydrogen` at `thinking_level="low"`):** Generates schema-validated JSON (`Plan`, `PhotoPlan`, `AnchorPlan`, `WhatIfPlan`, `VocalTourPlan`) with `store=False`.
3. **Resilient Fallback (`gemini-4-neon` at `thinking_level="medium"`):** Automatically retries once if a structured JSON response ever fails Pydantic validation.

### 2.2 Solving the Text-to-SVG Domain Boundary (Physical vs. Schematic)
F13 Espresso excels at **physical anatomy, cellular biology, and mechanical cross-sections**, whereas abstract ML/computational terms (*"Reward Model"*, *"Transformer Backbone"*, *"LoRA W_down"*) cause literal noun hallucinations in physical clipart models:
- **Uploaded Figures (`build_photo_svg`):** Instead of redrawing a student's research-paper figure from scratch, DeepDive embeds the student's **exact uploaded image** inside an `<svg data-photo-diagram="true">` coordinate space, overlays clickable `.diagram-photo-hotspot` bounding boxes, automatically chooses **top/bottom horizontal pill rows** for wide panoramic figures (`vw > 1.55 * vh`) vs. **left/right vertical columns** for standard figures, and cuts an `evenodd` dimming veil around the active box on click.
- **Recursive Deep Dives (`diagram_kind == "schematic"`):** When diving deeper into a computational or algorithmic block (e.g. `LLM Training` → `Reward Model`), `planner.py` sets `diagram_kind="schematic"`, assigning each sub-module a `(col, row, role)` grid coordinate and directed `edges`, which `svg_tools.build_schematic_svg` renders as a crisp vector architecture diagram with arched skip-connections and dashed feedback loops.

### 2.3 Canonical SVG Label Matching & Geometric Pinpointing (`backend/app/svg_tools.py`, `locator.py`)
Vector generators frequently vary phrasing (*"Bicuspid valve"* vs. *"Mitral valve"*, *"Permanent vacuole"* vs. *"Central vacuole"*, *"Mitochondrion"* vs. *"Mitochondria"*), omit a planned label, or add extra valid labels:
1. **3-Pass Matcher (`tag_native_parts`):**
   - Pass 1 normalizes textbook synonyms (`_SYNONYM_PAIRS`), irregular Latin/Greek plurals (`_IRREGULAR_SINGULARS`), and unambiguous substring matches.
   - Pass 2 performs conflict-checked head-noun matching (blocking directional conflicts like *Left* vs. *Right* or *Artery* vs. *Vein*).
   - Pass 3 promotes any remaining genuine SVG labels (`is_explorable_svg_label`, filtering out legends/units) as clickable `lazy: true` parts hydrated on first click via `POST /part-detail`.
2. **Compact Geometry Pinpointer (`extract_geometry_summary` + `locator.py`):**
   - For any planned part not labelled natively by Espresso, `svg_tools.py` parses path commands (`M/L/H/V/C/S/Q/T/A/Z`) and transforms (`translate`, `scale`) into a `<2 KB` text summary of shape centers, bounding boxes, and fill colors.
   - `gemini-4-hydrogen` places exact `(anchor_x, anchor_y)` pins onto the matching shapes, and `inject_pointed_labels` expands the `viewBox` into side margins with sorted, non-crossing solid leader lines that visually match native Espresso callouts.
3. **Duplicate-Parent Zoom Recovery:**
   - If Espresso ever returns an identical SVG on a deep dive (detected via SHA-256 `raw_svg_fingerprint`), `main.py` retries once with `closeup_prompt` and otherwise crops & clips the `viewBox` tightly around the sub-part anchors (`zoom_viewbox_to_anchors`).

### 2.4 Unified Client-Side Shape-Glow Engine (`frontend/src/components/ExplorerView.jsx`)
Rather than only highlighting text pills, `ExplorerView.jsx` binds **100% of parts** to their underlying vector artwork on mount:
- Traces native `<line>`, `<polyline>`, and open `<path>` leader segments in screen-transformed `getScreenCTM()` space from each `<text>` pill to its endpoint tip on the artwork.
- Probes `document.elementsFromPoint` around each anchor tip (filtering out full-canvas backdrops while preserving bordered interior structures like *Permanent vacuole* and grouping nested organelle details like cristae/thylakoids).
- Clicking either a label pill *or* the visual artwork itself dims non-selected shapes to `opacity: 0.42` and illuminates the selected structure with an indigo drop-shadow, highlighted leader line, and `10u` dashed focal ring.

### 2.5 Zero-Gap Synchronized Gradium Vocal Walkthrough (`vocal_tour.py`, `ExplorerView.jsx`)
- `POST /vocal-tour/script` orders every part into a logical physical/functional flow (e.g. venous return → chambers → arterial outflow) with plainspoken, non-performative narration and programmatic 100% part-coverage fallback.
- While segment `i` plays in the browser, `ExplorerView.jsx` prefetches WAV blobs for segments `i + 1` and `i + 2` via `POST /vocal-tour/speech` (backed by a server-side 120-clip WAV LRU cache and `asyncio.Semaphore(2)`), achieving `0ms` buffering between parts while syncing the SVG spotlight automatically.

---

## 3. Defense-in-Depth Security Model (Aikido Verified)

![Aikido Security Dashboard](../docs/aikido-dashboard.png)

| Threat Surface | Mitigation Implemented |
| :--- | :--- |
| **SVG / DOM XSS** | Dual sanitization: server `svg_tools.sanitize()` strips scripts, `foreignObject`, SMIL (`<set>`, `<animate*>`), event handlers (quoted, unquoted, slash-prefixed), and non-fragment `href`s; client `svgSanitizer.js` parses in an inert `DOMParser` document, converts `<style>`/`style=""` into allowlisted SVG presentation attributes, and mounts via `document.importNode` (**zero `dangerouslySetInnerHTML` or `.innerHTML`**). |
| **Strict CSP & SRI** | `frontend/vercel.json` enforces `default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` + HSTS. Fonts (`Inter` + `Material Symbols`) are self-hosted in `frontend/public/fonts/` so zero external `<script>`/`<link>` tags exist. |
| **XML Bombs / XXE** | All server XML parsing uses `defusedxml.ElementTree` after stripping `<!DOCTYPE>` and `<!ENTITY>` declarations. |
| **Image Upload DoS** | `vision_planner.validate_and_normalize_image` enforces `≤4 MB` decoded size, strict `PNG`/`JPEG`/`WebP` magic-byte headers, and pure-Python header inspection capping dimensions at `8192px` / `25 MP`. |
| **SSRF** | `vocal_tour._sanitize_base_url` requires `https://`, blocks IP literals (`ipaddress.ip_address`) and `localhost`, and restricts custom overrides strictly to `gradium.ai` / `*.gradium.ai`. |
| **API Quota Abuse & Info Leak** | Sliding-window per-IP rate limiter (`_enforce_rate_limit` in `main.py`) caps uncached upstream calls while keeping cached clicks instant; `502` responses log exception classes server-side without echoing internal error strings (`CWE-209`). |
| **Container & Secrets** | `backend/Dockerfile` applies `apt-get upgrade -y`, runs as unprivileged `appuser` (`UID 10001`, `/usr/sbin/nologin`), and mounts keys at runtime from **Google Secret Manager**. |
