import React, { useEffect, useRef, useState } from "react";

const POPULAR_CHIPS = [
  { emoji: "🌿", label: "Plant Cell", domain: "Biology", query: "Plant cell" },
  { emoji: "⚙️", label: "Jet Engine Turbofan", domain: "Physics", query: "Turbofan jet engine" },
  { emoji: "📜", label: "French Revolution", domain: "History", query: "French Revolution Estates-General" },
  { emoji: "🫀", label: "Human Heart", domain: "Anatomy", query: "Human heart" },
];

const SUGGESTIONS = [
  { icon: "favorite", title: "Human Heart & Chambers", domain: "Cardiovascular Anatomy", query: "Human heart" },
  { icon: "science", title: "Mitochondria & ATP Synthesis", domain: "Cellular Biology", query: "Mitochondrion" },
  { icon: "flight", title: "Dual-Spool Turbofan Jet Engine", domain: "Thermodynamics", query: "Turbofan jet engine" },
  { icon: "solar_power", title: "Silicon P-N Junction Solar Cell", domain: "Semiconductor Physics", query: "Photovoltaic solar cell" },
];

const PREVIEW_NODES = {
  chloroplast: {
    label: "Chloroplast",
    title: "Chloroplast (Plastid)",
    badge: "Chloroplast Micro-Organelle",
    desc: "Conducts photosynthesis where chlorophyll captures solar photon energy, driving phosphorylation to generate ATP and NADPH within the thylakoid lumen.",
    subparts: "Thylakoid Membrane, Grana Stacks, Stroma Matrix",
  },
  nucleus: {
    label: "Cell nucleus",
    title: "Cell Nucleus & Chromatin",
    badge: "Nucleus Genomic Core",
    desc: "Coordinates genetic replication and transcription, enclosed by a double-lipid nuclear envelope lined with selective nuclear pore complexes.",
    subparts: "Nuclear Envelope, Nucleolus, Chromatin Fibers",
  },
  vacuole: {
    label: "Central vacuole",
    title: "Central Tonoplast Vacuole",
    badge: "Osmotic Storage Vacuole",
    desc: "Maintains turgor pressure against the rigid cell wall, supports plant structure hydrostatically, and stores water, ions, and metabolites.",
    subparts: "Tonoplast Membrane, Cell Sap Reservoir, Transport Channels",
  },
  mitochondria: {
    label: "Mitochondrion",
    title: "Mitochondrial Cristae",
    badge: "Metabolic Power Node",
    desc: "Generates cellular ATP through aerobic respiration across folded inner cristae membranes packed with electron transport complexes.",
    subparts: "Outer Membrane, Cristae Folds, Mitochondrial Matrix",
  },
};

const RECENT_CARDS = [
  {
    badge: "8 Parts",
    fields: "Cell Biology • Biochemistry",
    title: "Mitochondria Inner Membrane & ATP Synthesis",
    topic: "Mitochondrion",
    desc: "Detailed schematic covering oxidative phosphorylation, proton gradients, cristae folds, and ATP synthase.",
    stat: "Grounded via Tavily",
    accent: "from-primary-fixed via-surface-container to-tertiary-fixed/40",
    icon: "biotech",
  },
  {
    badge: "7 Parts",
    fields: "Classical History • Civil Engineering",
    title: "Flavian Amphitheatre (Colosseum) Architecture",
    topic: "Roman Colosseum architecture",
    desc: "Exploded cross-section analysis of underground hypogeum lifts, travertine barrel vaults, and tiered seating.",
    stat: "Recursive drill-down",
    accent: "from-secondary-fixed via-surface-container to-surface-container-high",
    icon: "account_balance",
  },
  {
    badge: "6 Parts",
    fields: "Semiconductor Physics • Energy",
    title: "Silicon P-N Junction Photovoltaic Cell",
    topic: "Silicon solar cell",
    desc: "Photoelectric effect schematic showing anti-reflective coating, n-type/p-type layers, depletion zone, and grid contacts.",
    stat: "Vector SVG labels",
    accent: "from-tertiary-fixed/50 via-surface-container to-primary-fixed/60",
    icon: "wb_sunny",
  },
];

