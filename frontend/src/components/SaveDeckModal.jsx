import React, { useEffect, useMemo, useState } from "react";
import { cacheKeyFor } from "../api";

export default function SaveDeckModal({
  isOpen,
  openLayers,
  activeLayerKey,
  onClose,
  onConfirmSave,
}) {
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [customTitle, setCustomTitle] = useState("");
  const [titleEdited, setTitleEdited] = useState(false);

  // Ancestor keys along the active diagram's breadcrumb chain
  const ancestorKeySet = useMemo(() => {
    const active = openLayers.find((e) => e.key === activeLayerKey);
    if (!active) return new Set();
    const set = new Set();
    const path = active.diagram.path;
    for (let i = 0; i < path.length; i += 1) {
      set.add(cacheKeyFor(path[i], path.slice(0, i)));
    }
    return set;
  }, [openLayers, activeLayerKey]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedKeys(openLayers.map((e) => e.key));
    setTitleEdited(false);
  }, [isOpen, openLayers]);

  const orderedSelected = useMemo(
    () => openLayers.filter((entry) => selectedKeys.includes(entry.key)),
    [openLayers, selectedKeys]
  );

  const suggestedTitle = useMemo(() => {
    if (orderedSelected.length === 0) return "";
    if (orderedSelected.length === 1) {
      return orderedSelected[0].diagram.title || orderedSelected[0].diagram.topic;
    }
    const first = orderedSelected[0].diagram.title || orderedSelected[0].diagram.topic;
    const last =
      orderedSelected[orderedSelected.length - 1].diagram.title ||
      orderedSelected[orderedSelected.length - 1].diagram.topic;
    return first === last ? first : `${first} → ${last}`;
  }, [orderedSelected]);

  useEffect(() => {
    if (!titleEdited) {
      setCustomTitle(suggestedTitle);
    }
  }, [suggestedTitle, titleEdited]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const allSelected = selectedKeys.length === openLayers.length && openLayers.length > 0;
  const onlyCurrentSelected =
    selectedKeys.length === 1 && selectedKeys[0] === activeLayerKey;

  const toggleKey = (key) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (orderedSelected.length === 0) return;
    const finalTitle = (customTitle || "").trim() || suggestedTitle;
    const preferredActive = orderedSelected.some((e2) => e2.key === activeLayerKey)
      ? activeLayerKey
      : orderedSelected[orderedSelected.length - 1].key;
    onConfirmSave({
      title: finalTitle,
      layers: orderedSelected,
      activeLayerKey: preferredActive,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-deck-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-space-md bg-on-surface/30 backdrop-blur-sm"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-surface-container-lowest rounded-2xl shadow-2xl border border-outline-variant/40 p-space-lg flex flex-col gap-space-md"
      >
        <div className="flex items-start justify-between gap-space-sm">
          <div>
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
              Study Deck
            </span>
            <h2
              id="save-deck-modal-title"
              className="font-headline-sm text-headline-sm text-on-surface font-semibold"
            >
              Which layers would you like to save?
            </h2>
            <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
              Saved layers keep their full interactive SVGs, labels, and citations so clicking the deck restores them all instantly.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save dialog"
            className="w-8 h-8 rounded-full hover:bg-surface-container-low flex items-center justify-center text-outline hover:text-on-surface"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Deck title input */}
        <div className="flex flex-col gap-1">
          <label
            htmlFor="deck-title-input"
            className="font-label-sm text-label-sm uppercase tracking-wider text-outline font-semibold"
          >
            Deck Name
          </label>
          <input
            id="deck-title-input"
            type="text"
            maxLength={100}
            value={customTitle}
            onChange={(e) => {
              setTitleEdited(true);
              setCustomTitle(e.target.value);
            }}
            className="w-full h-10 px-space-md rounded-lg bg-surface-container-low border border-outline-variant/40 text-on-surface font-body-md text-body-md focus:bg-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-primary-container/30"
          />
        </div>

        {/* Quick selection presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedKeys(openLayers.map((e) => e.key))}
            className={`px-3 py-1 rounded-full font-label-sm text-label-sm transition-colors ${
              allSelected
                ? "bg-primary-container text-on-primary"
                : "bg-surface-container-low hover:bg-surface-container text-on-surface"
            }`}
          >
            All open layers ({openLayers.length})
          </button>
          {ancestorKeySet.size > 1 && ancestorKeySet.size < openLayers.length && (
            <button
              type="button"
              onClick={() =>
                setSelectedKeys(
                  openLayers.filter((e) => ancestorKeySet.has(e.key)).map((e) => e.key)
                )
              }
              className="px-3 py-1 rounded-full font-label-sm text-label-sm bg-surface-container-low hover:bg-surface-container text-on-surface transition-colors"
            >
              Current path ({ancestorKeySet.size})
            </button>
          )}
          {openLayers.length > 1 && activeLayerKey && (
            <button
              type="button"
              onClick={() => setSelectedKeys([activeLayerKey])}
              className={`px-3 py-1 rounded-full font-label-sm text-label-sm transition-colors ${
                onlyCurrentSelected
                  ? "bg-primary-container text-on-primary"
                  : "bg-surface-container-low hover:bg-surface-container text-on-surface"
              }`}
            >
              Only current layer
            </button>
          )}
        </div>

        {/* Layer checklist */}
        <div className="flex flex-col gap-1.5 max-h-64 overflow-y-auto pr-1">
          {openLayers.map((entry) => {
            const checked = selectedKeys.includes(entry.key);
            const isCurrent = entry.key === activeLayerKey;
            const depth = entry.diagram.path.length;
            return (
              <label
                key={entry.key}
                className={`flex items-center justify-between gap-space-sm p-space-sm rounded-xl border cursor-pointer transition-all ${
                  checked
                    ? "bg-surface-container-low border-primary-container/40 shadow-sm"
                    : "bg-surface-container-lowest border-outline-variant/30 opacity-75 hover:opacity-100"
                }`}
              >
                <div className="flex items-center gap-space-sm min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleKey(entry.key)}
                    className="w-4 h-4 rounded accent-[#4338ca] cursor-pointer flex-shrink-0"
                  />
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-surface-container-high text-primary flex-shrink-0">
                    L{depth}
                  </span>
                  <div className="min-w-0">
                    <div className="font-label-md text-label-md text-on-surface font-semibold truncate">
                      {entry.diagram.title || entry.diagram.topic}
                    </div>
                    <div className="font-body-sm text-body-sm text-outline truncate">
                      {entry.diagram.path.join(" › ")}
                    </div>
                  </div>
                </div>
                {isCurrent && (
                  <span className="px-2 py-0.5 rounded-full bg-primary-fixed text-primary font-label-sm text-label-sm flex-shrink-0">
                    Viewing
                  </span>
                )}
              </label>
            );
          })}
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-space-sm pt-space-xs border-t border-outline-variant/25">
          <button
            type="button"
            onClick={onClose}
            className="px-space-md py-2 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md text-label-md transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={orderedSelected.length === 0}
            className="px-space-lg py-2 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-label-md text-label-md font-semibold shadow-sm transition-all disabled:opacity-50 flex items-center gap-1.5"
          >
            <span className="material-symbols-outlined text-[16px]">bookmark_added</span>
            <span>
              Save {orderedSelected.length} Layer{orderedSelected.length === 1 ? "" : "s"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
