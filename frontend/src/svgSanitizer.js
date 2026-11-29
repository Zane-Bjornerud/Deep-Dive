const DISALLOWED_SVG_TAGS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "audio",
  "video",
  "canvas",
  "meta",
  "link",
  "base",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "set",
  "animate",
  "animatemotion",
  "animatetransform",
  "animatecolor",
  "mpath",
  "discard",
  "handler",
  "listener",
  "a",
]);

const ALLOWED_PRESENTATION_PROPS = new Set([
  "fill",
  "stroke",
  "stroke-width",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "fill-opacity",
  "fill-rule",
  "clip-rule",
  "opacity",
  "stop-color",
  "stop-opacity",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-anchor",
  "dominant-baseline",
  "letter-spacing",
  "visibility",
  "display",
  "color",
  "pointer-events",
]);

const NUMERIC_PX_PROPS = new Set(["stroke-width", "font-size", "stroke-dashoffset"]);
const SAFE_FRAGMENT_RE = /^#[A-Za-z0-9_.:-]+$/;
const SAFE_RASTER_DATA_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const UNSAFE_CSS_RE =
  /@import[^;]*;?|expression\s*\([^)]*\)|-moz-binding\s*:[^;"']*;?|behavior\s*:[^;"']*;?|(?:javascript|vbscript)\s*:/gi;
const EXTERNAL_CSS_URL_RE = /url\(\s*(?!["']?\s*#)[^)]*\)/gi;

function sanitizeCssText(css) {
  return String(css || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(UNSAFE_CSS_RE, "")
    .replace(EXTERNAL_CSS_URL_RE, "none");
}

function parseDeclarations(declBlock) {
  const pairs = [];
  for (const part of String(declBlock || "").split(";")) {
    const colon = part.indexOf(":");
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    let val = part
      .slice(colon + 1)
      .replace(/!important/gi, "")
      .trim();
    if (!ALLOWED_PRESENTATION_PROPS.has(prop) || !val) continue;
    if (NUMERIC_PX_PROPS.has(prop)) {
      val = val.replace(/^([-+]?(?:\d+\.?\d*|\.\d+))px$/i, "$1");
    }
    pairs.push([prop, val]);
  }
  return pairs;
}

/**
 * Convert SVG <style> rules into native SVG presentation attributes and remove <style> elements,
 * keeping 100% of vector colors/strokes intact under a strict `style-src 'self'` CSP.
 */
function inlineSvgStylesheets(svgEl) {
  const styleEls = Array.from(svgEl.querySelectorAll("style"));
  for (const styleEl of styleEls) {
    const css = sanitizeCssText(styleEl.textContent);
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = ruleRe.exec(css)) !== null) {
      const selectorGroup = m[1].trim();
      if (!selectorGroup || selectorGroup.startsWith("@")) continue;
      const decls = parseDeclarations(m[2]);
      if (decls.length === 0) continue;

      for (const rawSel of selectorGroup.split(",")) {
        const sel = rawSel.trim();
        if (!sel) continue;
        let targets = [];
        try {
          targets = Array.from(svgEl.querySelectorAll(sel));
        } catch {
          targets = [];
        }
        for (const target of targets) {
          for (const [prop, val] of decls) {
            if (!target.hasAttribute(prop)) {
              target.setAttribute(prop, val);
            }
          }
        }
      }
    }
    styleEl.remove();
  }
}

function sanitizeSvgNodeTree(svgEl) {
  inlineSvgStylesheets(svgEl);

  const nodes = [svgEl, ...Array.from(svgEl.querySelectorAll("*"))];
  for (const el of nodes) {
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    if (el !== svgEl && (tag === "style" || DISALLOWED_SVG_TAGS.has(tag))) {
      el.remove();
      continue;
    }

    for (const attr of Array.from(el.attributes || [])) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (
        name === "href" ||
        name === "xlink:href" ||
        name === "src" ||
        name === "action" ||
        name === "formaction"
      ) {
        const val = (attr.value || "").trim();
        const isSafeFrag = SAFE_FRAGMENT_RE.test(val);
        const isSafePhoto = tag === "image" && SAFE_RASTER_DATA_RE.test(val);
        if (!isSafeFrag && !isSafePhoto) {
          el.removeAttribute(attr.name);
        }
        continue;
      }
      if (name === "style") {
        // Inline style declarations override stylesheet defaults via presentation attributes,
        // then remove `style="..."` so strict `style-src 'self'` CSP never blocks them.
        const decls = parseDeclarations(sanitizeCssText(attr.value));
        for (const [prop, val] of decls) {
          el.setAttribute(prop, val);
        }
        el.removeAttribute("style");
      }
    }
  }
}

/**
 * Parse SVG markup inside an inert detached DOMParser document, inline SVG presentation styles,
 * strip any active tags/handlers/external URLs, and mount the clean <svg> into `containerEl`.
 */
export function mountSanitizedSvg(containerEl, rawSvg) {
  if (!containerEl) return null;
  const doc = new DOMParser().parseFromString(String(rawSvg || ""), "text/html");
  const parsedSvg = doc.querySelector("svg");
  if (!parsedSvg) {
    containerEl.replaceChildren();
    return null;
  }
  sanitizeSvgNodeTree(parsedSvg);
  const importedSvg = document.importNode(parsedSvg, true);
  containerEl.replaceChildren(importedSvg);
  return importedSvg;
}
