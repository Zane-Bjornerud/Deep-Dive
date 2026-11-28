import React, { useEffect, useRef, useState } from "react";
import { fetchWhatIf, getHostname, isSafeHttpUrl } from "../api";

function shuffleIndices(count) {
  const arr = Array.from({ length: count }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function redactLabelInText(text, label) {
  if (!text || !label) return text;
  const escapedFull = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = text.replace(new RegExp(escapedFull, "gi"), "_____");
  label
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .forEach((word) => {
      const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`\\b${esc}s?\\b`, "gi"), "_____");
    });
  return out;
}

export default function ExplorerView({
  diagram,
  openLayers,
  activeLayerKey,
  onSelectLayer,
  onCloseLayer,
  selectedPartIndex,
  onSelectPart,
  onHydratePart,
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
  const [whatIfResult, setWhatIfResult] = useState(null);
  const [whatIfLoading, setWhatIfLoading] = useState(false);
  const [whatIfError, setWhatIfError] = useState("");
  const whatIfCacheRef = useRef(new Map());

  // Blind-Label Quiz Mode state
  const [quizMode, setQuizMode] = useState(false);
  const [quizOrder, setQuizOrder] = useState([]);
  const [quizStep, setQuizStep] = useState(0);
  const [quizSolved, setQuizSolved] = useState([]); // part indexes solved
  const [quizFirstTryCount, setQuizFirstTryCount] = useState(0);
  const [quizMissedCurrent, setQuizMissedCurrent] = useState(false);
  const [quizShowClue, setQuizShowClue] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState(null); // { type: "correct" | "wrong" | "revealed", message: string }
  const [wrongFlashIdx, setWrongFlashIdx] = useState(null);
  const wrongTimerRef = useRef(null);

  const svgHostRef = useRef(null);
  const canvasFrameRef = useRef(null);
  const searchInputRef = useRef(null);
  const partAnchorsRef = useRef(new Map()); // Map<partIndex, { x, y }> in root SVG viewBox coords

  const selectedPart =
    selectedPartIndex !== null && diagram.parts[selectedPartIndex]
      ? diagram.parts[selectedPartIndex]
      : null;

  // Reset zoom & exit quiz when switching to a different diagram layer
  useEffect(() => {
    setZoom(1);
    setQuizMode(false);
    setQuizSolved([]);
    setQuizFeedback(null);
    setWrongFlashIdx(null);
  }, [diagram.path.join(" > ")]);

  useEffect(() => {
    setActiveTab("about");
    setWhatIfError("");
    if (selectedPartIndex === null || !diagram.parts[selectedPartIndex]) {
      setWhatIfResult(null);
      setWhatIfLoading(false);
      return;
    }
    const partLabel = diagram.parts[selectedPartIndex].label;
    const wKey = `${diagram.path.join(" > ").toLowerCase()}::${partLabel.toLowerCase()}`;
    setWhatIfResult(whatIfCacheRef.current.get(wKey) || null);
    setWhatIfLoading(false);
  }, [selectedPartIndex, diagram.path.join(" > ")]);

  // Wrap native <text data-part> nodes in clickable pills AND map every part to its visual SVG shape
  useEffect(() => {
    const root = svgHostRef.current;
    if (!root) return;
    const svgEl = root.querySelector("svg");
    if (!svgEl) return;

    const svgNS = "http://www.w3.org/2000/svg";

    // 1. Wrap native Espresso <text data-part> nodes with a clickable pill backdrop
    root.querySelectorAll("text[data-part]").forEach((textEl) => {
      if (textEl.closest(".diagram-injected-label")) return;
      const partAttr = textEl.getAttribute("data-part");
      if (partAttr === null) return;
      textEl.classList.add("diagram-label-text");
      try {
        const box = textEl.getBBox();
        if (box.width <= 0 || box.height <= 0) return;
        const padX = Math.max(6, box.height * 0.45);
        const padY = Math.max(3, box.height * 0.22);

        const group = document.createElementNS(svgNS, "g");
        group.setAttribute("class", "diagram-injected-label diagram-native-group");
        group.setAttribute("data-part", partAttr);
        group.setAttribute("role", "button");
        group.setAttribute("tabindex", "0");

        const rect = document.createElementNS(svgNS, "rect");
        rect.setAttribute("x", String(box.x - padX));
        rect.setAttribute("y", String(box.y - padY));
        rect.setAttribute("width", String(box.width + padX * 2));
        rect.setAttribute("height", String(box.height + padY * 2));
        rect.setAttribute("rx", String(Math.max(5, box.height * 0.35)));
        rect.setAttribute("class", "diagram-label-pill");

        textEl.removeAttribute("tabindex");
        textEl.removeAttribute("role");
        textEl.parentNode?.insertBefore(group, textEl);
        group.appendChild(rect);
        group.appendChild(textEl);
      } catch {
        // Ignore hidden or detached SVG text nodes
      }
    });

    // 2. Resolve each part's target (x, y) inside root viewBox space and bind its visual SVG shape
    partAnchorsRef.current = new Map();
    svgEl.querySelectorAll("[data-part-shape]").forEach((el) => el.removeAttribute("data-part-shape"));
    svgEl
      .querySelectorAll("[data-shared-part-shape]")
      .forEach((el) => el.removeAttribute("data-shared-part-shape"));

    const vb = svgEl.viewBox?.baseVal;
    const vx = vb && vb.width > 0 ? vb.x : 0;
    const vy = vb && vb.height > 0 ? vb.y : 0;
    const vw = vb && vb.width > 0 ? vb.width : 800;
    const vh = vb && vb.height > 0 ? vb.height : 600;
    const diagScale = Math.hypot(vw, vh);
    const canvasArea = vw * vh;

    const rootScreenCTM = svgEl.getScreenCTM();
    if (!rootScreenCTM) return;
    let rootInvCTM;
    try {
      rootInvCTM = rootScreenCTM.inverse();
    } catch {
      return;
    }

    const toRootPoint = (el, localX, localY) => {
      try {
        const elCTM = el.getScreenCTM();
        if (!elCTM) return { x: localX, y: localY };
        const m = rootInvCTM.multiply(elCTM);
        const pt = svgEl.createSVGPoint();
        pt.x = localX;
        pt.y = localY;
        const out = pt.matrixTransform(m);
        return { x: out.x, y: out.y };
      } catch {
        return { x: localX, y: localY };
      }
    };

    const getRootBBox = (el) => {
      try {
        const b = el.getBBox();
        const p1 = toRootPoint(el, b.x, b.y);
        const p2 = toRootPoint(el, b.x + b.width, b.y + b.height);
        return {
          x: Math.min(p1.x, p2.x),
          y: Math.min(p1.y, p2.y),
          width: Math.abs(p2.x - p1.x),
          height: Math.abs(p2.y - p1.y),
        };
      } catch {
        return null;
      }
    };

    // Collect native leader-line segments (start & end points in root SVG coords)
    const leaderSegments = [];
    const numRe = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
    svgEl.querySelectorAll("line, polyline, path").forEach((el) => {
      if (el.closest("defs, clipPath, mask, .diagram-added-labels, .diagram-injected-label")) return;
      const tag = el.tagName.toLowerCase();
      let pStart = null;
      let pEnd = null;
      if (tag === "line") {
        pStart = toRootPoint(el, parseFloat(el.getAttribute("x1") || "0"), parseFloat(el.getAttribute("y1") || "0"));
        pEnd = toRootPoint(el, parseFloat(el.getAttribute("x2") || "0"), parseFloat(el.getAttribute("y2") || "0"));
      } else if (tag === "polyline") {
        const nums = (el.getAttribute("points") || "").match(numRe)?.map(Number) || [];
        if (nums.length >= 4) {
          pStart = toRootPoint(el, nums[0], nums[1]);
          pEnd = toRootPoint(el, nums[nums.length - 2], nums[nums.length - 1]);
        }
      } else if (tag === "path") {
        const d = (el.getAttribute("d") || "").trim();
        if (/[Zz]\s*$/.test(d)) return; // closed shapes are parts, not open pointer lines
        const fill = (el.getAttribute("fill") || "").trim().toLowerCase();
        const compFill = window.getComputedStyle(el).fill;
        const isUnfilled =
          !fill || fill === "none" || fill === "transparent" || compFill === "none" || compFill === "rgba(0, 0, 0, 0)";
        if (!isUnfilled) return;
        const box = getRootBBox(el);
        if (!box) return;
        const len = Math.hypot(box.width, box.height);
        if (len < diagScale * 0.015 || len > diagScale * 0.55) return;
        const tokens = d.match(/[MmLlHhVvCcSsQqTtAa]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
        let cx = 0;
        let cy = 0;
        let first = null;
        let cmd = "";
        for (let i = 0; i < tokens.length; ) {
          const t = tokens[i];
          if (/^[A-Za-z]$/.test(t)) {
            cmd = t;
            i += 1;
            continue;
          }
          const read = () => Number(tokens[i++]);
          if (cmd === "M" || cmd === "L" || cmd === "T") {
            cx = read();
            cy = read();
          } else if (cmd === "m" || cmd === "l" || cmd === "t") {
            cx += read();
            cy += read();
          } else if (cmd === "H") {
            cx = read();
          } else if (cmd === "h") {
            cx += read();
          } else if (cmd === "V") {
            cy = read();
          } else if (cmd === "v") {
            cy += read();
          } else if (cmd === "C") {
            read(); read(); read(); read(); cx = read(); cy = read();
          } else if (cmd === "c") {
            const dx1 = read(); const dy1 = read(); const dx2 = read(); const dy2 = read();
            void dx1; void dy1; void dx2; void dy2;
            cx += read(); cy += read();
          } else if (cmd === "Q" || cmd === "S") {
            read(); read(); cx = read(); cy = read();
          } else if (cmd === "q" || cmd === "s") {
            read(); read(); cx += read(); cy += read();
          } else if (cmd === "A") {
            read(); read(); read(); read(); read(); cx = read(); cy = read();
          } else if (cmd === "a") {
            read(); read(); read(); read(); read(); cx += read(); cy += read();
          } else {
            break;
          }
          if (!first) first = { x: cx, y: cy };
          if (cmd === "M") cmd = "L";
          if (cmd === "m") cmd = "l";
        }
        if (first) {
          pStart = toRootPoint(el, first.x, first.y);
          pEnd = toRootPoint(el, cx, cy);
        }
      }
      if (pStart && pEnd) {
        const segLen = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);
        if (segLen >= diagScale * 0.012 && segLen <= diagScale * 0.55) {
          leaderSegments.push({ pStart, pEnd });
        }
      }
    });

    const distToBox = (pt, box) => {
      const dx = Math.max(box.x - pt.x, 0, pt.x - (box.x + box.width));
      const dy = Math.max(box.y - pt.y, 0, pt.y - (box.y + box.height));
      return Math.hypot(dx, dy);
    };

    // Determine (anchorX, anchorY) for each labelled group
    svgEl.querySelectorAll(".diagram-injected-label[data-part]").forEach((groupEl) => {
      const idx = Number(groupEl.getAttribute("data-part"));
      if (Number.isNaN(idx) || partAnchorsRef.current.has(idx)) return;

      const anchorCircle = groupEl.querySelector("circle.diagram-label-anchor");
      if (anchorCircle) {
        partAnchorsRef.current.set(idx, {
          x: parseFloat(anchorCircle.getAttribute("cx") || "0"),
          y: parseFloat(anchorCircle.getAttribute("cy") || "0"),
        });
        return;
      }

      // Native Espresso <text>: trace any nearby leader line to its tip on the part!
      const textEl = groupEl.querySelector("text");
      const tBox = textEl ? getRootBBox(textEl) : getRootBBox(groupEl);
      if (!tBox) return;

      const maxNear = diagScale * 0.045;
      let bestDist = maxNear;
      let bestTip = null;
      for (const seg of leaderSegments) {
        const d1 = distToBox(seg.pStart, tBox);
        const d2 = distToBox(seg.pEnd, tBox);
        if (d1 < bestDist && d2 > d1 + diagScale * 0.01) {
          bestDist = d1;
          bestTip = seg.pEnd;
        } else if (d2 < bestDist && d1 > d2 + diagScale * 0.01) {
          bestDist = d2;
          bestTip = seg.pStart;
        }
      }

      partAnchorsRef.current.set(
        idx,
        bestTip || { x: tBox.x + tBox.width / 2, y: tBox.y + tBox.height / 2 }
      );
    });

    // Hit-test each part's (anchorX, anchorY) to bind the underlying drawable shape
    const isBackgroundFill = (el) => {
      const attrFill = (el.getAttribute("fill") || "").trim().toLowerCase();
      const compFill = (window.getComputedStyle(el).fill || "").trim().toLowerCase();
      const f = attrFill || compFill;
      return (
        !f ||
        f === "none" ||
        f === "transparent" ||
        f === "#fff" ||
        f === "#ffffff" ||
        f === "white" ||
        f === "rgb(255, 255, 255)" ||
        f === "rgba(0, 0, 0, 0)"
      );
    };

    const overlayGroups = Array.from(svgEl.querySelectorAll(".diagram-injected-label, .diagram-added-labels"));
    overlayGroups.forEach((g) => {
      g.style.pointerEvents = "none";
    });

    const shapeToParts = new Map();
    const currentScreenCTM = svgEl.getScreenCTM();
    if (currentScreenCTM) {
      partAnchorsRef.current.forEach((anchor, partIdx) => {
        const pt = svgEl.createSVGPoint();
        pt.x = anchor.x;
        pt.y = anchor.y;
        const clientPt = pt.matrixTransform(currentScreenCTM);
        const stack = document.elementsFromPoint(clientPt.x, clientPt.y);

        let chosen = null;
        for (const el of stack) {
          if (!svgEl.contains(el) || el === svgEl) continue;
          const tag = el.tagName?.toLowerCase();
          if (!["path", "polygon", "ellipse", "circle", "rect"].includes(tag)) continue;
          if (el.closest("defs, clipPath, mask, .diagram-added-labels, .diagram-injected-label")) continue;
          const box = getRootBBox(el);
          if (!box) continue;
          const area = box.width * box.height;
          if (area < canvasArea * 0.0008 || area > canvasArea * 0.78) continue;
          if (isBackgroundFill(el)) continue;
          chosen = el;
          break;
        }

        if (chosen) {
          if (!shapeToParts.has(chosen)) shapeToParts.set(chosen, new Set());
          shapeToParts.get(chosen).add(partIdx);
        }
      });
    }

    overlayGroups.forEach((g) => {
      g.style.pointerEvents = "";
    });

    shapeToParts.forEach((partSet, shapeEl) => {
      if (partSet.size === 1) {
        const [onlyIdx] = Array.from(partSet);
        shapeEl.setAttribute("data-part-shape", String(onlyIdx));
      } else {
        shapeEl.setAttribute("data-shared-part-shape", "true");
      }
    });
  }, [diagram.svg]);

  // Sync active highlight on both the label pill AND the visual SVG part/spotlight
  useEffect(() => {
    const root = svgHostRef.current;
    if (!root) return;
    const svgEl = root.querySelector("svg");
    if (!svgEl) return;

    svgEl.querySelectorAll(".diagram-part-spotlight").forEach((n) => n.remove());

    root.querySelectorAll("[data-part]").forEach((node) => {
      const idx = Number(node.getAttribute("data-part"));
      if (selectedPartIndex !== null && idx === selectedPartIndex) {
        node.setAttribute("data-part-active", "true");
      } else {
        node.removeAttribute("data-part-active");
      }
    });

    let hasUniqueActiveShape = false;
    svgEl.querySelectorAll("[data-part-shape]").forEach((shapeEl) => {
      const idx = Number(shapeEl.getAttribute("data-part-shape"));
      if (selectedPartIndex !== null && idx === selectedPartIndex) {
        shapeEl.setAttribute("data-part-shape-active", "true");
        hasUniqueActiveShape = true;
      } else {
        shapeEl.removeAttribute("data-part-shape-active");
      }
    });

    if (selectedPartIndex === null) {
      svgEl.removeAttribute("data-has-selection");
      svgEl.removeAttribute("data-selection-mode");
      return;
    }

    svgEl.setAttribute("data-has-selection", "true");
    svgEl.setAttribute("data-selection-mode", hasUniqueActiveShape ? "shape" : "spotlight");

    // Add a luminous focal spotlight ring right at the selected part's coordinates on the image
    const anchor = partAnchorsRef.current.get(selectedPartIndex);
    if (anchor) {
      const svgNS = "http://www.w3.org/2000/svg";
      const vb = svgEl.viewBox?.baseVal;
      const vw = vb && vb.width > 0 ? vb.width : 800;
      const vh = vb && vb.height > 0 ? vb.height : 600;
      const unit = Math.max(vw, vh) / 800;
      const haloR = (hasUniqueActiveShape ? 28 : 54) * unit;
      const ringR = (hasUniqueActiveShape ? 10 : 16) * unit;

      const spotGroup = document.createElementNS(svgNS, "g");
      spotGroup.setAttribute("class", "diagram-part-spotlight");
      spotGroup.setAttribute("pointer-events", "none");

      const gradId = "diagram-active-part-glow";
      if (!svgEl.querySelector(`#${gradId}`)) {
        let defs = svgEl.querySelector("defs");
        if (!defs) {
          defs = document.createElementNS(svgNS, "defs");
          svgEl.insertBefore(defs, svgEl.firstChild);
        }
        const grad = document.createElementNS(svgNS, "radialGradient");
        grad.setAttribute("id", gradId);
        const s1 = document.createElementNS(svgNS, "stop");
        s1.setAttribute("offset", "0%");
        s1.setAttribute("stop-color", "#4338ca");
        s1.setAttribute("stop-opacity", "0.38");
        const s2 = document.createElementNS(svgNS, "stop");
        s2.setAttribute("offset", "65%");
        s2.setAttribute("stop-color", "#6063ee");
        s2.setAttribute("stop-opacity", "0.14");
        const s3 = document.createElementNS(svgNS, "stop");
        s3.setAttribute("offset", "100%");
        s3.setAttribute("stop-color", "#4338ca");
        s3.setAttribute("stop-opacity", "0");
        grad.appendChild(s1);
        grad.appendChild(s2);
        grad.appendChild(s3);
        defs.appendChild(grad);
      }

      const halo = document.createElementNS(svgNS, "circle");
      halo.setAttribute("cx", String(anchor.x));
      halo.setAttribute("cy", String(anchor.y));
      halo.setAttribute("r", String(haloR));
      halo.setAttribute("fill", `url(#${gradId})`);

      const ring = document.createElementNS(svgNS, "circle");
      ring.setAttribute("cx", String(anchor.x));
      ring.setAttribute("cy", String(anchor.y));
      ring.setAttribute("r", String(ringR));
      ring.setAttribute("fill", "none");
      ring.setAttribute("stroke", "#4338ca");
      ring.setAttribute("stroke-width", String(2.4 * unit));
      ring.setAttribute("stroke-dasharray", `${4 * unit} ${3 * unit}`);

      const dot = document.createElementNS(svgNS, "circle");
      dot.setAttribute("cx", String(anchor.x));
      dot.setAttribute("cy", String(anchor.y));
      dot.setAttribute("r", String(4.2 * unit));
      dot.setAttribute("fill", "#4338ca");
      dot.setAttribute("stroke", "#ffffff");
      dot.setAttribute("stroke-width", String(1.8 * unit));

      spotGroup.appendChild(halo);
      spotGroup.appendChild(ring);
      spotGroup.appendChild(dot);

      // Insert spotlight right before added labels so label pills always stay crisp on top
      const addedLabels = svgEl.querySelector(".diagram-added-labels");
      if (addedLabels && addedLabels.parentNode === svgEl) {
        svgEl.insertBefore(spotGroup, addedLabels);
      } else {
        svgEl.appendChild(spotGroup);
      }
    }
  }, [diagram.svg, selectedPartIndex]);

  // Global Cmd/Ctrl+K focuses search; Left/Right arrows step through diagram parts
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || diagram.parts.length === 0 || quizMode) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        const next =
          selectedPartIndex === null ? 0 : (selectedPartIndex + 1) % diagram.parts.length;
        onSelectPart(next);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const prev =
          selectedPartIndex === null
            ? diagram.parts.length - 1
            : (selectedPartIndex - 1 + diagram.parts.length) % diagram.parts.length;
        onSelectPart(prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [diagram.parts.length, selectedPartIndex, onSelectPart, quizMode]);

  const startQuiz = () => {
    if (diagram.parts.length === 0) return;
    onSelectPart(null);
    setWhatIfResult(null);
    setQuizOrder(shuffleIndices(diagram.parts.length));
    setQuizStep(0);
    setQuizSolved([]);
    setQuizFirstTryCount(0);
    setQuizMissedCurrent(false);
    setQuizShowClue(false);
    setQuizFeedback(null);
    setWrongFlashIdx(null);
    setQuizMode(true);
  };

  const exitQuiz = () => {
    setQuizMode(false);
    setQuizSolved([]);
    setQuizFeedback(null);
    setWrongFlashIdx(null);
    onSelectPart(null);
  };

  const quizFinished = quizMode && quizOrder.length > 0 && quizStep >= quizOrder.length;
  const currentQuizTargetIdx =
    quizMode && !quizFinished && quizOrder[quizStep] !== undefined ? quizOrder[quizStep] : null;
  const currentQuizPart =
    currentQuizTargetIdx !== null ? diagram.parts[currentQuizTargetIdx] : null;

  const handleQuizGuess = (guessedIdx) => {
    if (!quizMode || quizFinished || currentQuizTargetIdx === null) return;
    if (quizSolved.includes(guessedIdx)) return;

    if (guessedIdx === currentQuizTargetIdx) {
      if (!quizMissedCurrent) {
        setQuizFirstTryCount((c) => c + 1);
      }
      const nextSolved = [...quizSolved, guessedIdx];
      setQuizSolved(nextSolved);
      setWrongFlashIdx(null);
      onSelectPart(guessedIdx);
      const isLast = quizStep + 1 >= quizOrder.length;
      setQuizFeedback({
        type: "correct",
        message: isLast
          ? `Spot on! You found ${diagram.parts[guessedIdx].label}.`
          : `Correct! That's ${diagram.parts[guessedIdx].label}.`,
      });
      setTimeout(() => {
        setQuizStep((s) => s + 1);
        setQuizMissedCurrent(false);
        setQuizShowClue(false);
        setQuizFeedback(null);
        if (isLast) {
          onSelectPart(null);
        } else {
          onSelectPart(null);
        }
      }, 750);
    } else {
      setQuizMissedCurrent(true);
      setWrongFlashIdx(guessedIdx);
      if (wrongTimerRef.current) clearTimeout(wrongTimerRef.current);
      wrongTimerRef.current = setTimeout(() => setWrongFlashIdx(null), 650);
      setQuizFeedback({
        type: "wrong",
        message: `Not quite — that's Pin #${guessedIdx + 1}. Try clicking another spot!`,
      });
    }
  };

  const handleRevealQuizAnswer = () => {
    if (!quizMode || quizFinished || currentQuizTargetIdx === null) return;
    setQuizMissedCurrent(true);
    setQuizSolved((prev) =>
      prev.includes(currentQuizTargetIdx) ? prev : [...prev, currentQuizTargetIdx]
    );
    onSelectPart(currentQuizTargetIdx);
    setQuizFeedback({
      type: "revealed",
      message: `Highlighted ${diagram.parts[currentQuizTargetIdx].label} on the diagram.`,
    });
  };

  const handleNextAfterReveal = () => {
    setQuizStep((s) => s + 1);
    setQuizMissedCurrent(false);
    setQuizShowClue(false);
    setQuizFeedback(null);
    onSelectPart(null);
  };

  // Mask unsolved SVG labels & native tooltips while Blind-Label Quiz Mode is active
  useEffect(() => {
    const root = svgHostRef.current;
    if (!root) return;
    const svgEl = root.querySelector("svg");
    if (!svgEl) return;

    const refitNativePill = (groupEl, textEl) => {
      if (!groupEl.classList.contains("diagram-native-group")) return;
      const rect = groupEl.querySelector("rect.diagram-label-pill");
      if (!rect) return;
      try {
        const box = textEl.getBBox();
        if (box.width <= 0 || box.height <= 0) return;
        const padX = Math.max(6, box.height * 0.45);
        const padY = Math.max(3, box.height * 0.22);
        rect.setAttribute("x", String(box.x - padX));
        rect.setAttribute("y", String(box.y - padY));
        rect.setAttribute("width", String(box.width + padX * 2));
        rect.setAttribute("height", String(box.height + padY * 2));
      } catch {
        // Ignore detached SVG nodes
      }
    };

    // Hide/restore SVG <title> tooltips so hover doesn't spoil masked answers
    svgEl.querySelectorAll("title").forEach((titleEl) => {
      if (quizMode) {
        if (titleEl.dataset.origTitle === undefined) {
          titleEl.dataset.origTitle = titleEl.textContent || "";
        }
        titleEl.textContent = "";
      } else if (titleEl.dataset.origTitle !== undefined) {
        titleEl.textContent = titleEl.dataset.origTitle;
      }
    });

    const solvedSet = new Set(quizSolved);
    svgEl.querySelectorAll(".diagram-injected-label[data-part]").forEach((groupEl) => {
      const idx = Number(groupEl.getAttribute("data-part"));
      const textEl = groupEl.querySelector("text");
      if (!textEl || Number.isNaN(idx)) return;

      if (textEl.dataset.origHtml === undefined) {
        textEl.dataset.origHtml = textEl.innerHTML;
      }

      groupEl.removeAttribute("data-quiz-masked");
      groupEl.removeAttribute("data-quiz-solved");
      groupEl.removeAttribute("data-quiz-wrong");

      if (!quizMode) {
        if (textEl.innerHTML !== textEl.dataset.origHtml) {
          textEl.innerHTML = textEl.dataset.origHtml;
          refitNativePill(groupEl, textEl);
        }
        return;
      }

      if (solvedSet.has(idx)) {
        textEl.innerHTML = textEl.dataset.origHtml;
        refitNativePill(groupEl, textEl);
        groupEl.setAttribute("data-quiz-solved", "true");
      } else {
        textEl.textContent = `? #${idx + 1}`;
        refitNativePill(groupEl, textEl);
        groupEl.setAttribute("data-quiz-masked", "true");
        if (wrongFlashIdx === idx) {
          groupEl.setAttribute("data-quiz-wrong", "true");
        }
      }
    });

    svgEl.querySelectorAll("[data-part-shape]").forEach((shapeEl) => {
      const idx = Number(shapeEl.getAttribute("data-part-shape"));
      if (quizMode && wrongFlashIdx === idx) {
        shapeEl.setAttribute("data-quiz-wrong-shape", "true");
      } else {
        shapeEl.removeAttribute("data-quiz-wrong-shape");
      }
    });
  }, [diagram.svg, quizMode, quizSolved, wrongFlashIdx]);

  const resolveClickedPartIndex = (e) => {
    // 1. Direct click on a label pill or leader line
    const labelEl = e.target.closest("[data-part]");
    if (labelEl) {
      const idx = Number(labelEl.dataset.part);
      return !Number.isNaN(idx) && diagram.parts[idx] ? idx : null;
    }

    // 2. Direct click on a uniquely mapped visual SVG shape
    const shapeEl = e.target.closest("[data-part-shape]");
    if (shapeEl) {
      const idx = Number(shapeEl.getAttribute("data-part-shape"));
      return !Number.isNaN(idx) && diagram.parts[idx] ? idx : null;
    }

    // 3. Click inside a shared/untagged artwork shape: snap to nearest part anchor inside radius
    const svgEl = svgHostRef.current?.querySelector("svg");
    if (!svgEl || partAnchorsRef.current.size === 0) return null;
    const tag = e.target.tagName?.toLowerCase();
    if (!tag || tag === "svg" || tag === "div") return null;

    const ctm = svgEl.getScreenCTM();
    if (!ctm) return null;
    try {
      const pt = svgEl.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      const vb = svgEl.viewBox?.baseVal;
      const maxRadius = Math.hypot(vb?.width || 800, vb?.height || 600) * 0.22;

      let bestIdx = null;
      let bestDist = maxRadius;
      partAnchorsRef.current.forEach((anchor, idx) => {
        const d = Math.hypot(anchor.x - svgPt.x, anchor.y - svgPt.y);
        if (d < bestDist && diagram.parts[idx]) {
          bestDist = d;
          bestIdx = idx;
        }
      });
      return bestIdx;
    } catch {
      return null;
    }
  };

  // Click on any label OR visual part of the diagram selects & highlights (or answers Quiz Mode)
  const handleSvgClick = (e) => {
    const idx = resolveClickedPartIndex(e);
    if (idx === null) return;
    if (quizMode && !quizFinished) {
      handleQuizGuess(idx);
      return;
    }
    onSelectPart(idx);
  };

  const handleSvgDoubleClick = (e) => {
    if (quizMode) return;
    const idx = resolveClickedPartIndex(e);
    if (idx === null) return;
    const part = diagram.parts[idx];
    if (part?.dive_deeper) {
      onExplore(part.dive_deeper.topic, part.dive_deeper.parent_path);
    }
  };

  const handleSvgKeyDown = (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const el = e.target.closest("[data-part]");
    if (!el) return;
    e.preventDefault();
    const idx = Number(el.dataset.part);
    if (!Number.isNaN(idx) && diagram.parts[idx]) {
      if (quizMode && !quizFinished) {
        handleQuizGuess(idx);
      } else {
        onSelectPart(idx);
      }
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

  const handleWhatIf = async () => {
    if (!selectedPart || whatIfLoading) return;
    const wKey = `${diagram.path.join(" > ").toLowerCase()}::${selectedPart.label.toLowerCase()}`;
    if (whatIfCacheRef.current.has(wKey)) {
      setWhatIfResult(whatIfCacheRef.current.get(wKey));
      setWhatIfError("");
      return;
    }
    setWhatIfLoading(true);
    setWhatIfError("");
    try {
      const otherLabels = diagram.parts
        .filter((p) => p.index !== selectedPart.index)
        .map((p) => p.label);
      const data = await fetchWhatIf(selectedPart.label, diagram.path, otherLabels);
      whatIfCacheRef.current.set(wKey, data);
      setWhatIfResult(data);
    } catch (err) {
      setWhatIfError(err instanceof Error ? err.message : "Failed to simulate part failure.");
    } finally {
      setWhatIfLoading(false);
    }
  };

  // Highlight affected downstream parts on the existing SVG when a What-If simulation is open
  useEffect(() => {
    const root = svgHostRef.current;
    if (!root) return;
    root.querySelectorAll("[data-part-affected]").forEach((el) => el.removeAttribute("data-part-affected"));
    root
      .querySelectorAll("[data-part-shape-affected]")
      .forEach((el) => el.removeAttribute("data-part-shape-affected"));

    if (!whatIfResult || !Array.isArray(whatIfResult.effects)) return;
    const affectedNorms = new Set(
      whatIfResult.effects
        .flatMap((ef) => [ef.matched_part, ef.target])
        .filter(Boolean)
        .map((s) => s.trim().toLowerCase())
    );
    const affectedIndexes = new Set(
      diagram.parts
        .filter((p) => p.index !== selectedPartIndex && affectedNorms.has(p.label.trim().toLowerCase()))
        .map((p) => p.index)
    );
    if (affectedIndexes.size === 0) return;

    root.querySelectorAll("[data-part]").forEach((node) => {
      const idx = Number(node.getAttribute("data-part"));
      if (affectedIndexes.has(idx)) {
        node.setAttribute("data-part-affected", "true");
      }
    });
    root.querySelectorAll("[data-part-shape]").forEach((shapeEl) => {
      const idx = Number(shapeEl.getAttribute("data-part-shape"));
      if (affectedIndexes.has(idx)) {
        shapeEl.setAttribute("data-part-shape-affected", "true");
      }
    });
  }, [whatIfResult, diagram.parts, selectedPartIndex]);

  const partValidSources = (selectedPart?.sources || []).filter((s) => isSafeHttpUrl(s.url));
  const topicValidSources = (diagram.sources || []).filter((s) => isSafeHttpUrl(s.url));
  const displayedSources = selectedPart
    ? partValidSources.length > 0
      ? partValidSources
      : topicValidSources
    : topicValidSources;
  const usingFallbackTopicSources =
    Boolean(selectedPart) && partValidSources.length === 0 && topicValidSources.length > 0;

  const totalParts = diagram.parts.length;
  const sliderIndex = selectedPartIndex !== null ? selectedPartIndex : 0;
  const sliderPct =
    totalParts > 1 ? Math.round((sliderIndex / (totalParts - 1)) * 100) : 100;

  const stepPart = (delta) => {
    if (totalParts === 0) return;
    if (selectedPartIndex === null) {
      onSelectPart(delta >= 0 ? 0 : totalParts - 1);
      return;
    }
    onSelectPart((selectedPartIndex + delta + totalParts) % totalParts);
  };

  return (
    <div className="flex flex-col w-full">
      {/* Top Sub-bar: Breadcrumbs + Persistent Closable Layer Tabs + New Topic Search */}
      <section className="w-full bg-surface-container-lowest shadow-sm border-b border-outline-variant/25 px-margin-sm sm:px-margin py-space-sm flex flex-col gap-space-sm">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-space-md">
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

          <div className="flex items-center gap-space-sm w-full md:w-auto">
            <form onSubmit={handleSubSearch} className="relative flex-1 md:w-64">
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
            </form>
            <button
              type="button"
              onClick={onToggleSave}
              title="Save layers to Study Deck"
              className="h-10 px-space-md rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface flex items-center gap-1.5 font-label-md text-label-md transition-colors shadow-sm flex-shrink-0"
            >
              <span className="material-symbols-outlined text-[18px] text-primary">
                {isSaved ? "bookmark_added" : "bookmark_add"}
              </span>
              <span className="hidden sm:inline">{isSaved ? "Save Layers…" : "Save to Deck"}</span>
            </button>
          </div>
        </div>

        {/* Persistent Layer Tabs: keep every explored depth accessible with an × close button */}
        {openLayers && openLayers.length > 0 && (
          <div
            role="tablist"
            aria-label="Open diagram layers"
            className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-outline-variant/20"
          >
            <span className="font-label-sm text-label-sm uppercase tracking-wider text-outline mr-1 flex-shrink-0">
              Layers
            </span>
            {openLayers.map((entry) => {
              const isActive = entry.key === activeLayerKey;
              const depth = entry.diagram.path.length;
              return (
                <div
                  key={entry.key}
                  role="tab"
                  aria-selected={isActive}
                  title={entry.diagram.path.join(" › ")}
                  className={`group inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full font-label-md text-label-md flex-shrink-0 transition-all ${
                    isActive
                      ? "bg-primary-container text-on-primary shadow-sm"
                      : "bg-surface-container-low hover:bg-surface-container text-on-surface"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectLayer(entry.key)}
                    className="inline-flex items-center gap-1.5 max-w-[190px] text-left focus:outline-none"
                  >
                    <span
                      className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full ${
                        isActive
                          ? "bg-on-primary/20 text-on-primary"
                          : "bg-surface-container-high text-primary"
                      }`}
                    >
                      L{depth}
                    </span>
                    <span className="truncate">{entry.diagram.topic}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Close ${entry.diagram.topic} layer`}
                    title={`Close ${entry.diagram.topic}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseLayer(entry.key);
                    }}
                    className={`w-5 h-5 rounded-full flex items-center justify-center transition-colors ${
                      isActive
                        ? "text-on-primary/80 hover:bg-on-primary/20 hover:text-on-primary"
                        : "text-outline hover:bg-surface-container-high hover:text-on-surface"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[14px]">close</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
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

              {/* Top Canvas Status Pill + Quiz Mode Toggle */}
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-space-sm">
                <div className="inline-flex items-center gap-space-xs bg-surface-container/90 backdrop-blur-md px-space-md py-space-xs rounded-full shadow-sm text-on-surface font-label-sm text-label-sm">
                  <span className="text-base leading-none">{quizMode ? "🎯" : "💡"}</span>
                  <span>
                    {quizMode
                      ? "Blind-Label Quiz: click the matching [ ? ] pin or part on the diagram"
                      : "Click any part or label to inspect details, or double-click to dive deeper"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={quizMode ? exitQuiz : startQuiz}
                    className={`inline-flex items-center gap-1.5 px-space-md py-1 rounded-full font-label-sm text-label-sm shadow-sm transition-all ${
                      quizMode
                        ? "bg-primary-container text-on-primary ring-2 ring-primary-fixed"
                        : "bg-surface-container-lowest hover:bg-primary-fixed text-primary border border-primary-container/25"
                    }`}
                  >
                    <span className="material-symbols-outlined text-[14px]">
                      {quizMode ? "close" : "quiz"}
                    </span>
                    <span>{quizMode ? "Exit Quiz" : "Quiz Mode"}</span>
                  </button>
                  <div className="inline-flex items-center gap-1.5 px-space-md py-1 rounded-full bg-surface-container-low text-primary font-label-sm text-label-sm shadow-sm">
                    <span className="material-symbols-outlined text-[14px]">layers</span>
                    <span>Depth {diagram.path.length}</span>
                  </div>
                </div>
              </div>

              {/* Injected Sanitized SVG Stage */}
              <div className="relative z-10 flex-1 w-full flex items-center justify-center overflow-auto py-space-md">
                <div
                  ref={svgHostRef}
                  onClick={handleSvgClick}
                  onDoubleClick={handleSvgDoubleClick}
                  onKeyDown={handleSvgKeyDown}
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
          </section>

          {/* Right 4 Columns: Inspector Panel (Quiz Mode OR Part Slider + About / Sources + Dive deeper) */}
          <aside
            aria-label="Component Details Inspector"
            className="lg:col-span-4 flex flex-col gap-space-md"
          >
            <div className="w-full bg-surface-container-lowest rounded-2xl shadow-md border border-outline-variant/25 p-space-lg flex flex-col gap-space-lg">
              {quizMode ? (
                quizFinished ? (
                  /* Quiz Completion Summary */
                  <div className="flex flex-col items-center text-center gap-space-md py-space-md">
                    <div className="w-16 h-16 rounded-full bg-tertiary-fixed/60 text-tertiary flex items-center justify-center shadow-sm">
                      <span className="material-symbols-outlined text-[34px]">emoji_events</span>
                    </div>
                    <div>
                      <span className="font-label-sm text-label-sm uppercase tracking-wider text-tertiary font-semibold">
                        Quiz Complete
                      </span>
                      <h2 className="font-headline-md text-headline-md text-on-surface font-bold mt-0.5">
                        {quizFirstTryCount} / {quizOrder.length} First-Try!
                      </h2>
                      <p className="font-body-md text-body-md text-on-surface-variant mt-1">
                        {quizFirstTryCount === quizOrder.length
                          ? `Perfect score on ${diagram.title}! Every label is now unlocked on the diagram.`
                          : `You identified all ${quizOrder.length} parts of ${diagram.title} (${Math.round(
                              (quizFirstTryCount / Math.max(1, quizOrder.length)) * 100
                            )}% first-try accuracy).`}
                      </p>
                    </div>

                    <div className="w-full flex flex-col gap-space-xs pt-space-xs">
                      <button
                        type="button"
                        onClick={startQuiz}
                        className="w-full h-11 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-label-md text-label-md font-semibold flex items-center justify-center gap-2 shadow-sm transition-all"
                      >
                        <span className="material-symbols-outlined text-[18px]">replay</span>
                        <span>Shuffle &amp; Play Again</span>
                      </button>
                      <button
                        type="button"
                        onClick={exitQuiz}
                        className="w-full h-10 rounded-xl bg-surface-container-low hover:bg-surface-container text-on-surface font-label-md text-label-md transition-colors"
                      >
                        Back to Inspector
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Active Blind-Label Quiz Prompt */
                  <div className="flex flex-col gap-space-md">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
                        Question {quizStep + 1} of {quizOrder.length}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant font-label-sm text-label-sm">
                        Score: {quizFirstTryCount} / {quizStep}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div className="w-full h-1.5 bg-surface-container rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary-container rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.round((quizSolved.length / Math.max(1, quizOrder.length)) * 100)}%`,
                        }}
                      />
                    </div>

                    <div className="rounded-2xl bg-surface-container-low p-space-md border border-primary-container/20 flex flex-col gap-1.5">
                      <span className="font-label-sm text-label-sm uppercase tracking-wider text-outline">
                        Locate this part on the diagram
                      </span>
                      <h2 className="font-headline-md text-headline-md text-primary font-bold tracking-tight">
                        {currentQuizPart?.label}
                      </h2>
                      <p className="font-body-sm text-body-sm text-on-surface-variant">
                        Click either its masked <strong>? #</strong> pill or the part directly on the SVG.
                      </p>
                    </div>

                    {/* Optional redacted study clue */}
                    {quizShowClue && currentQuizPart ? (
                      <div className="rounded-xl bg-surface-container-high/45 p-space-md flex flex-col gap-1">
                        <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
                          Function Clue
                        </span>
                        {currentQuizPart.description ? (
                          <p className="font-body-sm text-body-sm text-on-surface leading-relaxed">
                            {redactLabelInText(currentQuizPart.description, currentQuizPart.label)}
                          </p>
                        ) : (
                          <p className="font-body-sm text-body-sm text-outline animate-pulse">
                            Loading clue for this structure…
                          </p>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setQuizShowClue(true);
                          if (currentQuizPart?.lazy && !currentQuizPart.description) {
                            onHydratePart?.(currentQuizPart.index);
                          }
                        }}
                        className="self-start inline-flex items-center gap-1.5 text-primary hover:underline font-label-md text-label-md"
                      >
                        <span className="material-symbols-outlined text-[16px]">lightbulb</span>
                        <span>Need a function clue?</span>
                      </button>
                    )}

                    {/* Feedback banner */}
                    {quizFeedback && (
                      <div
                        className={`rounded-xl px-space-md py-space-sm font-body-sm text-body-sm flex items-center gap-2 ${
                          quizFeedback.type === "correct"
                            ? "bg-tertiary-fixed/50 text-on-tertiary-fixed border border-tertiary/30"
                            : quizFeedback.type === "wrong"
                              ? "bg-error-container text-on-error-container"
                              : "bg-surface-container text-on-surface"
                        }`}
                      >
                        <span className="material-symbols-outlined text-[18px]">
                          {quizFeedback.type === "correct"
                            ? "check_circle"
                            : quizFeedback.type === "wrong"
                              ? "cancel"
                              : "visibility"}
                        </span>
                        <span>{quizFeedback.message}</span>
                      </div>
                    )}

                    {/* Reveal / Next actions */}
                    <div className="flex items-center justify-between gap-space-sm pt-space-xs border-t border-outline-variant/25">
                      {quizFeedback?.type === "revealed" ? (
                        <button
                          type="button"
                          onClick={handleNextAfterReveal}
                          className="w-full h-10 rounded-xl bg-primary-container hover:bg-primary text-on-primary font-label-md text-label-md font-semibold flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <span>
                            {quizStep + 1 >= quizOrder.length ? "See Final Score" : "Next Part"}
                          </span>
                          <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={handleRevealQuizAnswer}
                            className="px-space-md py-2 rounded-lg bg-surface-container-low hover:bg-surface-container text-on-surface-variant font-label-sm text-label-sm transition-colors"
                          >
                            Reveal answer
                          </button>
                          <button
                            type="button"
                            onClick={exitQuiz}
                            className="px-space-md py-2 rounded-lg text-outline hover:text-on-surface font-label-sm text-label-sm transition-colors"
                          >
                            Exit quiz
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )
              ) : (
                <>
              {/* Persistent Part Switcher Slider */}
              {totalParts > 0 && (
                <div className="flex flex-col gap-2 bg-surface-container-low/80 rounded-xl px-space-md py-space-sm border border-outline-variant/25">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-label-sm text-label-sm uppercase tracking-wider text-primary font-semibold">
                      {selectedPart
                        ? `Part ${selectedPart.index + 1} of ${totalParts}`
                        : `Browse ${totalParts} Parts`}
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant truncate">
                      {selectedPart ? selectedPart.label : "Drag or use ‹ ›"}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="Previous part"
                      title="Previous part (←)"
                      onClick={() => stepPart(-1)}
                      className="w-7 h-7 rounded-lg bg-surface-container-lowest hover:bg-primary-container text-on-surface hover:text-on-primary shadow-sm flex items-center justify-center transition-colors flex-shrink-0"
                    >
                      <span className="material-symbols-outlined text-[16px]">chevron_left</span>
                    </button>

                    <input
                      type="range"
                      aria-label="Switch diagram part"
                      min={0}
                      max={Math.max(0, totalParts - 1)}
                      step={1}
                      value={sliderIndex}
                      onChange={(e) => onSelectPart(Number(e.target.value))}
                      style={{
                        background: `linear-gradient(to right, #4338ca 0%, #4338ca ${sliderPct}%, #d3e4fe ${sliderPct}%, #d3e4fe 100%)`,
                      }}
                      className="part-range-slider flex-1 h-2 rounded-full appearance-none cursor-pointer focus:outline-none"
                    />

                    <button
                      type="button"
                      aria-label="Next part"
                      title="Next part (→)"
                      onClick={() => stepPart(1)}
                      className="w-7 h-7 rounded-lg bg-surface-container-lowest hover:bg-primary-container text-on-surface hover:text-on-primary shadow-sm flex items-center justify-center transition-colors flex-shrink-0"
                    >
                      <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                    </button>
                  </div>

                  {/* Clickable step dots for instant jump */}
                  <div className="flex items-center justify-between px-8 pt-0.5">
                    {diagram.parts.map((p) => {
                      const activeDot = selectedPartIndex === p.index;
                      return (
                        <button
                          key={p.index}
                          type="button"
                          title={`${p.index + 1}. ${p.label}`}
                          aria-label={`Select ${p.label}`}
                          onClick={() => onSelectPart(p.index)}
                          className={`rounded-full transition-all ${
                            activeDot
                              ? "w-2.5 h-2.5 bg-primary-container ring-2 ring-primary-fixed"
                              : "w-1.5 h-1.5 bg-outline/45 hover:bg-primary"
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              )}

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
                      {selectedPart.description ? (
                        <p className="font-body-md text-body-md text-on-surface leading-relaxed">
                          {selectedPart.description}
                        </p>
                      ) : (
                        <div className="rounded-xl bg-surface-container-low p-space-md flex items-center gap-space-sm">
                          <span className="material-symbols-outlined text-[18px] text-primary animate-spin">
                            progress_activity
                          </span>
                          <span className="font-body-sm text-body-sm text-on-surface-variant">
                            Fetching grounded breakdown for <strong>{selectedPart.label}</strong>…
                          </span>
                        </div>
                      )}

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

                  {/* What-If Failure Simulator + Recursive Dive Deeper CTA */}
                  <div className="pt-space-xs flex flex-col gap-space-sm">
                    {whatIfResult && (
                      <div className="rounded-xl bg-[#fff8f1] border border-amber-300/80 p-space-md flex flex-col gap-space-sm shadow-sm">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-amber-900">
                            <span className="material-symbols-outlined text-[18px] text-amber-600">
                              warning
                            </span>
                            <span className="font-label-sm text-label-sm uppercase tracking-wider font-semibold">
                              Failure Mode
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setWhatIfResult(null)}
                            aria-label="Close failure simulation"
                            className="text-amber-800/70 hover:text-amber-950 font-label-sm text-label-sm flex items-center gap-0.5"
                          >
                            <span className="material-symbols-outlined text-[15px]">close</span>
                          </button>
                        </div>

                        <div className="font-title-md text-title-md text-on-surface font-semibold">
                          {whatIfResult.headline}
                        </div>
                        <p className="font-body-sm text-body-sm text-on-surface-variant leading-relaxed">
                          {whatIfResult.summary}
                        </p>

                        {Array.isArray(whatIfResult.effects) && whatIfResult.effects.length > 0 && (
                          <div className="flex flex-col gap-1.5 pt-1">
                            {whatIfResult.effects.map((ef, i) => {
                              const linkedPart = diagram.parts.find(
                                (p) =>
                                  p.label.toLowerCase() ===
                                  (ef.matched_part || ef.target || "").trim().toLowerCase()
                              );
                              return (
                                <div
                                  key={`${ef.target}-${i}`}
                                  className="p-2.5 rounded-lg bg-white/85 border border-amber-200/80 flex flex-col gap-0.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-label-md text-label-md text-amber-950 font-semibold">
                                      {i + 1}. {ef.target}
                                    </span>
                                    {linkedPart && linkedPart.index !== selectedPart.index && (
                                      <button
                                        type="button"
                                        onClick={() => onSelectPart(linkedPart.index)}
                                        className="text-[11px] font-semibold text-primary hover:underline flex-shrink-0"
                                      >
                                        Jump to part →
                                      </button>
                                    )}
                                  </div>
                                  <span className="font-body-sm text-body-sm text-on-surface-variant">
                                    {ef.impact}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {whatIfResult.real_world_note && (
                          <div className="text-body-sm font-body-sm text-amber-950 bg-amber-100/60 rounded-lg px-3 py-2">
                            <span className="font-semibold">Real-world note: </span>
                            {whatIfResult.real_world_note}
                          </div>
                        )}

                        {Array.isArray(whatIfResult.sources) &&
                          whatIfResult.sources.filter((s) => isSafeHttpUrl(s.url)).length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              {whatIfResult.sources
                                .filter((s) => isSafeHttpUrl(s.url))
                                .slice(0, 3)
                                .map((src, idx) => (
                                  <a
                                    key={`${src.url}-${idx}`}
                                    href={src.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-amber-200 text-[11px] font-medium text-amber-950 hover:border-amber-400 transition-colors"
                                  >
                                    <span className="truncate max-w-[140px]">
                                      {getHostname(src.url)}
                                    </span>
                                    <span className="material-symbols-outlined text-[12px]">
                                      open_in_new
                                    </span>
                                  </a>
                                ))}
                            </div>
                          )}
                      </div>
                    )}

                    {whatIfError && (
                      <div className="rounded-lg bg-error-container text-on-error-container px-3 py-2 font-body-sm text-body-sm">
                        {whatIfError}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={whatIfLoading}
                      onClick={handleWhatIf}
                      className="w-full h-11 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-950 font-label-md text-label-md font-semibold flex items-center justify-center gap-2 transition-all active:scale-[0.99] disabled:opacity-60"
                    >
                      <span
                        className={`material-symbols-outlined text-[18px] text-amber-700 ${
                          whatIfLoading ? "animate-spin" : ""
                        }`}
                      >
                        {whatIfLoading ? "progress_activity" : "bolt"}
                      </span>
                      <span>
                        {whatIfLoading
                          ? "Checking failure impact…"
                          : "What if this part fails?"}
                      </span>
                    </button>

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
                                {part.description || "Click to load grounded breakdown"}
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
                </>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