export default function HomeView({ onExplore, error, onClearError }) {
  const [query, setQuery] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activePreview, setActivePreview] = useState("chloroplast");
  const searchBoxRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onClickOutside = (e) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  const submitSearch = (e) => {
    e.preventDefault();
    const clean = query.trim();
    if (!clean) return;
    setShowSuggestions(false);
    onExplore(clean, []);
  };

  const preview = PREVIEW_NODES[activePreview];

  return (
    <div className="flex flex-col w-full">
      {/* Ambient Hero */}
      <div className="relative w-full overflow-hidden flex flex-col items-center">
        <div className="absolute -top-32 left-1/2 -translate-x-1/2 w-[720px] h-[360px] bg-gradient-to-b from-primary-fixed/40 via-surface-container/20 to-transparent blur-3xl pointer-events-none rounded-full" />

        <div className="relative z-10 w-full max-w-4xl mx-auto px-margin-sm sm:px-margin pt-space-2xl pb-space-xl flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-space-xs bg-surface-container px-space-md py-space-xs rounded-full mb-space-lg shadow-sm">
            <span className="w-2 h-2 rounded-full bg-primary-container animate-pulse" />
            <span className="font-label-sm text-label-sm text-on-surface-variant tracking-wider uppercase">
              Gemini 4 + F13 Espresso Schematic Engine
            </span>
          </div>

          <h1 className="font-display text-headline-lg sm:text-display text-on-surface tracking-tight max-w-2xl">
            Click any part. <span className="text-primary-container">Go deeper.</span>
          </h1>
          <p className="mt-space-md max-w-xl font-body-lg text-body-lg text-on-surface-variant">
            Unravel complex bio-systems, physical machinery, and scientific concepts through multi-layered, interactive diagrams grounded in real sources.
          </p>

          {/* Search Form */}
          <form
            ref={searchBoxRef}
            onSubmit={submitSearch}
            className="w-full max-w-2xl mt-space-xl relative"
          >
            <div className="relative flex items-center w-full bg-surface-container-lowest rounded-2xl shadow-md border border-outline-variant/40 transition-all duration-200 focus-within:shadow-xl focus-within:ring-2 focus-within:ring-primary-container/30">
              <div className="pl-space-lg text-on-surface-variant flex items-center justify-center">
                <span className="material-symbols-outlined text-[24px] text-primary-container">
                  search
                </span>
              </div>
              <input
                ref={inputRef}
                type="text"
                maxLength={120}
                value={query}
                onFocus={() => setShowSuggestions(true)}
                onChange={(e) => {
                  if (error) onClearError();
                  setQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                placeholder="Type any topic… e.g. human heart, plant cell, turbofan jet engine"
                className="w-full bg-transparent py-4 pl-space-md pr-28 text-on-surface font-body-md text-body-md placeholder:text-outline focus:outline-none"
              />
              <div className="absolute right-3 flex items-center gap-1.5">
                <kbd className="hidden sm:inline-flex items-center px-2 py-1 bg-surface-container text-on-surface-variant font-code-inline text-code-inline rounded-md shadow-sm">
                  ⌘K
                </kbd>
                <button
                  type="submit"
                  aria-label="Explore Topic"
                  className="w-9 h-9 rounded-xl bg-primary-container text-on-primary flex items-center justify-center shadow hover:bg-primary transition-colors"
                >
                  <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
                </button>
              </div>
            </div>

            {showSuggestions && (
              <div className="absolute top-full left-0 right-0 mt-2 bg-surface-container-lowest rounded-2xl shadow-xl border border-outline-variant/30 z-30 p-space-sm text-left">
                <div className="px-space-md py-space-xs font-label-sm text-label-sm text-outline uppercase tracking-wider">
                  Suggested Exploration Systems
                </div>
                {SUGGESTIONS.map((item) => (
                  <button
                    key={item.query}
                    type="button"
                    onClick={() => {
                      setShowSuggestions(false);
                      setQuery(item.query);
                      onExplore(item.query, []);
                    }}
                    className="w-full flex items-center justify-between p-space-sm rounded-xl hover:bg-surface-container-low cursor-pointer transition-colors text-left"
                  >
                    <div className="flex items-center gap-space-sm">
                      <span className="material-symbols-outlined text-primary-container text-[20px]">
                        {item.icon}
                      </span>
                      <span className="font-body-md text-body-md text-on-surface">{item.title}</span>
                    </div>
                    <span className="font-label-sm text-label-sm text-outline">{item.domain}</span>
                  </button>
                ))}
              </div>
            )}
          </form>

          {/* Gate / API error banner */}
          {error && (
            <div
              role="alert"
              className="mt-space-md w-full max-w-2xl rounded-xl bg-error-container text-on-error-container px-space-md py-space-sm flex items-start justify-between gap-space-sm text-left shadow-sm"
            >
              <div className="flex items-start gap-space-sm">
                <span className="material-symbols-outlined text-[20px] mt-0.5">error</span>
                <span className="font-body-md text-body-md">{error}</span>
              </div>
              <button
                type="button"
                onClick={onClearError}
                className="font-label-sm text-label-sm underline flex-shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Popular Topic Pills */}
          <div className="flex flex-wrap items-center justify-center gap-space-sm mt-space-lg w-full max-w-3xl">
            <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider mr-1">
              Popular
            </span>
            {POPULAR_CHIPS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => onExplore(chip.query, [])}
                className="group flex items-center gap-1.5 px-space-md py-2 bg-surface-container-lowest hover:bg-surface-container rounded-full shadow-sm border border-outline-variant/30 transition-all duration-150 active:scale-95"
              >
                <span className="text-[14px]">{chip.emoji}</span>
                <span className="font-label-md text-label-md text-on-surface group-hover:text-primary-container transition-colors">
                  {chip.label}
                </span>
                <span className="font-label-sm text-label-sm text-outline group-hover:text-on-surface-variant transition-colors">
                  ({chip.domain})
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Interactive Micro-Preview Showcase */}
      <section className="max-w-6xl w-full mx-auto px-margin-sm sm:px-margin py-space-xl">
        <div className="bg-surface-container-lowest rounded-2xl shadow-xl border border-outline-variant/30 overflow-hidden p-space-lg lg:p-space-xl">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-xl items-center">
            <div className="lg:col-span-7 bg-surface-container-low rounded-2xl p-space-lg relative overflow-hidden flex flex-col items-center justify-center min-h-[360px]">
              <div className="absolute top-4 left-4 bg-surface-container-lowest/90 backdrop-blur-md px-3 py-1.5 rounded-full shadow-sm flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                <span className="font-label-sm text-label-sm text-on-surface font-semibold">
                  {preview.badge}
                </span>
              </div>
              <div className="absolute top-4 right-4 bg-surface-container-lowest/80 px-2.5 py-1 rounded-lg shadow-sm font-code-inline text-code-inline text-outline">
                Interactive Preview
              </div>

              <svg
                className="w-full max-w-[340px] h-auto drop-shadow-md select-none"
                fill="none"
                viewBox="0 0 320 280"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M40 70C40 45 65 30 160 30C255 30 280 45 280 70V210C280 235 255 250 160 250C65 250 40 235 40 210V70Z"
                  fill="#eff4ff"
                  stroke="#4338ca"
                  strokeDasharray="4 4"
                  strokeWidth="2.5"
                />
                <path
                  d="M52 75C52 55 75 42 160 42C245 42 268 55 268 75V205C268 225 245 238 160 238C75 238 52 225 52 205V75Z"
                  fill="#ffffff"
                  fillOpacity="0.9"
                />
                <g
                  className="cursor-pointer"
                  onClick={() => setActivePreview("vacuole")}
                >
                  <path
                    d="M120 120C120 90 145 70 200 70C245 70 255 105 255 140C255 190 235 220 180 220C130 220 120 170 120 120Z"
                    fill={activePreview === "vacuole" ? "#dce9ff" : "#e5eeff"}
                    stroke={activePreview === "vacuole" ? "#2a14b4" : "#6063ee"}
                    strokeWidth={activePreview === "vacuole" ? "2.5" : "1.5"}
                  />
                  <text
                    className="font-label-sm text-[11px] fill-on-surface font-semibold"
                    textAnchor="middle"
                    x="185"
                    y="148"
                  >
                    Central Vacuole
                  </text>
                </g>
                <g
                  className="cursor-pointer"
                  onClick={() => setActivePreview("nucleus")}
                >
                  <circle
                    cx="95"
                    cy="115"
                    fill="#d3e4fe"
                    r="32"
                    stroke={activePreview === "nucleus" ? "#2a14b4" : "#4338ca"}
                    strokeWidth={activePreview === "nucleus" ? "3" : "2"}
                  />
                  <circle cx="95" cy="115" fill="#4338ca" fillOpacity="0.85" r="14" />
                  <text
                    className="font-label-sm text-[10px] fill-primary-container font-semibold"
                    textAnchor="middle"
                    x="95"
                    y="162"
                  >
                    Nucleus
                  </text>
                </g>
                <g
                  className="cursor-pointer"
                  onClick={() => setActivePreview("chloroplast")}
                >
                  <ellipse
                    cx="90"
                    cy="200"
                    fill="#6bd8cb"
                    fillOpacity="0.35"
                    rx="26"
                    ry="16"
                    stroke="#005c54"
                    strokeWidth={activePreview === "chloroplast" ? "3" : "2"}
                    transform="rotate(-15 90 200)"
                  />
                  <rect fill="#005c54" height="8" rx="1.5" width="6" x="76" y="196" />
                  <rect fill="#005c54" height="11" rx="1.5" width="6" x="86" y="194" />
                  <rect fill="#005c54" height="7" rx="1.5" width="6" x="96" y="197" />
                  <text
                    className="font-label-sm text-[10px] fill-tertiary font-semibold"
                    textAnchor="middle"
                    x="92"
                    y="230"
                  >
                    Chloroplast
                  </text>
                </g>
                <g
                  className="cursor-pointer"
                  onClick={() => setActivePreview("mitochondria")}
                >
                  <ellipse
                    cx="225"
                    cy="62"
                    fill="#ffdad6"
                    rx="20"
                    ry="11"
                    stroke="#ba1a1a"
                    strokeWidth={activePreview === "mitochondria" ? "2.5" : "1.5"}
                  />
                  <path
                    d="M214 62Q220 57 224 65T235 61"
                    fill="none"
                    stroke="#ba1a1a"
                    strokeLinecap="round"
                    strokeWidth="1.2"
                  />
                  <text
                    className="font-label-sm text-[10px] fill-error font-semibold"
                    textAnchor="middle"
                    x="225"
                    y="46"
                  >
                    Mitochondria
                  </text>
                </g>
              </svg>

              <div className="mt-space-sm flex flex-wrap justify-center gap-1.5">
                {Object.entries(PREVIEW_NODES).map(([key, item]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActivePreview(key)}
                    className={`px-3 py-1 rounded-full font-label-sm text-label-sm transition-colors ${
                      activePreview === key
                        ? "bg-primary-container text-on-primary shadow-sm"
                        : "bg-surface-container-lowest text-on-surface-variant hover:text-primary"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-col justify-center">
              <div className="flex items-center gap-space-xs text-primary-container font-label-md text-label-md mb-space-xs">
                <span className="material-symbols-outlined text-[18px]">account_tree</span>
                <span>Interactive Node Breakdown</span>
              </div>
              <h2 className="font-headline-md text-headline-md text-on-surface">{preview.title}</h2>
              <p className="mt-space-sm font-body-md text-body-md text-on-surface-variant">
                {preview.desc}
              </p>

              <div className="mt-space-lg space-y-space-sm">
                <div className="flex items-start gap-space-sm p-space-sm rounded-xl bg-surface-container-low">
                  <span className="material-symbols-outlined text-primary-container text-[20px] mt-0.5">
                    verified
                  </span>
                  <div className="min-w-0">
                    <div className="font-label-md text-label-md text-on-surface">
                      Live Grounded Citations
                    </div>
                    <div className="font-body-sm text-body-sm text-on-surface-variant">
                      Every generated part links to real web references via Tavily
                    </div>
                  </div>
                </div>
                <div className="flex items-start gap-space-sm p-space-sm rounded-xl bg-surface-container-low">
                  <span className="material-symbols-outlined text-tertiary-container text-[20px] mt-0.5">
                    schema
                  </span>
                  <div className="min-w-0">
                    <div className="font-label-md text-label-md text-on-surface">
                      Recursive Sub-components
                    </div>
                    <div className="font-body-sm text-body-sm text-on-surface-variant">
                      {preview.subparts}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-space-lg flex flex-wrap items-center gap-space-sm">
                <button
                  type="button"
                  onClick={() => onExplore(preview.label, ["Plant cell"])}
                  className="px-space-lg py-space-sm bg-primary-container text-on-primary font-label-md text-label-md rounded-xl shadow hover:bg-primary transition-all flex items-center gap-2"
                >
                  <span>Dive into {preview.label}</span>
                  <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                </button>
                <button
                  type="button"
                  onClick={() => onExplore("Plant cell", [])}
                  className="px-space-md py-space-sm bg-surface-container text-on-surface font-label-md text-label-md rounded-xl hover:bg-surface-container-high transition-colors"
                >
                  Generate Full Plant Cell
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Feature Highlights */}
      <section className="max-w-6xl w-full mx-auto px-margin-sm sm:px-margin py-space-xl">
        <div className="text-center max-w-xl mx-auto mb-space-xl">
          <span className="font-label-sm text-label-sm text-primary uppercase tracking-widest font-semibold">
            Engineered For Sustained Focus
          </span>
          <h2 className="font-headline-md text-headline-md text-on-surface mt-space-xs">
            Study architecture without cognitive friction
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-space-lg">
          <div className="bg-surface-container-lowest p-space-lg rounded-2xl shadow-sm border border-outline-variant/25 flex flex-col">
            <div className="w-12 h-12 rounded-xl bg-surface-container-high flex items-center justify-center text-primary-container mb-space-md">
              <span className="material-symbols-outlined text-[26px]">touch_app</span>
            </div>
            <h3 className="font-title-md text-title-md text-on-surface">
              Interactive anatomy &amp; systems
            </h3>
            <p className="font-body-md text-body-md text-on-surface-variant mt-space-xs flex-1">
              Every labelled structure in the sanitized Espresso SVG is tagged for instant click inspection and fallback chip access.
            </p>
          </div>

          <div className="bg-surface-container-lowest p-space-lg rounded-2xl shadow-sm border border-outline-variant/25 flex flex-col">
            <div className="w-12 h-12 rounded-xl bg-surface-container-high flex items-center justify-center text-primary-container mb-space-md">
              <span className="material-symbols-outlined text-[26px]">verified</span>
            </div>
            <h3 className="font-title-md text-title-md text-on-surface">
              Grounded web citations
            </h3>
            <p className="font-body-md text-body-md text-on-surface-variant mt-space-xs flex-1">
              Tavily fetches real reference pages before Gemini 4 Hydrogen plans descriptions, attaching clickable source links per part.
            </p>
          </div>

          <div className="bg-surface-container-lowest p-space-lg rounded-2xl shadow-sm border border-outline-variant/25 flex flex-col">
            <div className="w-12 h-12 rounded-xl bg-surface-container-high flex items-center justify-center text-primary-container mb-space-md">
              <span className="material-symbols-outlined text-[26px]">unfold_more_double</span>
            </div>
            <h3 className="font-title-md text-title-md text-on-surface">
              Recursive drill-downs
            </h3>
            <p className="font-body-md text-body-md text-on-surface-variant mt-space-xs flex-1">
              Press &ldquo;Dive deeper&rdquo; on any component to generate a diagram of just that part, with cached breadcrumbs to jump back instantly.
            </p>
          </div>
        </div>
      </section>

      {/* Starter Gallery */}
      <section className="max-w-6xl w-full mx-auto px-margin-sm sm:px-margin pt-space-lg pb-space-2xl">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between mb-space-lg gap-space-sm">
          <div>
            <span className="font-label-sm text-label-sm text-outline uppercase tracking-wider">
              Starter Schematics
            </span>
            <h2 className="font-headline-md text-headline-md text-on-surface">
              Launch a multi-layer diagram in one click
            </h2>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-space-lg">
          {RECENT_CARDS.map((card) => (
            <button
              key={card.topic}
              type="button"
              onClick={() => onExplore(card.topic, [])}
              className="group text-left bg-surface-container-lowest rounded-2xl overflow-hidden shadow-sm hover:shadow-xl border border-outline-variant/25 transition-all duration-300 flex flex-col"
            >
              <div
                className={`relative h-40 w-full overflow-hidden bg-gradient-to-br ${card.accent} flex items-center justify-center`}
              >
                <span className="material-symbols-outlined text-[64px] text-primary/35 group-hover:scale-110 transition-transform duration-300">
                  {card.icon}
                </span>
                <div className="absolute top-3 right-3 bg-surface-container-lowest/90 backdrop-blur-md px-2.5 py-1 rounded-full shadow-sm font-label-sm text-label-sm text-on-surface">
                  {card.badge}
                </div>
              </div>
              <div className="p-space-lg flex-1 flex flex-col justify-between w-full">
                <div>
                  <div className="flex items-center gap-space-xs text-outline font-label-sm text-label-sm mb-1">
                    {card.fields}
                  </div>
                  <h3 className="font-title-md text-title-md text-on-surface group-hover:text-primary-container transition-colors">
                    {card.title}
                  </h3>
                  <p className="font-body-sm text-body-sm text-on-surface-variant mt-2">
                    {card.desc}
                  </p>
                </div>
                <div className="mt-space-md pt-space-md border-t border-surface-container flex items-center justify-between">
                  <span className="font-code-inline text-code-inline text-outline">
                    {card.stat}
                  </span>
                  <span className="w-8 h-8 rounded-full bg-surface-container-low flex items-center justify-center text-on-surface group-hover:bg-primary-container group-hover:text-on-primary transition-colors">
                    <span className="material-symbols-outlined text-[18px]">north_east</span>
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
