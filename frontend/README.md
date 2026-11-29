# DeepDive — Front-End (`frontend/`)

**React 18 + Vite 6 + Tailwind CSS** interactive workspace built on the Stitch **Academic Focus** design system.

- **Live Production App:** https://deepdive-lac.vercel.app

---

## Run Locally

```bash
cd frontend
npm install
cp .env.example .env.local   # defaults VITE_API_URL to http://localhost:8080
npm run dev                  # http://localhost:5173
```

Production build check:

```bash
npm run build
```

---

## Interactive Capabilities & Architecture

- **Home & Multimodal Input (`src/components/HomeView.jsx`, `src/api.js`):**
  - Search any concrete physical topic (`⌘K` shortcut), launch curated curriculum schematics, or **upload / drag-and-drop / clipboard-paste (`⌘V`)** any textbook figure, paper schematic, lecture slide, or whiteboard sketch.
  - Client-side `<canvas>` normalizer (`compressImageFile`) composites transparent sketches onto `#ffffff` and downscales to `≤1280px` JPEG before upload.
- **CSP-Clean SVG Stage & Unified Shape-Glow (`src/svgSanitizer.js`, `src/components/ExplorerView.jsx`):**
  - Parses SVG strings inside an inert detached `DOMParser` document, converts `<style>` rules and `style="..."` declarations into allowlisted SVG presentation attributes (`fill`, `stroke`, `stroke-width`, `font-size`, etc.), strips any active tags/handlers/external URLs, and mounts via `document.importNode` (**zero `dangerouslySetInnerHTML` or `.innerHTML`**).
  - Maps every label pill and leader line in `getScreenCTM()` coordinate space to its underlying visual SVG geometry (`partShapesRef`) so clicking any label *or* shape illuminates that exact component with an indigo halo, dashed focal ring, and `0.42` background dimming (or an `evenodd` cutout veil on uploaded photos).
- **Recursive Layers, Failure Simulation, Vocal Tour & Quiz Mode (`src/components/ExplorerView.jsx`):**
  - **Session Layer Stack (`LAYERS`):** Instant `0ms` switching across recursive drill-downs (`L1 → L2 → L3...`), automatically resetting when starting a fresh root topic or photo upload.
  - **Gradium Vocal Walkthrough:** Synchronized audio player with 4 selectable voices (`Kent`, `John`, `Arthur`, `Christina`), segmented progress scrubber, and 2-step lookahead WAV blob prefetching.
  - **"What If This Part Fails?" Simulator:** Displays real clinical or engineering failure cascades and highlights affected downstream structures on the diagram in amber.
  - **Blind-Label Quiz Mode:** Masks unsolved SVG pills as `? #1..N`, suppresses `<title>` hover spoilers, provides redacted function clues, and scores first-try accuracy.
- **Offline Multi-Layer Study Decks (`src/deckStore.js`, `src/components/SaveDeckModal.jsx`):**
  - Saves selected layer bundles (`SVGs + grounded descriptions + citations`) in `IndexedDB` (with `localStorage` fallback) for instant offline study restoration.

---

## Security Posture (`vercel.json`)

- **Strict CSP (`script-src 'self'; style-src 'self'`):** Zero `'unsafe-inline'` in scripts or styles, locked `connect-src` to Cloud Run, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, plus `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy`.
- **Zero External Subresources (Clean SRI):** `Inter` (`400–700`) and `Material Symbols Outlined` WOFF2 fonts are self-hosted under `public/fonts/` and bundled via `src/fonts.css`.
