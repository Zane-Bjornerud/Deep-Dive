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

const SAFE_FRAGMENT_RE = /^#[A-Za-z0-9_.:-]+$/;
const SAFE_RASTER_DATA_RE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/i;
const UNSAFE_CSS_RE =
  /@import[^;]*;?|expression\s*\([^)]*\)|-moz-binding\s*:[^;"']*;?|behavior\s*:[^;"']*;?|(?:javascript|vbscript)\s*:/gi;
const EXTERNAL_CSS_URL_RE = /url\(\s*(?!["']?\s*#)[^)]*\)/gi;

function sanitizeCssText(css) {
  return String(css || "")
    .replace(UNSAFE_CSS_RE, "")
    .replace(EXTERNAL_CSS_URL_RE, "none");
}

function sanitizeSvgNodeTree(svgEl) {
  const nodes = [svgEl, ...Array.from(svgEl.querySelectorAll("*"))];
  for (const el of nodes) {
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    if (el !== svgEl && DISALLOWED_SVG_TAGS.has(tag)) {
      el.remove();
      continue;
    }

    if (tag === "style") {
      el.textContent = sanitizeCssText(el.textContent);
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
        const cleaned = sanitizeCssText(attr.value);
        if (cleaned.trim()) {
          el.setAttribute("style", cleaned);
        } else {
          el.removeAttribute("style");
        }
      }
    }
  }
}

/**
 * Parse SVG markup inside an inert detached DOMParser document, strip any active
 * tags/handlers/external URLs, and mount the clean <svg> node into `containerEl`.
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
