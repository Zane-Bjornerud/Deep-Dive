import React, { useEffect, useState } from "react";

const TEXT_STAGES = [
  { label: "Checking topic & finding sources", detail: "Decisions API + Tavily" },
  { label: "Planning parts & citations", detail: "Gemini 4 Hydrogen" },
  { label: "Drawing vector SVG layers", detail: "F13 Espresso" },
];

const PHOTO_STAGES = [
  { label: "Checking photo with multimodal gate", detail: "Gemini Decision 1" },
  { label: "Mapping clickable part boxes on your image", detail: "Gemini 4 Hydrogen" },
  { label: "Attaching grounded web citations", detail: "Tavily + SVG Overlay" },
];

export default function LoadingView({ topic, parentPath, isPhoto = false, previewUrl = "" }) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const stages = isPhoto ? PHOTO_STAGES : TEXT_STAGES;

  useEffect(() => {
    setElapsedSec(0);
    const id = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [topic, parentPath]);

  const activeStage = elapsedSec < 3 ? 0 : elapsedSec < 9 ? 1 : 2;
  const pct = Math.min(92, Math.round(18 + elapsedSec * 2.4));

  return (
    <div className="flex flex-col w-full">
      {/* Sub-navigation & Query State Bar */}
      <div className="w-full bg-surface-container-lowest px-margin-sm sm:px-margin py-space-sm flex items-center justify-between shadow-sm z-20 border-b border-outline-variant/25">
        <div className="flex items-center gap-space-lg flex-wrap">
          <div className="relative flex items-center">
            <span className="material-symbols-outlined absolute left-3 text-[18px] text-on-surface-variant">
              search
            </span>
            <input
              readOnly
              type="text"
              value={topic}
              className="pl-9 pr-8 h-9 w-64 bg-surface-container-low rounded-lg font-body-md text-body-md text-on-surface focus:outline-none cursor-default select-none shadow-inner"
            />
            <span className="material-symbols-outlined absolute right-2.5 text-[16px] text-primary animate-spin">
              progress_activity
            </span>
          </div>

          <div className="hidden sm:flex items-center gap-space-xs font-label-md text-label-md text-on-surface-variant">
            {parentPath.map((crumb, idx) => (
              <React.Fragment key={`${crumb}-${idx}`}>
                <span>{crumb}</span>
                <span className="material-symbols-outlined text-[14px]">chevron_right</span>
              </React.Fragment>
            ))}
            <div className="relative overflow-hidden w-28 h-4 bg-surface-container-high rounded-full">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-surface-container-lowest/70 to-transparent -translate-x-full animate-[shimmer_1.8s_infinite]" />
            </div>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-1.5 px-space-md py-1 bg-surface-container rounded-full">
          <span className="w-2 h-2 rounded-full bg-primary animate-ping" />
          <span className="font-label-sm text-label-sm text-primary tracking-wide uppercase">
            Synthesizing Nodes ({elapsedSec}s)
          </span>
        </div>
      </div>

      {/* 65% Canvas & 35% Standby Inspector */}
      <div className="w-full flex flex-col lg:flex-row min-h-[calc(100vh-120px)] relative overflow-hidden bg-surface">
        <div className="w-full lg:w-[65%] relative flex flex-col items-center justify-center p-space-lg overflow-hidden bg-surface-container-lowest min-h-[520px]">
          <div className="loading-dot-grid absolute inset-0 opacity-[0.45] pointer-events-none" />

          <div className="relative z-10 w-full max-w-md bg-surface-container-lowest/95 backdrop-blur-xl rounded-2xl border border-outline-variant/30 shadow-xl p-space-xl flex flex-col items-center">
            <div className="relative w-20 h-20 mb-space-lg flex items-center justify-center">
              <div className="absolute inset-0 rounded-full bg-primary/10 animate-ping" />
              <div className="absolute inset-2 rounded-full bg-secondary-fixed/50 animate-pulse" />
              <svg className="w-16 h-16 transform -rotate-90 animate-spin" viewBox="0 0 64 64">
                <circle
                  className="text-surface-container-high"
                  cx="32"
                  cy="32"
                  fill="none"
                  r="28"
                  stroke="currentColor"
                  strokeWidth="3"
                />
                <circle
                  className="text-primary"
                  cx="32"
                  cy="32"
                  fill="none"
                  r="28"
                  stroke="currentColor"
                  strokeDasharray="175"
                  strokeDashoffset="62"
                  strokeLinecap="round"
                  strokeWidth="3.5"
                />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-[24px]">polyline</span>
              </div>
            </div>

            {isPhoto && typeof previewUrl === "string" && previewUrl.startsWith("data:image/") && (
              <div className="mb-space-md p-1.5 rounded-xl bg-surface-container-low border border-outline-variant/35 shadow-sm flex items-center gap-space-sm w-full">
                <img
                  src={previewUrl}
                  alt="Uploaded diagram source"
                  className="w-16 h-16 rounded-lg object-cover bg-white border border-outline-variant/25 flex-shrink-0"
                />
                <div className="min-w-0 text-left">
                  <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold block">
                    Reading Uploaded Image
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant truncate block">
                    {topic}
                  </span>
                </div>
              </div>
            )}

            <h2 className="font-headline-sm text-headline-sm text-on-surface tracking-tight text-center mb-space-xs">
              {isPhoto ? "Turning photo into an interactive diagram…" : <>Drawing &ldquo;{topic}&rdquo;…</>}
            </h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant text-center mb-space-lg max-w-xs">
              {isPhoto
                ? "Gemini 4 maps interactive bounding boxes directly onto your uploaded figure and grounds every part with citations."
                : "New SVG diagrams take 10–60 seconds while Espresso renders clean vector layers. Revisiting any explored path is instant."}
            </p>

            {/* Pipeline Steps */}
            <div className="w-full flex flex-col gap-space-sm mb-space-lg">
              {stages.map((stage, idx) => {
                const done = idx < activeStage;
                const active = idx === activeStage;
                return (
                  <div
                    key={stage.label}
                    className={`flex items-center justify-between px-space-md py-2 rounded-lg transition-all ${
                      done
                        ? "bg-surface-container-low"
                        : active
                          ? "bg-primary/5 shadow-sm"
                          : "bg-transparent opacity-60"
                    }`}
                  >
                    <div className="flex items-center gap-space-sm">
                      <div
                        className={`w-6 h-6 rounded-full flex items-center justify-center ${
                          done
                            ? "bg-primary text-on-primary shadow-sm"
                            : active
                              ? "bg-primary-container text-on-primary"
                              : "bg-surface-container-high text-on-surface-variant"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[14px]">
                          {done ? "check" : active ? "bolt" : "edit"}
                        </span>
                      </div>
                      <span
                        className={`font-label-md text-label-md ${
                          active ? "text-primary font-semibold" : "text-on-surface"
                        }`}
                      >
                        {stage.label}
                      </span>
                    </div>
                    <span className="font-label-sm text-label-sm text-outline">{stage.detail}</span>
                  </div>
                );
              })}
            </div>

            {/* Progress bar */}
            <div className="w-full mb-space-md">
              <div className="flex items-center justify-between font-label-sm text-label-sm text-on-surface-variant mb-1.5">
                <span>Pipeline progress</span>
                <span className="text-primary font-semibold">{pct}%</span>
              </div>
              <svg
                aria-hidden="true"
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                className="w-full h-1.5 rounded-full overflow-hidden block"
              >
                <defs>
                  <linearGradient id="loading-pipeline-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#2a14b4" />
                    <stop offset="100%" stopColor="#6063ee" />
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width="100" height="6" className="fill-surface-container" />
                <rect
                  x="0"
                  y="0"
                  width={pct}
                  height="6"
                  rx="3"
                  fill="url(#loading-pipeline-grad)"
                  className="transition-all duration-700"
                />
              </svg>
            </div>

            <div className="w-full flex items-start gap-space-xs p-space-sm bg-surface-container-low rounded-lg text-left">
              <span className="material-symbols-outlined text-[18px] text-primary flex-shrink-0 mt-0.5">
                lightbulb
              </span>
              <p className="font-body-sm text-body-sm text-on-surface-variant leading-relaxed">
                <span className="font-semibold text-on-surface">Tip:</span> Once drawn, click any label in the diagram to inspect its role, open verified citations, or press <strong>Dive deeper</strong>.
              </p>
            </div>
          </div>
        </div>

        {/* 35% Standby Inspector */}
        <div className="w-full lg:w-[35%] bg-surface-container-low p-space-lg flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-outline-variant/25">
          <div className="flex flex-col">
            <div className="flex items-center justify-between pb-space-md">
              <div className="flex items-center gap-space-xs">
                <span className="material-symbols-outlined text-primary text-[20px]">
                  account_tree
                </span>
                <h3 className="font-title-md text-title-md text-on-surface">Concept Inspector</h3>
              </div>
              <span className="font-label-sm text-label-sm px-2.5 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant uppercase tracking-wider font-semibold">
                Standby
              </span>
            </div>

            <div className="my-space-xl flex flex-col items-center text-center px-space-md">
              <div className="relative w-20 h-20 mb-space-md flex items-center justify-center">
                <div className="absolute inset-0 bg-surface-container-high rounded-full opacity-60" />
                <div className="absolute inset-2 bg-surface-container-lowest rounded-full shadow-sm flex items-center justify-center">
                  <span className="material-symbols-outlined text-[32px] text-primary">
                    feature_search
                  </span>
                </div>
                <span className="absolute top-1 right-1 w-3 h-3 bg-primary rounded-full animate-ping" />
              </div>
              <h4 className="font-title-md text-title-md text-on-surface mb-space-xs font-semibold">
                Click any label to learn about it
              </h4>
              <p className="font-body-md text-body-md text-on-surface-variant max-w-sm leading-relaxed">
                Component explanations, web citations, and recursive drill-down controls will appear here as soon as the SVG finishes rendering.
              </p>
            </div>

            <div className="flex flex-col gap-space-md">
              {[0, 1].map((n) => (
                <div
                  key={n}
                  className="bg-surface-container-lowest p-space-md rounded-xl shadow-sm flex flex-col gap-space-sm relative overflow-hidden"
                >
                  <div className="absolute inset-0 bg-gradient-to-r from-transparent via-surface-container-low/60 to-transparent -translate-x-full animate-[shimmer_2s_infinite]" />
                  <div className="h-4 w-36 bg-surface-container rounded-md" />
                  <div className="h-3 w-full bg-surface-container-low rounded-md" />
                  <div className="h-3 w-4/5 bg-surface-container-low rounded-md" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
