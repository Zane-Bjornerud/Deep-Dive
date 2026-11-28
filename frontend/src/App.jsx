import React, { useRef, useState } from "react";
import { cacheKeyFor, fetchDiagram } from "./api";
import ExplorerView from "./components/ExplorerView";
import Header from "./components/Header";
import HomeView from "./components/HomeView";
import LoadingView from "./components/LoadingView";

const SAVED_STORAGE_KEY = "diagram_explorer_saved_v1";

function readSavedDeck() {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    return Array.isArray(JSON.parse(raw)) ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [openLayers, setOpenLayers] = useState([]); // [{ key, diagram }]
  const [activeLayerKey, setActiveLayerKey] = useState(null);
  const [selectedByLayer, setSelectedByLayer] = useState({});
  const [loadingTarget, setLoadingTarget] = useState(null); // { topic, parentPath }
  const [error, setError] = useState("");
  const [savedDiagrams, setSavedDiagrams] = useState(readSavedDeck);

  // Client-side path cache mirrors backend LRU so breadcrumb & tab switches are 0ms
  const cacheRef = useRef(new Map());
  const requestIdRef = useRef(0);

  const activeEntry = openLayers.find((entry) => entry.key === activeLayerKey) || null;
  const currentDiagram = activeEntry ? activeEntry.diagram : null;
  const selectedPartIndex =
    activeLayerKey && selectedByLayer[activeLayerKey] !== undefined
      ? selectedByLayer[activeLayerKey]
      : null;

  const activateDiagram = (data) => {
    const canonicalKey = cacheKeyFor(data.topic, data.path.slice(0, -1));
    setOpenLayers((prev) => {
      if (prev.some((entry) => entry.key === canonicalKey)) {
        return prev;
      }
      return [...prev, { key: canonicalKey, diagram: data }];
    });
    setActiveLayerKey(canonicalKey);
  };

  const persistSaved = (next) => {
    setSavedDiagrams(next);
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore private-mode storage quota errors
    }
  };

  const handleExplore = async (topic, parentPath = []) => {
    const cleanTopic = (topic || "").trim();
    if (!cleanTopic) return;
    setError("");

    const key = cacheKeyFor(cleanTopic, parentPath);
    if (cacheRef.current.has(key)) {
      const cached = cacheRef.current.get(key);
      setLoadingTarget(null);
      activateDiagram(cached);
      return;
    }

    const reqId = ++requestIdRef.current;
    setLoadingTarget({ topic: cleanTopic, parentPath });

    try {
      const data = await fetchDiagram(cleanTopic, parentPath);
      const canonicalKey = cacheKeyFor(data.topic, data.path.slice(0, -1));
      cacheRef.current.set(key, data);
      cacheRef.current.set(canonicalKey, data);
      if (reqId !== requestIdRef.current) return;
      activateDiagram(data);
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to generate diagram.");
    } finally {
      if (reqId === requestIdRef.current) {
        setLoadingTarget(null);
      }
    }
  };

  const handleSelectLayer = (key) => {
    requestIdRef.current += 1;
    setLoadingTarget(null);
    setError("");
    setActiveLayerKey(key);
  };

  const handleCloseLayer = (keyToClose) => {
    setOpenLayers((prev) => {
      const idx = prev.findIndex((entry) => entry.key === keyToClose);
      if (idx === -1) return prev;
      const next = prev.filter((entry) => entry.key !== keyToClose);
      if (activeLayerKey === keyToClose) {
        // Jump to parent layer if open, otherwise adjacent remaining tab, else Home
        const closing = prev[idx].diagram;
        const parentPath = closing.path.slice(0, -1);
        const parentKey =
          parentPath.length > 0
            ? cacheKeyFor(parentPath[parentPath.length - 1], parentPath.slice(0, -1))
            : null;
        const parentTab = parentKey ? next.find((e) => e.key === parentKey) : null;
        const fallbackTab = parentTab || next[Math.max(0, idx - 1)] || null;
        setActiveLayerKey(fallbackTab ? fallbackTab.key : null);
      }
      return next;
    });
    setSelectedByLayer((prev) => {
      if (!(keyToClose in prev)) return prev;
      const copy = { ...prev };
      delete copy[keyToClose];
      return copy;
    });
  };

  const handleSelectPart = (index) => {
    if (!activeLayerKey) return;
    setSelectedByLayer((prev) => ({ ...prev, [activeLayerKey]: index }));
  };

  const handleGoHome = () => {
    requestIdRef.current += 1;
    setLoadingTarget(null);
    setActiveLayerKey(null);
    setError("");
  };

  const currentKey = activeLayerKey || "";
  const isCurrentSaved = Boolean(
    currentKey && savedDiagrams.some((entry) => entry.key === currentKey)
  );

  const handleToggleSave = () => {
    if (!currentDiagram) return;
    if (isCurrentSaved) {
      persistSaved(savedDiagrams.filter((entry) => entry.key !== currentKey));
    } else {
      persistSaved([
        {
          key: currentKey,
          topic: currentDiagram.topic,
          parentPath: currentDiagram.path.slice(0, -1),
          path: currentDiagram.path,
          title: currentDiagram.title,
        },
        ...savedDiagrams,
      ]);
    }
  };

  const handleRemoveSaved = (key) => {
    persistSaved(savedDiagrams.filter((entry) => entry.key !== key));
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface font-body-md text-body-md">
      <Header
        onGoHome={handleGoHome}
        openLayersCount={openLayers.length}
        isOnHome={!loadingTarget && !currentDiagram}
        onResumeLayers={() => {
          if (openLayers.length > 0) {
            setActiveLayerKey(openLayers[openLayers.length - 1].key);
          }
        }}
        savedDiagrams={savedDiagrams}
        onSelectSaved={(entry) => handleExplore(entry.topic, entry.parentPath)}
        onRemoveSaved={handleRemoveSaved}
        onExploreTopic={handleExplore}
      />

      <main className="w-full pt-16 flex-1 bg-surface">
        {loadingTarget ? (
          <LoadingView topic={loadingTarget.topic} parentPath={loadingTarget.parentPath} />
        ) : currentDiagram ? (
          <ExplorerView
            diagram={currentDiagram}
            openLayers={openLayers}
            activeLayerKey={activeLayerKey}
            onSelectLayer={handleSelectLayer}
            onCloseLayer={handleCloseLayer}
            selectedPartIndex={selectedPartIndex}
            onSelectPart={handleSelectPart}
            onExplore={handleExplore}
            onGoHome={handleGoHome}
            isSaved={isCurrentSaved}
            onToggleSave={handleToggleSave}
            error={error}
            onClearError={() => setError("")}
          />
        ) : (
          <HomeView
            onExplore={handleExplore}
            error={error}
            onClearError={() => setError("")}
          />
        )}
      </main>

      <footer className="w-full bg-surface-container-lowest border-t border-outline-variant/30 py-space-lg">
        <div className="max-w-7xl mx-auto px-margin-sm sm:px-margin flex flex-col md:flex-row items-center justify-between gap-space-md text-on-surface-variant">
          <div className="flex items-center gap-space-xs font-body-sm text-body-sm">
            <span className="font-title-md text-title-md text-primary">Diagram Explorer</span>
            <span>— Calm visual study environment · Big Berlin Hack (F13 Track)</span>
          </div>
          <div className="flex items-center gap-space-md font-body-sm text-body-sm text-outline">
            <span>F13 Espresso</span>
            <span>·</span>
            <span>Gemini 4</span>
            <span>·</span>
            <span>Tavily</span>
            <span>·</span>
            <span>Aikido</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
