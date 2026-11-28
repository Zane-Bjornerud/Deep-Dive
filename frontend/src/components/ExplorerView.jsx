import React, { useEffect, useRef, useState } from "react";
import { getHostname, isSafeHttpUrl } from "../api";

export default function ExplorerView({
  diagram,
  selectedPartIndex,
  onSelectPart,
  onExplore,
  onGoHome,
  isSaved,
  onToggleSave,
  error,
  onClearError,
}) {
  const [activeTab, setActiveTab] = useState("about");
  const [zoom, setZoom] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [copied, setCopied] = useState(false);

  const svgHostRef = useRef(null);
  const canvasFrameRef = useRef(null);
  const searchInputRef = useRef(null);

  const selectedPart =
    selectedPartIndex !== null && diagram.parts[selectedPartIndex]
      ? diagram.parts[selectedPartIndex]
      : null;

  // Reset zoom when a new diagram arrives, and switch back to About tab when changing parts
  useEffect(() => {
    setZoom(1);
  }, [diagram.path.join(" > ")]);

  useEffect(() => {
    setActiveTab("about");
  }, [selectedPartIndex, diagram.path.join(" > ")]);

  // Highlight the active [data-part] element inside the injected SVG
  useEffect(() => {
    const root = svgHostRef.current;
    if (!root) return;
    root.querySelectorAll("[data-part]").forEach((node) => {
      const idx = Number(node.getAttribute("data-part"));
      if (selectedPartIndex !== null && idx === selectedPartIndex) {
        node.setAttribute("data-part-active", "true");
      } else {
        node.removeAttribute("data-part-active");
      }
    });
  }, [diagram.svg, selectedPartIndex]);

  // Global Cmd/Ctrl+K focuses the sub-bar topic search
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Single delegated click & double-click handler on [data-part] per README tip
  const handleSvgClick = (e) => {
    const el = e.target.closest("[data-part]");
    if (!el) return;
    const idx = Number(el.dataset.part);
    if (!Number.isNaN(idx) && diagram.parts[idx]) {
      onSelectPart(idx);
    }
  };

  const handleSvgDoubleClick = (e) => {
    const el = e.target.closest("[data-part]");
    if (!el) return;
    const idx = Number(el.dataset.part);
    const part = diagram.parts[idx];
    if (part?.dive_deeper) {
      onExplore(part.dive_deeper.topic, part.dive_deeper.parent_path);
    }
  };

  const handleSubSearch = (e) => {
    e.preventDefault();
    const clean = searchQuery.trim();
    if (!clean) return;
    setSearchQuery("");
    onExplore(clean, []);
  };

  const handleFullscreen = () => {
    const el = canvasFrameRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
    } else {
      el.requestFullscreen?.();
    }
  };

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(
        `${diagram.title} (${diagram.path.join(" > ")}): ${diagram.summary}`
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const partValidSources = (selectedPart?.sources || []).filter((s) => isSafeHttpUrl(s.url));
  const topicValidSources = (diagram.sources || []).filter((s) => isSafeHttpUrl(s.url));
  const displayedSources = selectedPart
    ? partValidSources.length > 0
      ? partValidSources
      : topicValidSources
    : topicValidSources;
  const usingFallbackTopicSources =
    Boolean(selectedPart) && partValidSources.length === 0 && topicValidSources.length > 0;

  const extraParts = diagram.parts.filter((p) => !p.in_svg);

  return (
    <div className="flex flex-col w-full">
      {/* Top Sub-bar: Breadcrumbs + New Topic Search */}
      <section className="w-full bg-surface-container-lowest shadow-sm border-b border-outline-variant/25 px-margin-sm sm:px-margin py-space-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-space-md">
        <nav
          aria-label="Diagram Breadcrumbs"
          className="flex items-center gap-space-xs text-on-surface-variant flex-wrap"
        >
          <button
            type="button"
            onClick={onGoHome}
            title="Back to Home"
            className="flex items-center gap-1 px-space-sm py-space-xs rounded-lg hover:bg-surface-container-low hover:text-primary transition-colors font-label-md text-label-md"
          >
            <span className="material-symbols-outlined text-[16px]">home</span>
            <span className="sr-only sm:not-sr-only">Start</span>
          </button>

          {diagram.path.map((crumb, idx) => {
            const isLast = idx === diagram.path.length - 1;
            return (
              <React.Fragment key={`${crumb}-${idx}`}>
                <span className="material-symbols-outlined text-[14px] text-outline">
                  chevron_right
                </span>
                {isLast ? (
                  <span className="px-space-sm py-space-xs rounded-lg bg-surface-container font-label-md text-label-md text-primary font-semibold flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary-container" />
                    <span>{crumb}</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onExplore(crumb, diagram.path.slice(0, idx))}
                    className="px-space-sm py-space-xs rounded-lg hover:bg-surface-container-low hover:text-primary transition-colors font-label-md text-label-md"
                  >
                    {crumb}
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </nav>

        <form onSubmit={handleSubSearch} className="flex items-center gap-space-sm w-full md:w-auto">
          <div className="relative w-full md:w-72">
            <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-outline text-[18px]">
              search
            </span>
            <input
              ref={searchInputRef}
              type="text"
              maxLength={120}
              value={searchQuery}
              onChange={(e) => {
                if (error) onClearError();
                setSearchQuery(e.target.value);
              }}
              placeholder="New topic… (⌘K)"
              className="w-full h-10 pl-9 pr-14 rounded-lg bg-surface-container-low text-on-surface placeholder:text-outline text-body-md font-body-md outline-none focus:bg-surface-container-lowest focus:ring-2 focus:ring-primary-container/30 shadow-sm transition-all"
            />
            <button
              type="submit"
              aria-label="Draw new topic"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2 py-1 rounded-md bg-primary-container text-on-primary font-label-sm text-label-sm hover:bg-primary transition-colors"
            >
              Go
            </button>
          </div>
        </form>
      </section>

      {/* Error banner (keeps current diagram visible if a search/dive fails) */}
      {error && (
        <div className="w-full max-w-7xl mx-auto px-margin-sm sm:px-margin pt-space-md">
          <div
            role="alert"
            className="rounded-xl bg-error-container text-on-error-container px-space-md py-space-sm flex items-center justify-between gap-space-sm shadow-sm"
          >
            <div className="flex items-center gap-space-sm">
              <span className="material-symbols-outlined text-[20px]">error</span>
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
        </div>
      )}

      {/* Split Workspace: 8-col Canvas + 4-col Inspector */}
      <div className="w-full max-w-7xl mx-auto px-margin-sm sm:px-margin py-space-lg">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter items-start">
          {/* Left 8 Columns: Interactive SVG Canvas + Part Chips */}
          <section
            aria-label="Interactive Diagram Canvas"
            className="lg:col-span-8 flex flex-col gap-space-md"
          >
            <div
              ref={canvasFrameRef}
              className="relative w-full min-h-[540px] bg-surface-container-lowest rounded-2xl shadow-md border border-outline-variant/25 overflow-hidden flex flex-col justify-between p-space-md"
            >
              {/* Blueprint Dot Grid */}
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none opacity-40"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <pattern id="dot-grid" width="24" height="24" patternUnits="userSpaceOnUse">
                    <circle cx="2" cy="2" r="1.2" fill="#c7c4d7" />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#dot-grid)" />
              </svg>

              {/* Top Canvas Status Pill */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-space-sm">
                <div className="inline-flex items-center gap-space-xs bg-surface-container/90 backdrop-blur-md px-space-md py-space-xs rounded-full shadow-sm text-on-surface font-label-sm text-label-sm">
                  <span className="text-base leading-none">💡</span>
                  <span>Click any label to inspect details, or double-click to dive deeper</span>
                </div>
                <div className="inline-flex items-center gap-1.5 px-space-md py-1 rounded-full bg-surface-container-low text-primary font-label-sm text-label-sm shadow-sm">
                  <span className="material-symbols-outlined text-[14px]">layers</span>
                  <span>Depth {diagram.path.length}</span>
                </div>
              </div>

              {/* Injected Sanitized SVG Stage */}
              <div className="relative z-10 flex-1 w-full flex items-center justify-center overflow-auto py-space-md">
                <div
                  ref={svgHostRef}
                  onClick={handleSvgClick}
                  onDoubleClick={handleSvgDoubleClick}
                  style={{
                    transform: `scale(${zoom})`,
                    transformOrigin: "center center",
                  }}
                  className="diagram-svg-stage w-full transition-transform duration-150"
                  dangerouslySetInnerHTML={{ __html: diagram.svg }}
                />
              </div>

              {/* Bottom Zoom & Canvas Controls */}
              <div className="relative z-10 flex items-center justify-between pt-space-xs">
                <div className="flex items-center gap-space-xs text-on-surface-variant font-label-sm text-label-sm bg-surface-container-low/85 backdrop-blur-md px-space-md py-space-xs rounded-full">
                  <span>Scale: {Math.round(zoom * 100)}%</span>
                  <span className="text-outline">·</span>
                  <span>{diagram.parts.length} parts planned</span>
                </div>

                <div className="flex items-center bg-surface-container-lowest/90 backdrop-blur-md rounded-full shadow-md border border-outline-variant/30 p-1 gap-1">
                  <button
                    type="button"
                    aria-label="Zoom in"
                    onClick={() => setZoom((z) => Math.min(2.25, +(z + 0.2).toFixed(2)))}
                    className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-container-low text-on-surface transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">add</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom out"
                    onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(2)))}
                    className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-container-low text-on-surface transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">remove</span>
                  </button>
                  <div className="w-px h-4 bg-outline-variant" />
                  <button
                    type="button"
                    aria-label="Fit to frame"
                    title="Reset zoom"
                    onClick={() => setZoom(1)}
                    className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-container-low text-on-surface transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">fit_screen</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Full screen"
                    title="Toggle fullscreen"
                    onClick={handleFullscreen}
                    className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-surface-container-low text-on-surface transition-colors"
                  >
                    <span className="material-symbols-outlined text-[18px]">fullscreen</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Interactive Part Chips (ensures in_svg: false parts are always clickable beside the SVG) */}
            <div className="w-full bg-surface-container-lowest rounded-xl p-space-md shadow-sm border border-outline-variant/25 flex flex-col gap-space-sm">
              <div className="flex items-center justify-between gap-space-sm flex-wrap">
                <span className="font-label-sm text-label-sm uppercase tracking-wider text-outline font-semibold">
                  Explorable Parts ({diagram.parts.length})
                </span>
                {extraParts.length > 0 && (
                  <span className="font-body-sm text-body-sm text-outline">
                    * {extraParts.length} additional part{extraParts.length > 1 ? "s" : ""} not labelled inside the SVG
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-space-xs">
                {diagram.parts.map((part) => {
                  const active = selectedPartIndex === part.index;
                  return (
                    <button
                      key={part.index}
                      type="button"
                      onClick={() => onSelectPart(part.index)}
                      className={`px-space-md py-1.5 rounded-full font-label-md text-label-md flex items-center gap-1.5 transition-all ${
                        active
                          ? "bg-primary-container text-on-primary shadow-sm ring-2 ring-primary-fixed"
                          : part.in_svg
                            ? "bg-surface-container-low hover:bg-surface-container-high text-on-surface"
                            : "bg-surface-container/60 hover:bg-surface-container-high text-on-surface-variant border border-dashed border-outline-variant"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          active
                            ? "bg-tertiary-fixed"
                            : part.in_svg
                              ? "bg-primary-container"
                              : "bg-outline"
                        }`}
                      />
                      <span>
                        {part.label}
                        {!part.in_svg ? " *" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Summary & Deck Actions Strip */}
            <div className="w-full bg-surface-container-low rounded-xl p-space-md flex flex-wrap items-center justify-between gap-space-md text-on-surface-variant font-body-sm text-body-sm shadow-sm">
              <div className="flex items-start sm:items-center gap-space-sm min-w-0 flex-1">
                <span className="material-symbols-outlined text-primary text-[20px] flex-shrink-0">
                  menu_book
                </span>
                <div className="min-w-0">
                  <span className="font-semibold text-on-surface">{diagram.title}: </span>
                  <span>{diagram.summary}</span>
                </div>
              </div>
              <div className="flex items-center gap-space-md flex-shrink-0">
                <button
                  type="button"
                  onClick={onToggleSave}
                  className="hover:text-primary transition-colors flex items-center gap-1 font-label-md text-label-md text-on-surface"
                >
                  <span className="material-symbols-outlined text-[16px]">
                    {isSaved ? "bookmark" : "bookmark_border"}
                  </span>
                  <span>{isSaved ? "Saved" : "Save to Deck"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopySummary}
                  className="hover:text-primary transition-colors flex items-center gap-1 font-label-md text-label-md text-on-surface"
                >
                  <span className="material-symbols-outlined text-[16px]">share</span>
                  <span>{copied ? "Copied!" : "Share"}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Right 4 Columns: Inspector Panel (About / Sources + Dive deeper) */}
          <aside
            aria-label="Component Details Inspector"
            className="lg:col-span-4 flex flex-col gap-space-md"
          >
            <div className="w-full bg-surface-container-lowest rounded-2xl shadow-md border border-outline-variant/25 p-space-lg flex flex-col gap-space-lg">
              {selectedPart ? (
                <>
                  {/* Selected Part Header */}
                  <div className="flex flex-col gap-space-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold truncate">
                        {diagram.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSelectPart(null)}
                        className="text-outline hover:text-on-surface font-label-sm text-label-sm flex items-center gap-1 flex-shrink-0"
                      >
                        <span className="material-symbols-outlined text-[14px]">close</span>
                        <span>Overview</span>
                      </button>
                    </div>
                    <h1 className="font-headline-md text-headline-md text-on-surface font-bold tracking-tight">
                      {selectedPart.label}
                    </h1>
                    <div className="flex flex-wrap items-center gap-space-xs pt-1">
                      <span className="px-2.5 py-0.5 rounded-full bg-primary-fixed text-on-primary-fixed-variant font-label-sm text-label-sm font-semibold">
                        {selectedPart.in_svg ? "Tagged in SVG" : "Additional Component"}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm">
                        Part {selectedPart.index + 1} of {diagram.parts.length}
                      </span>
                    </div>
                  </div>

                  {/* About / Sources Tabs */}
                  <div className="flex items-center gap-space-xs bg-surface-container-low p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setActiveTab("about")}
                      className={`flex-1 py-1.5 rounded-lg font-label-md text-label-md text-center transition-all ${
                        activeTab === "about"
                          ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
                          : "text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      About
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("sources")}
                      className={`flex-1 py-1.5 rounded-lg font-label-md text-label-md text-center transition-all ${
                        activeTab === "sources"
                          ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
                          : "text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      Sources{" "}
                      <span className="ml-1 text-[11px] px-1.5 py-0.5 rounded-full bg-surface-container-high">
                        {displayedSources.length}
                      </span>
                    </button>
                  </div>

                  {/* Tab Body */}
                  {activeTab === "about" ? (
                    <div className="flex flex-col gap-space-md">
                      <p className="font-body-md text-body-md text-on-surface leading-relaxed">
                        {selectedPart.description}
                      </p>

                      <div className="flex flex-col gap-space-xs bg-surface-container-low rounded-xl p-space-md">
                        <span className="font-label-sm text-label-sm uppercase text-outline font-semibold">
                          Exploration Path
                        </span>
                        <div className="font-body-sm text-body-sm text-on-surface-variant">
                          {[...diagram.path, selectedPart.label].join(" › ")}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-space-sm">
                      <span className="font-label-sm text-label-sm uppercase text-outline font-semibold">
                        {usingFallbackTopicSources
                          ? "Grounded Topic Sources"
                          : "Verified Web Citations"}
                      </span>
                      {displayedSources.length === 0 ? (
                        <p className="font-body-sm text-body-sm text-on-surface-variant py-space-sm">
                          No external web links were returned for this part.
                        </p>
                      ) : (
                        displayedSources.map((src, i) => (
                          <a
                            key={`${src.url}-${i}`}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group p-space-md rounded-xl bg-surface-container-low hover:bg-surface-container transition-all shadow-sm flex flex-col gap-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-on-surface">
                              <span className="font-title-md text-title-md group-hover:text-primary transition-colors line-clamp-2">
                                {src.title || getHostname(src.url)}
                              </span>
                              <span className="material-symbols-outlined text-[18px] text-outline group-hover:text-primary transition-colors flex-shrink-0">
                                open_in_new
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 font-code-inline text-code-inline text-on-surface-variant truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-tertiary flex-shrink-0" />
                              <span className="truncate">{getHostname(src.url)}</span>
                            </div>
                          </a>
                        ))
                      )}
                    </div>
                  )}

                  {/* Recursive Dive Deeper CTA */}
                  <div className="pt-space-xs flex flex-col gap-space-xs">
                    <button
                      type="button"
                      onClick={() =>
                        onExplore(
                          selectedPart.dive_deeper.topic,
                          selectedPart.dive_deeper.parent_path
                        )
                      }
                      className="w-full h-12 rounded-xl bg-primary-container text-on-primary font-title-md text-title-md font-semibold flex items-center justify-center gap-2 shadow-md hover:bg-primary transition-all active:scale-[0.99]"
                    >
                      <span>Dive deeper</span>
                      <span className="material-symbols-outlined text-[20px]">arrow_forward</span>
                    </button>
                    <div className="flex items-center justify-center gap-space-xs text-on-surface-variant font-label-sm text-label-sm text-center">
                      <span className="material-symbols-outlined text-[14px]">account_tree</span>
                      <span>Generates a dedicated diagram of {selectedPart.label}</span>
                    </div>
                  </div>
                </>
              ) : (
                /* Overview / Empty Selection State */
                <>
                  <div className="flex flex-col gap-space-xs">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
                      Diagram Overview
                    </span>
                    <h1 className="font-headline-md text-headline-md text-on-surface font-bold tracking-tight">
                      {diagram.title}
                    </h1>
                    <p className="font-body-md text-body-md text-on-surface-variant leading-relaxed pt-1">
                      {diagram.summary}
                    </p>
                  </div>

                  {/* Overview Tabs: Prompt vs Topic Sources */}
                  <div className="flex items-center gap-space-xs bg-surface-container-low p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setActiveTab("about")}
                      className={`flex-1 py-1.5 rounded-lg font-label-md text-label-md text-center transition-all ${
                        activeTab === "about"
                          ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
                          : "text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      Parts ({diagram.parts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("sources")}
                      className={`flex-1 py-1.5 rounded-lg font-label-md text-label-md text-center transition-all ${
                        activeTab === "sources"
                          ? "bg-surface-container-lowest text-primary shadow-sm font-semibold"
                          : "text-on-surface-variant hover:text-on-surface"
                      }`}
                    >
                      Sources{" "}
                      <span className="ml-1 text-[11px] px-1.5 py-0.5 rounded-full bg-surface-container-high">
                        {topicValidSources.length}
                      </span>
                    </button>
                  </div>

                  {activeTab === "about" ? (
                    <div className="flex flex-col gap-space-sm">
                      <div className="flex items-center gap-space-sm p-space-md rounded-xl bg-surface-container-low/70">
                        <div className="w-10 h-10 rounded-full bg-surface-container-high flex items-center justify-center text-primary flex-shrink-0">
                          <span className="material-symbols-outlined text-[20px]">ads_click</span>
                        </div>
                        <p className="font-body-sm text-body-sm text-on-surface-variant">
                          Click any label on the SVG canvas—or pick a component below—to read its breakdown and dive deeper.
                        </p>
                      </div>

                      <div className="flex flex-col gap-1.5 max-h-72 overflow-y-auto pr-1">
                        {diagram.parts.map((part) => (
                          <button
                            key={part.index}
                            type="button"
                            onClick={() => onSelectPart(part.index)}
                            className="w-full p-space-sm rounded-xl bg-surface-container-low hover:bg-surface-container text-left flex items-center justify-between gap-space-sm transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-label-md text-label-md text-on-surface font-semibold truncate">
                                {part.label}
                              </div>
                              <div className="font-body-sm text-body-sm text-on-surface-variant line-clamp-1">
                                {part.description}
                              </div>
                            </div>
                            <span className="material-symbols-outlined text-[18px] text-outline flex-shrink-0">
                              chevron_right
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-space-sm">
                      <span className="font-label-sm text-label-sm uppercase text-outline font-semibold">
                        Topic Web Citations
                      </span>
                      {topicValidSources.length === 0 ? (
                        <p className="font-body-sm text-body-sm text-on-surface-variant">
                          No external sources returned for this topic.
                        </p>
                      ) : (
                        topicValidSources.map((src, i) => (
                          <a
                            key={`${src.url}-${i}`}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="group p-space-md rounded-xl bg-surface-container-low hover:bg-surface-container transition-all shadow-sm flex flex-col gap-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-on-surface">
                              <span className="font-title-md text-title-md group-hover:text-primary transition-colors line-clamp-2">
                                {src.title || getHostname(src.url)}
                              </span>
                              <span className="material-symbols-outlined text-[18px] text-outline group-hover:text-primary transition-colors flex-shrink-0">
                                open_in_new
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 font-code-inline text-code-inline text-on-surface-variant truncate">
                              <span className="w-1.5 h-1.5 rounded-full bg-tertiary flex-shrink-0" />
                              <span className="truncate">{getHostname(src.url)}</span>
                            </div>
                          </a>
                        ))
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
