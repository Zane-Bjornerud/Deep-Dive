import React, { useEffect, useRef, useState } from "react";
import {
  cacheKeyFor,
  compressImageFile,
  fetchDiagram,
  fetchDiagramFromImage,
  fetchPartDetail,
} from "./api";
import ExplorerView from "./components/ExplorerView";
import Header from "./components/Header";
import HomeView from "./components/HomeView";
import LoadingView from "./components/LoadingView";
import SaveDeckModal from "./components/SaveDeckModal";
import { deleteDeckEntry, loadSavedDecks, saveDeckEntry } from "./deckStore";

export default function App() {
  const [openLayers, setOpenLayers] = useState([]); // [{ key, diagram }]
  const [activeLayerKey, setActiveLayerKey] = useState(null);
  const [selectedByLayer, setSelectedByLayer] = useState({});
  const [loadingTarget, setLoadingTarget] = useState(null); // { topic, parentPath }
  const [error, setError] = useState("");
  const [savedDiagrams, setSavedDiagrams] = useState([]);
  const [saveModalOpen, setSaveModalOpen] = useState(false);

  // Client-side path cache mirrors backend LRU so breadcrumb & tab switches are 0ms
  const cacheRef = useRef(new Map());
  const hydratingRef = useRef(new Set());
  const requestIdRef = useRef(0);

  useEffect(() => {
    let mounted = true;
    loadSavedDecks().then((items) => {
      if (mounted) setSavedDiagrams(items);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const activeEntry = openLayers.find((entry) => entry.key === activeLayerKey) || null;
  const currentDiagram = activeEntry ? activeEntry.diagram : null;
  const selectedPartIndex =
    activeLayerKey && selectedByLayer[activeLayerKey] !== undefined
      ? selectedByLayer[activeLayerKey]
      : null;

  const activateDiagram = (data, { reset = false } = {}) => {
    const canonicalKey = cacheKeyFor(data.topic, data.path.slice(0, -1));
    if (reset) {
      setOpenLayers([{ key: canonicalKey, diagram: data }]);
      setSelectedByLayer({});
      setActiveLayerKey(canonicalKey);
      return;
    }
    setOpenLayers((prev) => {
      if (prev.some((entry) => entry.key === canonicalKey)) {
        return prev;
      }
      return [...prev, { key: canonicalKey, diagram: data }];
    });
    setActiveLayerKey(canonicalKey);
  };

  const handleExplore = async (topic, parentPath = [], options = {}) => {
    const cleanTopic = (topic || "").trim();
    if (!cleanTopic) return;
    setError("");

    // Reset the layer bar whenever starting a new root topic, launching from Start, or explicitly requested
    // (preserving open layers only on "Dive deeper" or breadcrumb clicks within the active session).
    const shouldReset =
      !options.keepSession && (Boolean(options.reset) || activeLayerKey === null || parentPath.length === 0);

    const key = cacheKeyFor(cleanTopic, parentPath);
    if (cacheRef.current.has(key)) {
      const cached = cacheRef.current.get(key);
      setLoadingTarget(null);
      activateDiagram(cached, { reset: shouldReset });
      return;
    }

    const reqId = ++requestIdRef.current;
    if (shouldReset) {
      setOpenLayers([]);
      setSelectedByLayer({});
      setActiveLayerKey(null);
    }
    setLoadingTarget({ topic: cleanTopic, parentPath });

    try {
      const data = await fetchDiagram(cleanTopic, parentPath);
      const canonicalKey = cacheKeyFor(data.topic, data.path.slice(0, -1));
      cacheRef.current.set(key, data);
      cacheRef.current.set(canonicalKey, data);
      if (reqId !== requestIdRef.current) return;
      activateDiagram(data, { reset: shouldReset });
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to generate diagram.");
    } finally {
      if (reqId === requestIdRef.current) {
        setLoadingTarget(null);
      }
    }
  };

  const handleExploreImage = async (file, hint = "") => {
    if (!file) return;
    setError("");

    const reqId = ++requestIdRef.current;
    try {
      const compressed = await compressImageFile(file);
      if (reqId !== requestIdRef.current) return;

      const cleanHint = (hint || "").trim();
      setOpenLayers([]);
      setSelectedByLayer({});
      setActiveLayerKey(null);
      setLoadingTarget({
        topic: cleanHint || compressed.fileName || "Uploaded Photo",
        parentPath: [],
        isPhoto: true,
        previewUrl: compressed.previewDataUrl,
      });

      const data = await fetchDiagramFromImage({
        imageBase64: compressed.base64,
        mimeType: compressed.mimeType,
        hint: cleanHint,
      });
      const canonicalKey = cacheKeyFor(data.topic, data.path.slice(0, -1));
      cacheRef.current.set(canonicalKey, data);
      if (reqId !== requestIdRef.current) return;
      activateDiagram(data, { reset: true });
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setError(err instanceof Error ? err.message : "Failed to turn photo into a diagram.");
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

  const hydrateLazyPart = async (layerKey, partIdx, diagramSnap) => {
    const partObj = diagramSnap?.parts?.[partIdx];
    if (!partObj || !partObj.lazy || partObj.description) return;
    const inflightKey = `${layerKey}::${partIdx}`;
    if (hydratingRef.current.has(inflightKey)) return;
    hydratingRef.current.add(inflightKey);

    try {
      const detail = await fetchPartDetail(partObj.label, diagramSnap.path);
      setOpenLayers((prev) =>
        prev.map((entry) => {
          if (entry.key !== layerKey) return entry;
          const nextParts = entry.diagram.parts.map((p) =>
            p.index === partIdx
              ? {
                  ...p,
                  description: detail.description,
                  sources: detail.sources || [],
                  lazy: false,
                }
              : p
          );
          const updatedDiagram = { ...entry.diagram, parts: nextParts };
          cacheRef.current.set(layerKey, updatedDiagram);
          return { ...entry, diagram: updatedDiagram };
        })
      );
    } catch {
      // Leave fallback text in ExplorerView if offline
    } finally {
      hydratingRef.current.delete(inflightKey);
    }
  };

  const handleSelectPart = (index) => {
    if (!activeLayerKey) return;
    setSelectedByLayer((prev) => ({ ...prev, [activeLayerKey]: index }));
    if (index !== null && currentDiagram) {
      hydrateLazyPart(activeLayerKey, index, currentDiagram);
    }
  };

  const handleGoHome = () => {
    requestIdRef.current += 1;
    setLoadingTarget(null);
    setActiveLayerKey(null);
    setError("");
  };

  // True when the active layer is already part of at least one saved deck bundle
  const currentKey = activeLayerKey || "";
  const isCurrentSaved = Boolean(
    currentKey &&
      savedDiagrams.some((deck) =>
        Array.isArray(deck.layers)
          ? deck.layers.some((l) => l.key === currentKey)
          : deck.key === currentKey
      )
  );

  const handleConfirmSaveDeck = async ({ title, layers, activeLayerKey: targetKey }) => {
    const signature = layers.map((l) => l.key).join("||");
    const existing = savedDiagrams.find(
      (d) => Array.isArray(d.layers) && d.layers.map((l) => l.key).join("||") === signature
    );
    const id = existing ? existing.id : `deck_${Date.now()}`;
    const lastDiagram = layers[layers.length - 1].diagram;
    const entry = {
      id,
      key: id,
      title,
      savedAt: Date.now(),
      activeLayerKey: targetKey,
      path: lastDiagram.path,
      topic: lastDiagram.topic,
      parentPath: lastDiagram.path.slice(0, -1),
      layers: layers.map((l) => ({ key: l.key, diagram: l.diagram })),
    };

    await saveDeckEntry(entry);
    setSavedDiagrams((prev) => [entry, ...prev.filter((d) => (d.id || d.key) !== id)]);
    setSaveModalOpen(false);
  };

  const handleSelectSaved = (entry) => {
    // Multi-layer saved bundle: restore all saved layers & SVGs into openLayers in 0ms
    if (Array.isArray(entry.layers) && entry.layers.length > 0) {
      requestIdRef.current += 1;
      setLoadingTarget(null);
      setError("");
      entry.layers.forEach((l) => {
        if (l?.diagram) {
          cacheRef.current.set(l.key, l.diagram);
          const canonical = cacheKeyFor(l.diagram.topic, l.diagram.path.slice(0, -1));
          cacheRef.current.set(canonical, l.diagram);
        }
      });
      setOpenLayers(entry.layers);
      setSelectedByLayer({});
      const focusKey = entry.layers.some((l) => l.key === entry.activeLayerKey)
        ? entry.activeLayerKey
        : entry.layers[entry.layers.length - 1].key;
      setActiveLayerKey(focusKey);
      return;
    }
    // Legacy v1 single-topic bookmark fallback
    if (entry.topic) {
      handleExplore(entry.topic, entry.parentPath || []);
    }
  };

  const handleRemoveSaved = async (idOrKey) => {
    await deleteDeckEntry(idOrKey);
    setSavedDiagrams((prev) => prev.filter((d) => (d.id || d.key) !== idOrKey));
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
        onSelectSaved={handleSelectSaved}
        onRemoveSaved={handleRemoveSaved}
        onExploreTopic={handleExplore}
      />

      <main className="w-full pt-16 flex-1 bg-surface">
        {loadingTarget ? (
          <LoadingView
            topic={loadingTarget.topic}
            parentPath={loadingTarget.parentPath}
            isPhoto={Boolean(loadingTarget.isPhoto)}
            previewUrl={loadingTarget.previewUrl || ""}
          />
        ) : currentDiagram ? (
          <ExplorerView
            diagram={currentDiagram}
            openLayers={openLayers}
            activeLayerKey={activeLayerKey}
            onSelectLayer={handleSelectLayer}
            onCloseLayer={handleCloseLayer}
            selectedPartIndex={selectedPartIndex}
            onSelectPart={handleSelectPart}
            onHydratePart={(idx) =>
              activeLayerKey && currentDiagram
                ? hydrateLazyPart(activeLayerKey, idx, currentDiagram)
                : undefined
            }
            onExplore={handleExplore}
            onExploreImage={handleExploreImage}
            onGoHome={handleGoHome}
            isSaved={isCurrentSaved}
            onToggleSave={() => setSaveModalOpen(true)}
            error={error}
            onClearError={() => setError("")}
          />
        ) : (
          <HomeView
            onExplore={handleExplore}
            onExploreImage={handleExploreImage}
            error={error}
            onClearError={() => setError("")}
          />
        )}
      </main>

      <SaveDeckModal
        isOpen={saveModalOpen}
        openLayers={openLayers}
        activeLayerKey={activeLayerKey}
        onClose={() => setSaveModalOpen(false)}
        onConfirmSave={handleConfirmSaveDeck}
      />

      <footer className="w-full bg-surface-container-lowest border-t border-outline-variant/30 py-space-lg">
        <div className="max-w-7xl mx-auto px-margin-sm sm:px-margin flex flex-col md:flex-row items-center justify-between gap-space-md text-on-surface-variant">
          <div className="flex items-center gap-space-xs font-body-sm text-body-sm">
            <span className="font-title-md text-title-md text-primary">DeepDive</span>
            <span>— Calm visual study environment · Big Berlin Hack (F13 Track)</span>
          </div>
          <div className="flex items-center gap-space-md font-body-sm text-body-sm text-outline">
            <span>F13 Espresso</span>
            <span>·</span>
            <span>Gemini 4</span>
            <span>·</span>
            <span>Tavily</span>
            <span>·</span>
            <span>Gradium</span>
            <span>·</span>
            <span>Aikido</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
