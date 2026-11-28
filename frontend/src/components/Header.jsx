import React, { useState } from "react";

export default function Header({
  onGoHome,
  openLayersCount = 0,
  isOnHome = true,
  onResumeLayers,
  savedDiagrams,
  onSelectSaved,
  onRemoveSaved,
  onExploreTopic,
}) {
  const [openDrawer, setOpenDrawer] = useState(null); // "saved" | "curriculum" | "help" | null

  const curriculumGroups = [
    { category: "Anatomy & Biology", topics: ["Human heart", "Plant cell", "Neuron synapse"] },
    { category: "Physics & Engineering", topics: ["Turbofan jet engine", "Silicon solar cell", "Nuclear tokamak"] },
    { category: "Earth & History", topics: ["Plate tectonics subduction", "Roman Colosseum", "Water cycle"] },
  ];

  const toggle = (name) => setOpenDrawer((prev) => (prev === name ? null : name));

  return (
    <header className="fixed top-0 left-0 right-0 w-full z-50 bg-surface-container-lowest/90 backdrop-blur-xl border-b border-outline-variant/30 shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
      <div className="h-16 max-w-7xl mx-auto px-margin-sm sm:px-margin flex items-center justify-between gap-space-lg">
        <button
          type="button"
          onClick={() => {
            setOpenDrawer(null);
            onGoHome();
          }}
          className="flex items-center gap-space-sm flex-shrink-0 text-left group"
        >
          <span className="w-8 h-8 rounded-xl bg-primary-container text-on-primary flex items-center justify-center shadow-sm group-hover:bg-primary transition-colors">
            <span className="material-symbols-outlined text-[20px]">account_tree</span>
          </span>
          <span className="font-headline-sm text-headline-sm text-primary tracking-tight">
            Diagram Explorer
          </span>
        </button>

        <nav className="hidden md:flex items-center gap-space-xs">
          <button
            type="button"
            onClick={() => {
              setOpenDrawer(null);
              onGoHome();
            }}
            className={`px-space-md py-space-sm rounded-lg font-label-md text-label-md transition-colors ${
              openDrawer === null
                ? "bg-surface-container-high text-primary"
                : "text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
            }`}
          >
            Explore
          </button>
          <button
            type="button"
            onClick={() => toggle("saved")}
            className={`px-space-md py-space-sm rounded-lg font-label-md text-label-md transition-colors flex items-center gap-1.5 ${
              openDrawer === "saved"
                ? "bg-surface-container-high text-primary"
                : "text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
            }`}
          >
            <span>Saved Diagrams</span>
            {savedDiagrams.length > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-primary-fixed text-primary font-label-sm text-label-sm">
                {savedDiagrams.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => toggle("curriculum")}
            className={`px-space-md py-space-sm rounded-lg font-label-md text-label-md transition-colors ${
              openDrawer === "curriculum"
                ? "bg-surface-container-high text-primary"
                : "text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
            }`}
          >
            Curriculum Topics
          </button>
        </nav>

        <div className="flex items-center gap-space-sm flex-shrink-0">
          {isOnHome && openLayersCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setOpenDrawer(null);
                onResumeLayers?.();
              }}
              className="flex items-center gap-1.5 bg-primary-fixed hover:bg-primary-container text-primary hover:text-on-primary px-space-md py-space-xs rounded-full font-label-sm text-label-sm transition-colors"
            >
              <span className="material-symbols-outlined text-[15px]">layers</span>
              <span>Open Layers ({openLayersCount})</span>
            </button>
          )}
          <div className="hidden sm:flex items-center gap-space-xs bg-surface-container-low border border-outline-variant/40 px-space-md py-space-xs rounded-full">
            <span className="w-2 h-2 rounded-full bg-tertiary-container" />
            <span className="font-label-sm text-label-sm text-on-surface">F13 Track</span>
          </div>
          <button
            type="button"
            aria-label="Quick Help"
            onClick={() => toggle("help")}
            className="w-9 h-9 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface transition-colors"
          >
            <span className="material-symbols-outlined text-[20px]">help_outline</span>
          </button>
        </div>
      </div>

      {openDrawer && (
        <div className="border-t border-outline-variant/30 bg-surface-container-lowest/95 backdrop-blur-xl shadow-lg">
          <div className="max-w-7xl mx-auto px-margin-sm sm:px-margin py-space-lg">
            {openDrawer === "saved" && (
              <div>
                <div className="flex items-center justify-between mb-space-md">
                  <span className="font-title-md text-title-md text-on-surface">Saved Study Deck</span>
                  <button
                    type="button"
                    onClick={() => setOpenDrawer(null)}
                    className="text-outline hover:text-on-surface font-label-md text-label-md"
                  >
                    Close
                  </button>
                </div>
                {savedDiagrams.length === 0 ? (
                  <p className="font-body-md text-body-md text-on-surface-variant">
                    No saved diagrams yet. Generate any diagram and click &ldquo;Save to Deck&rdquo; to bookmark its path here.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-sm">
                    {savedDiagrams.map((entry) => {
                      const entryId = entry.id || entry.key;
                      const layerCount = Array.isArray(entry.layers) ? entry.layers.length : 1;
                      const layerNames = Array.isArray(entry.layers)
                        ? entry.layers.map((l) => l.diagram?.topic || l.diagram?.title).filter(Boolean)
                        : entry.path || [];
                      return (
                        <div
                          key={entryId}
                          className="p-space-md rounded-xl bg-surface-container-low hover:bg-surface-container transition-colors flex items-start justify-between gap-space-sm"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setOpenDrawer(null);
                              onSelectSaved(entry);
                            }}
                            className="text-left min-w-0 flex-1 flex flex-col gap-1"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-full bg-primary-fixed text-primary font-label-sm text-label-sm flex-shrink-0">
                                {layerCount} {layerCount === 1 ? "layer" : "layers"}
                              </span>
                              <span className="font-title-md text-title-md text-on-surface truncate hover:text-primary">
                                {entry.title || entry.topic}
                              </span>
                            </div>
                            <div className="font-body-sm text-body-sm text-outline truncate">
                              {layerNames.join(" › ")}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label="Remove saved diagram"
                            onClick={() => onRemoveSaved(entryId)}
                            className="text-outline hover:text-error p-1 flex-shrink-0"
                          >
                            <span className="material-symbols-outlined text-[18px]">delete</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {openDrawer === "curriculum" && (
              <div>
                <div className="flex items-center justify-between mb-space-md">
                  <span className="font-title-md text-title-md text-on-surface">Curated Study Topics</span>
                  <button
                    type="button"
                    onClick={() => setOpenDrawer(null)}
                    className="text-outline hover:text-on-surface font-label-md text-label-md"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-space-md">
                  {curriculumGroups.map((group) => (
                    <div key={group.category} className="p-space-md rounded-xl bg-surface-container-low">
                      <div className="font-label-sm text-label-sm uppercase tracking-wider text-outline mb-space-sm">
                        {group.category}
                      </div>
                      <div className="flex flex-wrap gap-space-xs">
                        {group.topics.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => {
                              setOpenDrawer(null);
                              onExploreTopic(t, []);
                            }}
                            className="px-space-md py-1.5 rounded-full bg-surface-container-lowest hover:bg-primary-container hover:text-on-primary text-on-surface font-label-md text-label-md shadow-sm transition-colors"
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {openDrawer === "help" && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
                <div className="space-y-1">
                  <div className="font-title-md text-title-md text-on-surface">How Diagram Explorer Works</div>
                  <p className="font-body-md text-body-md text-on-surface-variant">
                    <strong>1.</strong> Press <kbd className="px-1.5 py-0.5 rounded bg-surface-container font-code-inline text-code-inline">⌘K</kbd> and enter any real topic.{" "}
                    <strong>2.</strong> Click any label in the SVG (or part chip) to read its explanation and verified web citations.{" "}
                    <strong>3.</strong> Click <strong>Dive deeper</strong> (or double-click an SVG label) to recursively generate a diagram of just that part.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpenDrawer(null)}
                  className="px-space-md py-space-sm rounded-lg bg-surface-container text-on-surface font-label-md text-label-md self-start sm:self-center"
                >
                  Got it
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
