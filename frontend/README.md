# Diagram Explorer — Front-end

React + Vite + Tailwind CSS client built from the **Academic Focus** Stitch design system and wired to `POST /diagram`.

## Run locally

```bash
cd frontend
npm install
cp .env.example .env.local   # optional; defaults to http://localhost:8080
npm run dev                  # opens http://localhost:5173
```

## Features

- **Home & Starter Schematics**: Quick-launch popular topics, interactive Plant Cell micro-preview, and `⌘K` search.
- **Pipeline Loading View**: Live progress steps (`Decisions API + Tavily` → `Gemini 4 Hydrogen` → `F13 Espresso`) during 10–60s cold SVG renders.
- **Interactive SVG Canvas**: Injects sanitized server SVG, attaches one delegated click/double-click listener on `[data-part]`, highlights selected labels, provides zoom/fullscreen controls, and renders fallback chips for parts with `in_svg: false`.
- **Inspector Panel**: **About** tab, **Sources** tab with validated `https?://` external links, **Dive deeper** recursive drill-down, and cached **breadcrumbs**.

## Deploy to Vercel

Set the Vercel Root Directory to `frontend` and configure:
- `VITE_API_URL=https://<your-cloud-run-service>.run.app`
