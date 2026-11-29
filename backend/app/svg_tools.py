"""Make the SVG safe to inline, summarize its shape coordinates, and wire clickable pointed labels.

Pipeline:
1. Extract the <svg> and strip executable constructs (XSS / Aikido safety).
2. Tag any native <text> elements matching planned parts with data-part="<index>".
3. Summarize drawable shape bounding boxes (id, fill, center, bbox) so Gemini 4 Hydrogen can
   locate exact (anchor_x, anchor_y) coordinates for any parts Espresso didn't label natively.
4. Expand the viewBox into side margins and draw non-crossing elbow leader lines from clickable
   <g data-part="<index>"> pills straight to each part's actual (anchor_x, anchor_y) coordinate.
"""
import hashlib
import html
import re
from typing import Any

from defusedxml import ElementTree as DET

_SVG_EXTRACT_RE = re.compile(r"<svg\b[^>]*>.*</svg>", re.DOTALL | re.IGNORECASE)
_SVG_OPEN_RE = re.compile(r"<svg\b([^>]*)>", re.DOTALL | re.IGNORECASE)
_TEXT_RE = re.compile(r"<text\b([^>]*)>(.*?)</text>", re.DOTALL | re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")
_VIEWBOX_RE = re.compile(r'\bviewBox\s*=\s*["\']([^"\']+)["\']', re.IGNORECASE)
_WIDTH_RE = re.compile(r'\bwidth\s*=\s*["\']\s*([0-9.]+)', re.IGNORECASE)
_HEIGHT_RE = re.compile(r'\bheight\s*=\s*["\']\s*([0-9.]+)', re.IGNORECASE)
_PATH_TOKEN_RE = re.compile(r"[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")
_NUM_RE = re.compile(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")
_TRANSLATE_RE = re.compile(r"translate\(\s*([-+]?[0-9.]+)(?:[\s,]+([-+]?[0-9.]+))?\s*\)")
_SCALE_RE = re.compile(r"scale\(\s*([-+]?[0-9.]+)(?:[\s,]+([-+]?[0-9.]+))?\s*\)")

_DANGEROUS_PAIRED_TAGS = (
    "script|foreignObject|iframe|frame|frameset|object|embed|applet|"
    "audio|video|canvas|meta|link|base|form|input|button|textarea|select|"
    "set|animate|animateMotion|animateTransform|animateColor|mpath|discard|handler|listener"
)
_PAIRED_DANGER_RE = re.compile(
    rf"<({_DANGEROUS_PAIRED_TAGS})\b[^>]*>.*?</\1\s*>",
    re.DOTALL | re.IGNORECASE,
)
_SINGLE_DANGER_RE = re.compile(
    rf"</?(?:{_DANGEROUS_PAIRED_TAGS})\b[^>]*\/?>",
    re.DOTALL | re.IGNORECASE,
)
_ANCHOR_WRAP_RE = re.compile(r"</?a\b[^>]*>", re.DOTALL | re.IGNORECASE)
_EVENT_ATTR_RE = re.compile(
    r'[\s/]+on[a-zA-Z0-9_-]+\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s/>]+)',
    re.IGNORECASE,
)
_HREF_ATTR_RE = re.compile(
    r'\b((?:xlink:)?href|src|action|formaction)\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s/>]+))',
    re.IGNORECASE,
)
_SAFE_FRAG_RE = re.compile(r"^#[A-Za-z0-9_.:-]+$")
_SAFE_RASTER_DATA_RE = re.compile(
    r"^data:image/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$",
    re.IGNORECASE,
)
_UNSAFE_CSS_RE = re.compile(
    r"@import[^;]*;?|expression\s*\([^)]*\)|-moz-binding\s*:[^;\"']*;?|behavior\s*:[^;\"']*;?|(?:javascript|vbscript)\s*:",
    re.IGNORECASE,
)
_EXTERNAL_CSS_URL_RE = re.compile(r"url\(\s*(?![\"']?\s*#)[^)]*\)", re.IGNORECASE)


def _clean_href_match(match: re.Match[str]) -> str:
    attr_name = match.group(1)
    raw_val = match.group(2) if match.group(2) is not None else (
        match.group(3) if match.group(3) is not None else (match.group(4) or "")
    )
    decoded = re.sub(r"[\x00-\x20]+", "", html.unescape(raw_val))
    if attr_name.lower().endswith("href") and (
        _SAFE_FRAG_RE.match(decoded) or _SAFE_RASTER_DATA_RE.match(decoded)
    ):
        return match.group(0)
    return f'{attr_name}="#"'


def _sanitize_css_fragment(css: str) -> str:
    cleaned = _UNSAFE_CSS_RE.sub("", css)
    return _EXTERNAL_CSS_URL_RE.sub("none", cleaned)


def sanitize(svg: str) -> str:
    """Strip scripts, SMIL/event handlers, XXE/DTD declarations, and unsafe external/JS URLs."""
    svg = re.sub(r"<\?xml\b[^>]*\?>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"<!DOCTYPE\b[^>]*?(?:\[.*?\]\s*)?>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"<!ENTITY\b[^>]*>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"<!--.*?-->", "", svg, flags=re.DOTALL)
    m = _SVG_EXTRACT_RE.search(svg)
    if not m:
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600"></svg>'
    svg = m.group(0)
    # Iteratively strip nested/paired and self-closing active elements
    for _ in range(3):
        next_svg = _PAIRED_DANGER_RE.sub("", svg)
        next_svg = _SINGLE_DANGER_RE.sub("", next_svg)
        if next_svg == svg:
            break
        svg = next_svg
    svg = _ANCHOR_WRAP_RE.sub("", svg)
    while _EVENT_ATTR_RE.search(svg):
        svg = _EVENT_ATTR_RE.sub(" ", svg)
    svg = _HREF_ATTR_RE.sub(_clean_href_match, svg)
    svg = re.sub(
        r"(<style\b[^>]*>)(.*?)(</style>)",
        lambda sm: sm.group(1) + _sanitize_css_fragment(sm.group(2)) + sm.group(3),
        svg,
        flags=re.DOTALL | re.IGNORECASE,
    )
    svg = re.sub(
        r'(\bstyle\s*=\s*")([^"]*)(")',
        lambda sm: sm.group(1) + _sanitize_css_fragment(sm.group(2)) + sm.group(3),
        svg,
        flags=re.IGNORECASE,
    )
    svg = re.sub(
        r"(\bstyle\s*=\s*')([^']*)(')",
        lambda sm: sm.group(1) + _sanitize_css_fragment(sm.group(2)) + sm.group(3),
        svg,
        flags=re.IGNORECASE,
    )
    return svg


_SYNONYM_PAIRS = [
    ("bicuspid", "mitral"),
    ("bicuspid valve", "mitral valve"),
    ("permanent vacuole", "central vacuole"),
    ("large central vacuole", "central vacuole"),
    ("large vacuole", "central vacuole"),
    ("sap vacuole", "central vacuole"),
    ("plasma membrane", "cell membrane"),
    ("plasmalemma", "cell membrane"),
    ("golgi body", "golgi apparatus"),
    ("golgi complex", "golgi apparatus"),
    ("cytosol", "cytoplasm"),
    ("combustor", "combustion chamber"),
    ("erythrocyte", "red blood cell"),
    ("leukocyte", "white blood cell"),
    ("thrombocyte", "platelet"),
    ("tympanic membrane", "eardrum"),
    ("trachea", "windpipe"),
    ("larynx", "voice box"),
    ("oesophagus", "esophagus"),
]

_IRREGULAR_SINGULARS = {
    "mitochondria": "mitochondrion",
    "alveoli": "alveolus",
    "bronchi": "bronchus",
    "atria": "atrium",
    "villi": "villus",
    "nuclei": "nucleus",
    "stomata": "stoma",
    "grana": "granum",
}

_CONFLICT_MODIFIERS = {
    "left",
    "right",
    "upper",
    "lower",
    "superior",
    "inferior",
    "anterior",
    "posterior",
    "inner",
    "outer",
    "internal",
    "external",
    "rough",
    "smooth",
    "inlet",
    "outlet",
    "intake",
    "exhaust",
    "high",
    "low",
    "primary",
    "secondary",
    "artery",
    "vein",
}

_GENERIC_HEAD_NOUNS = {
    "system",
    "layer",
    "stage",
    "region",
    "chamber",
    "vessel",
    "valve",
    "organ",
    "tissue",
    "muscle",
    "gland",
    "cavity",
    "wall",
    "membrane",
    "tube",
    "duct",
}

_NON_PART_RE = re.compile(
    r"^(?:"
    r"\d+[\.\):\-]?\s|"  # numbered steps like '1. Intake'
    r"\(?[a-z0-9]\)$|"   # figure markers like '(a)'
    r"scale\b|fig\.?\b|figure\b|legend\b|key\b|source:|"
    r"(?:oxygenated|deoxygenated|arterial|venous)\s+blood$"
    r")",
    re.IGNORECASE,
)
_PURE_UNIT_RE = re.compile(
    r"^[-+]?\d+(?:\.\d+)?\s*(?:%|°[cf]?|mm|cm|m|km|nm|µm|um|ms|s|hz|khz|mhz|v|kv|w|kw|mw|pa|kpa|mpa|bar|atm)?$",
    re.IGNORECASE,
)


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _canonical(s: str) -> str:
    out = f" {_norm(s)} "
    for a, b in _SYNONYM_PAIRS:
        out = out.replace(f" {a} ", f" {b} ")
    return out.strip()


def _singular(s: str) -> str:
    if s in _IRREGULAR_SINGULARS:
        return _IRREGULAR_SINGULARS[s]
    if len(s) > 4 and s.endswith("ies"):
        return s[:-3] + "y"
    if len(s) > 4 and s.endswith(("ches", "shes", "xes", "zes", "sses")):
        return s[:-2]
    if len(s) > 3 and s.endswith("s") and not s.endswith(("us", "ss", "is")):
        return s[:-1]
    return s


def is_explorable_svg_label(raw_text: str) -> bool:
    """Return True for genuine diagram component labels and False for legends, step numbers, or units."""
    cleaned = re.sub(r"\s+", " ", raw_text).strip()
    if len(cleaned) < 3 or len(cleaned) > 42:
        return False
    if len(cleaned.split()) > 5:
        return False
    if _PURE_UNIT_RE.match(cleaned) or _NON_PART_RE.search(cleaned):
        return False
    alpha_chars = sum(ch.isalpha() for ch in cleaned)
    return alpha_chars >= 3


def _match(text: str, labels: list[str]) -> int:
    t = _canonical(text)
    if len(t) < 2:
        return -1

    norms = [_canonical(label) for label in labels]

    # 1. Exact canonical/synonym match (handles ER, pH, DNA, and Bicuspid <-> Mitral)
    for i, n in enumerate(norms):
        if n and t == n:
            return i

    # 2. Singular/plural canonical match
    ts = " ".join(_singular(w) for w in t.split())
    for i, n in enumerate(norms):
        ns = " ".join(_singular(w) for w in n.split())
        if ns and ts == ns:
            return i

    # 3. Full label contained inside SVG text (pick longest matching label)
    contains = [i for i, n in enumerate(norms) if len(n) >= 3 and n in t]
    if contains:
        return max(contains, key=lambda i: len(norms[i]))

    # 4. Unambiguous partial match (e.g. a label split across two lines)
    if len(t) >= 4:
        partials = [i for i, n in enumerate(norms) if t in n]
        if len(partials) == 1:
            return partials[0]

    return -1


def parse_viewbox(svg: str) -> tuple[float, float, float, float]:
    open_match = _SVG_OPEN_RE.search(svg)
    if not open_match:
        return 0.0, 0.0, 800.0, 600.0
    svg_attrs = open_match.group(1)
    vb = _VIEWBOX_RE.search(svg_attrs)
    if vb:
        parts = re.split(r"[\s,]+", vb.group(1).strip())
        if len(parts) == 4:
            try:
                vx, vy, vw, vh = (float(p) for p in parts)
                if vw > 0 and vh > 0:
                    return vx, vy, vw, vh
            except ValueError:
                pass
    wm = _WIDTH_RE.search(svg_attrs)
    hm = _HEIGHT_RE.search(svg_attrs)
    w = float(wm.group(1)) if wm else 800.0
    h = float(hm.group(1)) if hm else 600.0
    return 0.0, 0.0, max(w, 100.0), max(h, 100.0)


def _float_attr(el: Any, name: str, default: float = 0.0) -> float:
    raw = el.attrib.get(name, "")
    m = _NUM_RE.search(raw)
    return float(m.group(0)) if m else default


def _path_bbox(d: str) -> tuple[float, float, float, float] | None:
    """Compute a fast approximate bounding box for an SVG path d string (abs + rel commands)."""
    tokens = _PATH_TOKEN_RE.findall(d)
    xs: list[float] = []
    ys: list[float] = []
    cmd = ""
    i = 0
    cx, cy = 0.0, 0.0
    sx, sy = 0.0, 0.0

    def _next_float() -> float:
        nonlocal i
        val = float(tokens[i])
        i += 1
        return val

    try:
        while i < len(tokens):
            tok = tokens[i]
            if tok.isalpha():
                cmd = tok
                i += 1
                if cmd in ("Z", "z"):
                    cx, cy = sx, sy
                    continue
            if not cmd:
                break
            if cmd in ("M", "m", "L", "l", "T", "t"):
                x, y = _next_float(), _next_float()
                if cmd.islower():
                    cx, cy = cx + x, cy + y
                else:
                    cx, cy = x, y
                if cmd in ("M", "m"):
                    sx, sy = cx, cy
                    cmd = "l" if cmd == "m" else "L"
                xs.append(cx)
                ys.append(cy)
            elif cmd in ("H", "h"):
                x = _next_float()
                cx = cx + x if cmd == "h" else x
                xs.append(cx)
                ys.append(cy)
            elif cmd in ("V", "v"):
                y = _next_float()
                cy = cy + y if cmd == "v" else y
                xs.append(cx)
                ys.append(cy)
            elif cmd in ("C", "c"):
                vals = [_next_float() for _ in range(6)]
                for j in (0, 2, 4):
                    px = cx + vals[j] if cmd == "c" else vals[j]
                    py = cy + vals[j + 1] if cmd == "c" else vals[j + 1]
                    xs.append(px)
                    ys.append(py)
                cx = cx + vals[4] if cmd == "c" else vals[4]
                cy = cy + vals[5] if cmd == "c" else vals[5]
            elif cmd in ("S", "s", "Q", "q"):
                vals = [_next_float() for _ in range(4)]
                for j in (0, 2):
                    px = cx + vals[j] if cmd.islower() else vals[j]
                    py = cy + vals[j + 1] if cmd.islower() else vals[j + 1]
                    xs.append(px)
                    ys.append(py)
                cx = cx + vals[2] if cmd.islower() else vals[2]
                cy = cy + vals[3] if cmd.islower() else vals[3]
            elif cmd in ("A", "a"):
                vals = [_next_float() for _ in range(7)]
                cx = cx + vals[5] if cmd == "a" else vals[5]
                cy = cy + vals[6] if cmd == "a" else vals[6]
                xs.append(cx)
                ys.append(cy)
            else:
                i += 1
    except (IndexError, ValueError):
        pass

    if not xs or not ys:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def _element_bbox(tag: str, el: Any) -> tuple[float, float, float, float] | None:
    if tag == "path":
        return _path_bbox(el.attrib.get("d", ""))
    if tag == "circle":
        cx, cy, r = _float_attr(el, "cx"), _float_attr(el, "cy"), _float_attr(el, "r")
        return (cx - r, cy - r, cx + r, cy + r) if r > 0 else None
    if tag == "ellipse":
        cx, cy = _float_attr(el, "cx"), _float_attr(el, "cy")
        rx, ry = _float_attr(el, "rx"), _float_attr(el, "ry")
        return (cx - rx, cy - ry, cx + rx, cy + ry) if rx > 0 and ry > 0 else None
    if tag == "rect":
        x, y = _float_attr(el, "x"), _float_attr(el, "y")
        w, h = _float_attr(el, "width"), _float_attr(el, "height")
        return (x, y, x + w, y + h) if w > 0 and h > 0 else None
    if tag in ("polygon", "polyline"):
        nums = [float(n) for n in _NUM_RE.findall(el.attrib.get("points", ""))]
        if len(nums) >= 4:
            xs, ys = nums[0::2], nums[1::2]
            return min(xs), min(ys), max(xs), max(ys)
    if tag == "line":
        x1, y1 = _float_attr(el, "x1"), _float_attr(el, "y1")
        x2, y2 = _float_attr(el, "x2"), _float_attr(el, "y2")
        return min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)
    if tag == "text":
        x, y = _float_attr(el, "x"), _float_attr(el, "y")
        return (x, y, x + 20.0, y + 12.0)
    return None


def extract_geometry_summary(svg: str, max_items: int = 38) -> str:
    """Build a compact (<2 KB) list of SVG shapes, colors, ids, and exact centers in viewBox space."""
    vx, vy, vw, vh = parse_viewbox(svg)
    canvas_area = vw * vh
    lines: list[str] = [f"viewBox: {vx:.0f} {vy:.0f} {vw:.0f} {vh:.0f}"]

    try:
        root = DET.fromstring(svg)
    except DET.ParseError:
        return "\n".join(lines)

    shapes: list[tuple[float, str]] = []
    texts: list[str] = []

    def _walk(
        el: Any,
        tx: float,
        ty: float,
        sx: float,
        sy: float,
        parent_fill: str,
        parent_id: str,
    ) -> None:
        tag = el.tag.split("}")[-1].lower()
        if tag in ("defs", "style", "clippath", "mask", "lineargradient", "radialgradient"):
            return

        tf = el.attrib.get("transform", "")
        ntx, nty, nsx, nsy = tx, ty, sx, sy
        tm = _TRANSLATE_RE.search(tf)
        if tm:
            ntx += float(tm.group(1)) * nsx
            nty += float(tm.group(2) or 0.0) * nsy
        sm = _SCALE_RE.search(tf)
        if sm:
            nsx *= float(sm.group(1))
            nsy *= float(sm.group(2) or sm.group(1))

        fill = el.attrib.get("fill") or parent_fill
        el_id = el.attrib.get("id") or el.attrib.get("class") or ""
        group_hint = el_id or parent_id

        if tag == "text":
            txt = "".join(el.itertext()).strip()
            if txt:
                x = _float_attr(el, "x") * nsx + ntx
                y = _float_attr(el, "y") * nsy + nty
                texts.append(f'text "{txt[:32]}" at ({x:.0f},{y:.0f})')
            return

        if tag in ("path", "circle", "ellipse", "rect", "polygon", "polyline"):
            box = _element_bbox(tag, el)
            if box:
                x1 = box[0] * nsx + ntx
                y1 = box[1] * nsy + nty
                x2 = box[2] * nsx + ntx
                y2 = box[3] * nsy + nty
                bw, bh = abs(x2 - x1), abs(y2 - y1)
                area = bw * bh
                # Skip tiny specks and full-canvas background rectangles
                if area >= canvas_area * 0.0005 and area <= canvas_area * 0.85:
                    cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
                    meta = f' id="{group_hint[:28]}"' if group_hint else ""
                    color = f" fill={fill[:18]}" if fill and fill != "none" else ""
                    # Prioritize explicitly named shapes, then larger visual regions
                    priority = area * (4.0 if group_hint else 1.0)
                    shapes.append(
                        (
                            priority,
                            f"{tag}{meta}{color} center=({cx:.0f},{cy:.0f}) bbox=({min(x1,x2):.0f},{min(y1,y2):.0f},{max(x1,x2):.0f},{max(y1,y2):.0f})",
                        )
                    )

        for child in el:
            _walk(child, ntx, nty, nsx, nsy, fill, group_hint)

    _walk(root, 0.0, 0.0, 1.0, 1.0, "", "")
    shapes.sort(key=lambda item: item[0], reverse=True)

    if texts:
        lines.append("Existing text labels:")
        lines.extend(f"  - {t}" for t in texts[:15])
    if shapes:
        lines.append("Key visual shapes:")
        lines.extend(f"  - {desc}" for _, desc in shapes[:max_items])
    return "\n".join(lines)


def _head_noun_and_mods(s: str) -> tuple[str, frozenset[str]]:
    words = [_singular(w) for w in _canonical(s).split() if w]
    if not words:
        return "", frozenset()
    head = words[-1]
    mods = frozenset(w for w in words if w in _CONFLICT_MODIFIERS)
    return head, mods


def tag_native_parts(
    svg: str,
    labels: list[str],
    *,
    promote_unplanned: bool = False,
    diagram_topic: str = "",
) -> tuple[str, list[str], set[int], list[str]]:
    """Tag <text> nodes matching planned labels, and optionally promote any extra real SVG labels as lazy parts."""
    matches = list(_TEXT_RE.finditer(svg))
    if not matches:
        return svg, [], set(), []

    texts = [re.sub(r"\s+", " ", _TAG_RE.sub(" ", m.group(2))).strip() for m in matches]
    svg_labels = [t for t in texts if t]
    found: set[int] = set()
    assigned: dict[int, int] = {}

    # Pass 1: exact canonical, synonym, plural, or containment match
    for t_idx, text in enumerate(texts):
        if not text:
            continue
        p_idx = _match(text, labels)
        if p_idx >= 0:
            assigned[t_idx] = p_idx
            found.add(p_idx)

    # Pass 2: unambiguous distinctive head-noun match (e.g. 'Sap vacuole' <-> 'Central vacuole')
    # Only links when exactly 1 unmatched SVG label and 1 unmatched planned label share that head noun
    # and neither has conflicting directional/type modifiers.
    plan_heads: dict[str, list[int]] = {}
    all_plan_head_counts: dict[str, int] = {}
    for p_idx, p_label in enumerate(labels):
        head, _ = _head_noun_and_mods(p_label)
        if len(head) >= 5 and head not in _GENERIC_HEAD_NOUNS:
            all_plan_head_counts[head] = all_plan_head_counts.get(head, 0) + 1
            if p_idx not in found:
                plan_heads.setdefault(head, []).append(p_idx)

    svg_heads: dict[str, list[int]] = {}
    all_svg_head_counts: dict[str, int] = {}
    for t_idx, text in enumerate(texts):
        if not text or not is_explorable_svg_label(text):
            continue
        head, _ = _head_noun_and_mods(text)
        if len(head) >= 5 and head not in _GENERIC_HEAD_NOUNS:
            all_svg_head_counts[head] = all_svg_head_counts.get(head, 0) + 1
            if t_idx not in assigned:
                svg_heads.setdefault(head, []).append(t_idx)

    for head, p_candidates in plan_heads.items():
        t_candidates = svg_heads.get(head, [])
        if (
            len(p_candidates) == 1
            and len(t_candidates) == 1
            and all_plan_head_counts.get(head, 0) == 1
            and all_svg_head_counts.get(head, 0) == 1
        ):
            p_idx = p_candidates[0]
            t_idx = t_candidates[0]
            _, p_mods = _head_noun_and_mods(labels[p_idx])
            _, t_mods = _head_noun_and_mods(texts[t_idx])
            if p_mods == t_mods:
                assigned[t_idx] = p_idx
                found.add(p_idx)

    # Pass 3: rewrite <text> tags and optionally promote remaining unplanned labels
    extra_labels: list[str] = []
    extra_index_by_key: dict[str, int] = {}
    topic_canon = _canonical(diagram_topic) if diagram_topic else ""

    out_chunks: list[str] = []
    cursor = 0
    for t_idx, m in enumerate(matches):
        out_chunks.append(svg[cursor : m.start()])
        cursor = m.end()
        attrs, inner = m.group(1), m.group(2)
        text = texts[t_idx]

        if t_idx in assigned:
            p_idx = assigned[t_idx]
            out_chunks.append(f'<text{attrs} data-part="{p_idx}" role="button" tabindex="0">{inner}</text>')
            continue

        if promote_unplanned and text and is_explorable_svg_label(text):
            canon = _canonical(text)
            if canon and canon != topic_canon:
                if canon not in extra_index_by_key:
                    new_idx = len(labels) + len(extra_labels)
                    extra_index_by_key[canon] = new_idx
                    extra_labels.append(text)
                else:
                    new_idx = extra_index_by_key[canon]
                found.add(new_idx)
                out_chunks.append(f'<text{attrs} data-part="{new_idx}" role="button" tabindex="0">{inner}</text>')
                continue

        out_chunks.append(m.group(0))

    out_chunks.append(svg[cursor:])
    return "".join(out_chunks), svg_labels, found, extra_labels


def inject_pointed_labels(
    svg: str,
    items: list[dict],
) -> str:
    """Expand viewBox into clean side margins and point clickable pills directly to each (anchor_x, anchor_y).

    Each item dict has: {"index": int, "label": str, "anchor_x": float, "anchor_y": float, "side": "left"|"right"}.
    Sorting each side by anchor_y prevents leader lines from crossing.
    """
    open_match = _SVG_OPEN_RE.search(svg)
    if not open_match or not items:
        return svg

    vx, vy, vw, vh = parse_viewbox(svg)
    unit = max(vw, vh) / 800.0
    mid_x = vx + vw / 2.0

    # Inspect native <text> elements so fallback labels match native font size and avoid vertical overlap
    native_font_sizes: list[float] = []
    existing_left_ys: list[float] = []
    existing_right_ys: list[float] = []
    try:
        root_el = DET.fromstring(svg)
        for t_el in root_el.iter():
            if t_el.tag.split("}")[-1].lower() != "text":
                continue
            fs_raw = t_el.attrib.get("font-size", "")
            if not fs_raw and "style" in t_el.attrib:
                m_fs = re.search(r"font-size\s*:\s*([0-9.]+)", t_el.attrib["style"])
                if m_fs:
                    fs_raw = m_fs.group(1)
            m_num = _NUM_RE.search(fs_raw)
            if m_num:
                fs_val = float(m_num.group(0))
                if 8.0 * unit <= fs_val <= 28.0 * unit:
                    native_font_sizes.append(fs_val)
            tx = _float_attr(t_el, "x", mid_x)
            ty = _float_attr(t_el, "y", -1.0)
            if ty >= vy:
                (existing_left_ys if tx < mid_x else existing_right_ys).append(ty)
    except DET.ParseError:
        pass

    native_font_sizes.sort()
    font_size = (
        native_font_sizes[len(native_font_sizes) // 2]
        if native_font_sizes
        else 14.5 * unit
    )

    left_items: list[dict] = []
    right_items: list[dict] = []
    for item in items:
        ax = max(vx + vw * 0.06, min(vx + vw * 0.94, float(item["anchor_x"])))
        ay = max(vy + vh * 0.06, min(vy + vh * 0.94, float(item["anchor_y"])))
        side = item.get("side")
        if side not in ("left", "right"):
            side = "left" if ax < mid_x else "right"
        normalized = {**item, "anchor_x": ax, "anchor_y": ay, "side": side}
        (left_items if side == "left" else right_items).append(normalized)

    # Sort top-to-bottom by target Y so leader lines never cross!
    left_items.sort(key=lambda x: x["anchor_y"])
    right_items.sort(key=lambda x: x["anchor_y"])

    pad_x = max(7.0 * unit, font_size * 0.5)
    pad_y = max(3.5 * unit, font_size * 0.25)
    pill_h = font_size + pad_y * 2.0
    pill_rx = max(5.5 * unit, font_size * 0.38)
    gap_edge = 18.0 * unit

    def _col_width(col: list[dict]) -> float:
        if not col:
            return 0.0
        longest = max(len(x["label"]) for x in col)
        pill_w = max(84.0 * unit, min(220.0 * unit, longest * font_size * 0.58 + pad_x * 2.0))
        return pill_w + gap_edge + 12.0 * unit

    left_margin = _col_width(left_items)
    right_margin = _col_width(right_items)

    new_vx = vx - left_margin
    new_vw = vw + left_margin + right_margin

    attrs = open_match.group(1)
    new_vb_attr = f'viewBox="{new_vx:.1f} {vy:.1f} {new_vw:.1f} {vh:.1f}"'
    if _VIEWBOX_RE.search(attrs):
        attrs = _VIEWBOX_RE.sub(new_vb_attr, attrs, count=1)
    else:
        attrs = f"{attrs} {new_vb_attr}"
    attrs = re.sub(r'\s+(?:width|height)\s*=\s*["\'][^"\']*["\']', "", attrs, flags=re.IGNORECASE)
    svg = svg[: open_match.start()] + f"<svg{attrs}>" + svg[open_match.end() :]

    nodes: list[str] = ['<g class="diagram-added-labels">']

    def _place_y_positions(col: list[dict], occupied_ys: list[float]) -> list[float]:
        """Keep pills close to their target anchor_y while avoiding both sibling and native label rows."""
        n = len(col)
        if n == 0:
            return []
        min_gap = pill_h + 10.0 * unit
        min_y = vy + pill_h / 2.0 + 10.0 * unit
        max_y = vy + vh - pill_h / 2.0 - 10.0 * unit

        ys: list[float] = []
        for item in col:
            cand = max(min_y, min(max_y, item["anchor_y"]))
            # Nudge away from existing native <text> rows on the same side so lines don't cut through pills
            for _ in range(8):
                clash = next((oy for oy in occupied_ys if abs(cand - oy) < min_gap * 0.82), None)
                if clash is None:
                    break
                step = min_gap * 0.88
                cand = cand + step if cand >= clash else cand - step
                cand = max(min_y, min(max_y, cand))
            ys.append(cand)

        # Push overlapping injected pills apart downward, then clamp upward
        for i in range(1, n):
            if ys[i] < ys[i - 1] + min_gap:
                ys[i] = ys[i - 1] + min_gap
        if ys[-1] > max_y:
            shift = ys[-1] - max_y
            ys = [y - shift for y in ys]
            for i in range(n - 2, -1, -1):
                if ys[i] > ys[i + 1] - min_gap:
                    ys[i] = ys[i + 1] - min_gap
        return [max(min_y, min(max_y, y)) for y in ys]

    def _render_column(col: list[dict], side: str, occupied_ys: list[float]) -> None:
        ys = _place_y_positions(col, occupied_ys)
        for item, cy in zip(col, ys):
            idx = item["index"]
            raw_label = item["label"]
            ax, ay = item["anchor_x"], item["anchor_y"]
            display = raw_label if len(raw_label) <= 26 else raw_label[:25].rstrip() + "…"
            pill_w = max(84.0 * unit, min(220.0 * unit, len(display) * font_size * 0.58 + pad_x * 2.0))
            py = cy - pill_h / 2.0

            if side == "left":
                edge_x = vx - gap_edge
                px = edge_x - pill_w
                elbow_x = vx - 5.0 * unit
                text_x = edge_x - pad_x
                text_anchor = "end"
            else:
                edge_x = vx + vw + gap_edge
                px = edge_x
                elbow_x = vx + vw + 5.0 * unit
                text_x = edge_x + pad_x
                text_anchor = "start"

            safe_text = html.escape(display, quote=True)
            safe_title = html.escape(raw_label, quote=True)

            # Match native Espresso style: solid dark leader line + small solid endpoint dot + clean text pill
            points = f"{edge_x:.1f},{cy:.1f} {elbow_x:.1f},{cy:.1f} {ax:.1f},{ay:.1f}"
            nodes.append(
                f'<g class="diagram-injected-label diagram-added-item" data-part="{idx}" data-side="{side}" role="button" tabindex="0">'
                f"<title>{safe_title}</title>"
                f'<polyline class="diagram-label-leader-halo" fill="none" points="{points}" '
                f'stroke="#ffffff" stroke-opacity="0.85" stroke-width="{3.2 * unit:.2f}" '
                f'stroke-linecap="round" stroke-linejoin="round" />'
                f'<polyline class="diagram-label-leader" fill="none" points="{points}" '
                f'stroke="#222222" stroke-width="{1.5 * unit:.2f}" '
                f'stroke-linecap="round" stroke-linejoin="round" />'
                f'<circle class="diagram-label-anchor" cx="{ax:.1f}" cy="{ay:.1f}" '
                f'r="{2.8 * unit:.2f}" fill="#222222" />'
                f'<rect class="diagram-label-pill" x="{px:.1f}" y="{py:.1f}" '
                f'width="{pill_w:.1f}" height="{pill_h:.1f}" rx="{pill_rx:.1f}" />'
                f'<text class="diagram-label-text" x="{text_x:.1f}" y="{cy + font_size * 0.34:.1f}" '
                f'text-anchor="{text_anchor}" font-family="Inter, system-ui, sans-serif" '
                f'font-size="{font_size:.1f}" font-weight="600">{safe_text}</text>'
                f"</g>"
            )

    _render_column(left_items, "left", existing_left_ys)
    _render_column(right_items, "right", existing_right_ys)
    nodes.append("</g>")

    closing = svg.rfind("</svg>")
    if closing == -1:
        return svg
    return svg[:closing] + "\n" + "\n".join(nodes) + "\n" + svg[closing:]


def build_photo_svg(
    image_b64: str,
    mime_type: str,
    img_w: int,
    img_h: int,
    parts: list[dict],
) -> str:
    """Embed the student's exact uploaded image inside an interactive SVG with bounding-box hotspots & edge pills.

    Each entry in `parts` has: {"index": int, "label": str, "box_2d": [ymin, xmin, ymax, xmax]}.
    """
    scale = 1000.0 / max(float(img_w), float(img_h), 1.0)
    vw = round(max(120.0, float(img_w) * scale), 1)
    vh = round(max(120.0, float(img_h) * scale), 1)
    unit = max(vw, vh) / 800.0

    font_size = 13.5 * unit
    pad_x = 8.0 * unit
    pad_y = 4.0 * unit
    pill_h = font_size + pad_y * 2.0
    pill_rx = 6.0 * unit
    gap_edge = 18.0 * unit

    normalized_boxes: list[dict] = []
    n_total = max(1, len(parts))
    for pos, p in enumerate(parts):
        raw_box = p.get("box_2d") or []
        if len(raw_box) == 4:
            y1, x1, y2, x2 = (float(v) for v in raw_box)
            ymin, ymax = max(0.0, min(y1, y2)), min(1000.0, max(y1, y2))
            xmin, xmax = max(0.0, min(x1, x2)), min(1000.0, max(x1, x2))
        else:
            ymin, xmin, ymax, xmax = 0.0, 0.0, 0.0, 0.0

        # Ensure every hotspot is comfortably clickable and never covers the entire image
        if xmax - xmin < 28.0:
            mid = (xmin + xmax) / 2.0 if xmax > xmin else 150.0 + 700.0 * (pos / max(1, n_total - 1))
            xmin, xmax = max(10.0, mid - 24.0), min(990.0, mid + 24.0)
        if ymax - ymin < 28.0:
            mid = (ymin + ymax) / 2.0 if ymax > ymin else 200.0 + 600.0 * (pos / max(1, n_total - 1))
            ymin, ymax = max(10.0, mid - 22.0), min(990.0, mid + 22.0)
        if (xmax - xmin) * (ymax - ymin) > 820_000.0:
            cx_n, cy_n = (xmin + xmax) / 2.0, (ymin + ymax) / 2.0
            xmin, xmax = max(20.0, cx_n - 180.0), min(980.0, cx_n + 180.0)
            ymin, ymax = max(20.0, cy_n - 180.0), min(980.0, cy_n + 180.0)

        bx = (xmin / 1000.0) * vw
        by = (ymin / 1000.0) * vh
        bw = max(20.0 * unit, ((xmax - xmin) / 1000.0) * vw)
        bh = max(16.0 * unit, ((ymax - ymin) / 1000.0) * vh)
        bx = max(2.0, min(vw - bw - 2.0, bx))
        by = max(2.0, min(vh - bh - 2.0, by))

        normalized_boxes.append(
            {
                "index": int(p["index"]),
                "label": str(p["label"]),
                "bx": bx,
                "by": by,
                "bw": bw,
                "bh": bh,
                "cx": bx + bw / 2.0,
                "cy": by + bh / 2.0,
            }
        )

    hotspot_nodes: list[str] = ['<g class="diagram-photo-hotspots">']
    for item in normalized_boxes:
        rx = min(8.0 * unit, item["bw"] * 0.18, item["bh"] * 0.18)
        safe_title = html.escape(item["label"], quote=True)
        hotspot_nodes.append(
            f'<rect class="diagram-photo-hotspot" data-part="{item["index"]}" '
            f'data-part-shape="{item["index"]}" x="{item["bx"]:.1f}" y="{item["by"]:.1f}" '
            f'width="{item["bw"]:.1f}" height="{item["bh"]:.1f}" rx="{rx:.1f}">'
            f"<title>{safe_title}</title></rect>"
        )
    hotspot_nodes.append("</g>")

    label_nodes: list[str] = ['<g class="diagram-added-labels">']
    is_wide_panoramic = vw > vh * 1.55

    if is_wide_panoramic:
        # Wide multi-column figures (like ML architecture comparisons): place pills in top & bottom margins
        sorted_by_y = sorted(normalized_boxes, key=lambda x: x["cy"])
        top_items = [it for it in normalized_boxes if it["cy"] <= vh * 0.52]
        bottom_items = [it for it in normalized_boxes if it["cy"] > vh * 0.52]
        if len(normalized_boxes) >= 4 and (not top_items or not bottom_items):
            half = len(sorted_by_y) // 2
            top_items = sorted_by_y[:half]
            bottom_items = sorted_by_y[half:]

        top_items.sort(key=lambda x: x["cx"])
        bottom_items.sort(key=lambda x: x["cx"])

        def _estimate_pw(raw_label: str) -> tuple[str, float]:
            disp = raw_label if len(raw_label) <= 24 else raw_label[:23].rstrip() + "…"
            pw = max(68.0 * unit, min(210.0 * unit, len(disp) * font_size * 0.58 + pad_x * 2.0))
            return disp, pw

        def _place_x_row(row: list[dict]) -> tuple[list[float], list[str], list[float]]:
            if not row:
                return [], [], []
            disps: list[str] = []
            pws: list[float] = []
            xs: list[float] = []
            for it in row:
                d, pw = _estimate_pw(it["label"])
                disps.append(d)
                pws.append(pw)
                xs.append(it["cx"])
            gap_x = 10.0 * unit
            for i in range(1, len(xs)):
                need = (pws[i - 1] + pws[i]) / 2.0 + gap_x
                if xs[i] < xs[i - 1] + need:
                    xs[i] = xs[i - 1] + need
            # Re-center row if rightmost pill drifted past vw
            overflow_right = (xs[-1] + pws[-1] / 2.0) - vw
            if overflow_right > 0:
                xs = [x - overflow_right / 2.0 for x in xs]
            return xs, disps, pws

        top_xs, top_disps, top_pws = _place_x_row(top_items)
        bot_xs, bot_disps, bot_pws = _place_x_row(bottom_items)

        top_margin = (pill_h + gap_edge + 14.0 * unit) if top_items else 10.0 * unit
        bottom_margin = (pill_h + gap_edge + 14.0 * unit) if bottom_items else 10.0 * unit

        min_left = 0.0
        max_right = vw
        for cx_val, pw_val in zip(top_xs + bot_xs, top_pws + bot_pws):
            min_left = min(min_left, cx_val - pw_val / 2.0 - 10.0 * unit)
            max_right = max(max_right, cx_val + pw_val / 2.0 + 10.0 * unit)

        new_vx = min_left
        new_vy = -top_margin
        new_vw = max_right - min_left
        new_vh = vh + top_margin + bottom_margin

        def _render_horizontal_row(
            row: list[dict], xs: list[float], disps: list[str], pws: list[float], side: str
        ) -> None:
            for it, pill_cx, disp, pw in zip(row, xs, disps, pws):
                idx = it["index"]
                px = pill_cx - pw / 2.0
                if side == "top":
                    pill_cy = -gap_edge - pill_h / 2.0
                    edge_y = pill_cy + pill_h / 2.0
                    elbow_y = -5.0 * unit
                    ax, ay = it["cx"], it["by"]
                else:
                    pill_cy = vh + gap_edge + pill_h / 2.0
                    edge_y = pill_cy - pill_h / 2.0
                    elbow_y = vh + 5.0 * unit
                    ax, ay = it["cx"], it["by"] + it["bh"]
                py = pill_cy - pill_h / 2.0
                safe_text = html.escape(disp, quote=True)
                safe_title = html.escape(it["label"], quote=True)
                points = f"{pill_cx:.1f},{edge_y:.1f} {pill_cx:.1f},{elbow_y:.1f} {ax:.1f},{ay:.1f}"
                label_nodes.append(
                    f'<g class="diagram-injected-label diagram-added-item" data-part="{idx}" data-side="{side}" role="button" tabindex="0">'
                    f"<title>{safe_title}</title>"
                    f'<polyline class="diagram-label-leader-halo" fill="none" points="{points}" '
                    f'stroke="#ffffff" stroke-opacity="0.85" stroke-width="{3.2 * unit:.2f}" '
                    f'stroke-linecap="round" stroke-linejoin="round" />'
                    f'<polyline class="diagram-label-leader" fill="none" points="{points}" '
                    f'stroke="#222222" stroke-width="{1.5 * unit:.2f}" '
                    f'stroke-linecap="round" stroke-linejoin="round" />'
                    f'<circle class="diagram-label-anchor" cx="{ax:.1f}" cy="{ay:.1f}" '
                    f'r="{2.8 * unit:.2f}" fill="#222222" />'
                    f'<rect class="diagram-label-pill" x="{px:.1f}" y="{py:.1f}" '
                    f'width="{pw:.1f}" height="{pill_h:.1f}" rx="{pill_rx:.1f}" />'
                    f'<text class="diagram-label-text" x="{pill_cx:.1f}" y="{pill_cy + font_size * 0.34:.1f}" '
                    f'text-anchor="middle" font-family="Inter, system-ui, sans-serif" '
                    f'font-size="{font_size:.1f}" font-weight="600">{safe_text}</text>'
                    f"</g>"
                )

        _render_horizontal_row(top_items, top_xs, top_disps, top_pws, "top")
        _render_horizontal_row(bottom_items, bot_xs, bot_disps, bot_pws, "bottom")
        label_nodes.append("</g>")

        base_svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{new_vx:.1f} {new_vy:.1f} {new_vw:.1f} {new_vh:.1f}" '
            f'data-photo-diagram="true" data-photo-w="{vw:.1f}" data-photo-h="{vh:.1f}">'
            f'<image class="diagram-source-photo" href="data:{mime_type};base64,{image_b64}" '
            f'x="0" y="0" width="{vw:.1f}" height="{vh:.1f}" preserveAspectRatio="none" />'
            + "\n".join(hotspot_nodes)
            + "\n"
            + "\n".join(label_nodes)
            + "</svg>"
        )
        return base_svg

    # Standard / portrait aspect ratio: use left & right margin columns pointing to box outer edge
    side_anchors = []
    for it in normalized_boxes:
        side = "left" if it["cx"] <= vw / 2.0 else "right"
        ax = it["bx"] if side == "left" else it["bx"] + it["bw"]
        side_anchors.append(
            {
                "index": it["index"],
                "label": it["label"],
                "anchor_x": ax,
                "anchor_y": it["cy"],
                "side": side,
            }
        )

    base_svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw:.1f} {vh:.1f}" '
        f'data-photo-diagram="true" data-photo-w="{vw:.1f}" data-photo-h="{vh:.1f}">'
        f'<image class="diagram-source-photo" href="data:{mime_type};base64,{image_b64}" '
        f'x="0" y="0" width="{vw:.1f}" height="{vh:.1f}" preserveAspectRatio="none" />'
        + "\n".join(hotspot_nodes)
        + "</svg>"
    )
    return inject_pointed_labels(base_svg, side_anchors)


_SCHEMATIC_ROLE_STYLES: dict[str, tuple[str, str, str, str]] = {
    # role -> (card_fill, card_stroke, badge_color, badge_label)
    "input": ("#fefce8", "#ca8a04", "#854d0e", "INPUT"),
    "core": ("#dbeafe", "#2563eb", "#1e40af", "CORE MODULE"),
    "process": ("#eef2ff", "#4f46e5", "#3730a3", "STAGE"),
    "output": ("#ecfdf5", "#0d9488", "#115e59", "OUTPUT"),
    "loss_or_control": ("#fff1f2", "#e11d48", "#9f1239", "OBJECTIVE"),
}


def build_schematic_svg(title: str, parts: list, edges: list) -> str:
    """Render a clean research-paper block-and-arrow architecture SVG for computational/ML/logical systems."""
    n = len(parts)
    if n == 0:
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 480"></svg>'

    raw_coords = [
        (int(getattr(p, "col", 0) if not isinstance(p, dict) else p.get("col", 0)),
         int(getattr(p, "row", 1) if not isinstance(p, dict) else p.get("row", 1)))
        for p in parts
    ]
    # If all parts defaulted to the exact same cell, arrange them in a clean multi-column flow
    if len(set(raw_coords)) == 1 and n > 1:
        cols_per_row = min(4, n)
        raw_coords = [(i % cols_per_row, 1 + (i // cols_per_row)) for i in range(n)]

    occupied: set[tuple[int, int]] = set()
    placed_grid: list[tuple[int, int]] = []
    row_search_order = [1, 0, 2, 3, 4]
    for c, r in raw_coords:
        c = max(0, min(6, c))
        r = max(0, min(4, r))
        if (c, r) in occupied:
            chosen_r = next((cand for cand in row_search_order if (c, cand) not in occupied), None)
            if chosen_r is not None:
                r = chosen_r
            else:
                while (c, r) in occupied:
                    c += 1
        occupied.add((c, r))
        placed_grid.append((c, r))

    # Compact unused columns and rows so spacing is balanced
    used_cols = sorted({c for c, _ in placed_grid})
    used_rows = sorted({r for _, r in placed_grid})
    col_map = {c: idx for idx, c in enumerate(used_cols)}
    row_map = {r: idx for idx, r in enumerate(used_rows)}
    norm_grid = [(col_map[c], row_map[r]) for c, r in placed_grid]

    num_cols = max(1, len(used_cols))
    num_rows = max(1, len(used_rows))
    if num_cols == 1 and n >= 4:
        # Reshape single tall stack into a readable 2-row flow
        half = (n + 1) // 2
        norm_grid = [(i if i < half else i - half, 0 if i < half else 1) for i in range(n)]
        num_cols = half
        num_rows = 2

    labels = [str(getattr(p, "label", "") if not isinstance(p, dict) else p.get("label", "")) for p in parts]
    roles = [str(getattr(p, "role", "process") if not isinstance(p, dict) else p.get("role", "process")) for p in parts]

    longest_len = max((len(lbl) for lbl in labels), default=12)
    box_w = max(186.0, min(236.0, longest_len * 7.4 + 36.0))
    box_h = 76.0
    gap_x = 88.0
    gap_y = 66.0

    frame_pad_x = 40.0
    frame_pad_top = 52.0
    frame_pad_bottom = 44.0
    outer_margin = 24.0

    grid_w = num_cols * box_w + max(0, num_cols - 1) * gap_x
    grid_h = num_rows * box_h + max(0, num_rows - 1) * gap_y
    frame_w = grid_w + frame_pad_x * 2.0
    frame_h = grid_h + frame_pad_top + frame_pad_bottom
    canvas_w = max(720.0, frame_w + outer_margin * 2.0)
    canvas_h = max(360.0, frame_h + outer_margin * 2.0)

    frame_x = (canvas_w - frame_w) / 2.0
    frame_y = (canvas_h - frame_h) / 2.0
    origin_x = frame_x + frame_pad_x
    origin_y = frame_y + frame_pad_top

    node_boxes: list[dict] = []
    for idx, ((gc, gr), lbl, role) in enumerate(zip(norm_grid, labels, roles)):
        bx = origin_x + gc * (box_w + gap_x)
        by = origin_y + gr * (box_h + gap_y)
        node_boxes.append(
            {
                "index": idx,
                "col": gc,
                "row": gr,
                "label": lbl,
                "role": role,
                "bx": bx,
                "by": by,
                "bw": box_w,
                "bh": box_h,
                "cx": bx + box_w / 2.0,
                "cy": by + box_h / 2.0,
            }
        )

    # Normalize directed edges (fallback to sequential chain if none provided)
    valid_edges: list[tuple[int, int, str]] = []
    seen_pairs: set[tuple[int, int]] = set()
    for e in edges or []:
        u = int(getattr(e, "from_part", -1) if not isinstance(e, dict) else e.get("from_part", -1))
        v = int(getattr(e, "to_part", -1) if not isinstance(e, dict) else e.get("to_part", -1))
        elbl = str(getattr(e, "label", "") if not isinstance(e, dict) else e.get("label", "")).strip()
        if 0 <= u < n and 0 <= v < n and u != v and (u, v) not in seen_pairs:
            seen_pairs.add((u, v))
            valid_edges.append((u, v, elbl))

    if not valid_edges and n > 1:
        ordered_indices = sorted(range(n), key=lambda i: (node_boxes[i]["col"], node_boxes[i]["row"]))
        for a, b in zip(ordered_indices, ordered_indices[1:]):
            valid_edges.append((a, b, ""))

    svg_parts: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {canvas_w:.1f} {canvas_h:.1f}" '
        f'data-schematic-diagram="true">',
        "<defs>",
        '<marker id="schematic-arrow" viewBox="0 0 10 8" refX="8.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">',
        '<path d="M 0 0.5 L 8.5 4 L 0 7.5 z" fill="#475569" />',
        "</marker>",
        '<marker id="schematic-arrow-feedback" viewBox="0 0 10 8" refX="8.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">',
        '<path d="M 0 0.5 L 8.5 4 L 0 7.5 z" fill="#e11d48" />',
        "</marker>",
        "</defs>",
        # Subtle paper-style dashed subsystem boundary box (like RLHF / architecture figures)
        f'<rect class="diagram-schematic-frame" x="{frame_x:.1f}" y="{frame_y:.1f}" '
        f'width="{frame_w:.1f}" height="{frame_h:.1f}" rx="16" '
        f'fill="#f8fafc" fill-opacity="0.7" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="6 4" />',
        f'<text x="{frame_x + 18:.1f}" y="{frame_y + 24:.1f}" fill="#64748b" '
        f'font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="600" '
        f'letter-spacing="0.06em" pointer-events="none">{html.escape(title[:58].upper(), quote=True)}</text>',
    ]

    # Render directed edges beneath node cards
    edge_nodes: list[str] = ['<g class="diagram-schematic-edges" pointer-events="none">']
    out_counts: dict[int, int] = {}
    in_counts: dict[int, int] = {}

    for u, v, elbl in valid_edges:
        nb_u = node_boxes[u]
        nb_v = node_boxes[v]
        out_slot = out_counts.get(u, 0)
        in_slot = in_counts.get(v, 0)
        out_counts[u] = out_slot + 1
        in_counts[v] = in_slot + 1

        y_off_u = ((out_slot % 3) - 0.5 if out_slot > 0 else 0.0) * 10.0
        y_off_v = ((in_slot % 3) - 0.5 if in_slot > 0 else 0.0) * 10.0

        is_feedback = nb_v["col"] < nb_u["col"]
        stroke_col = "#e11d48" if is_feedback else "#475569"
        dash_attr = ' stroke-dasharray="5 3"' if is_feedback else ""
        marker_id = "schematic-arrow-feedback" if is_feedback else "schematic-arrow"

        if nb_v["col"] > nb_u["col"]:
            x1, y1 = nb_u["bx"] + nb_u["bw"], nb_u["cy"] + y_off_u
            x2, y2 = nb_v["bx"] - 3.0, nb_v["cy"] + y_off_v
            if nb_v["col"] > nb_u["col"] + 1 and nb_u["row"] == nb_v["row"]:
                # Skip connection jumping over middle block(s): arch cleanly above or below
                arch_y = (nb_u["by"] - 28.0) if nb_u["row"] == 0 else (nb_u["by"] + nb_u["bh"] + 28.0)
                d_str = f"M {x1:.1f} {y1:.1f} C {x1 + 36:.1f} {arch_y:.1f}, {x2 - 36:.1f} {arch_y:.1f}, {x2:.1f} {y2:.1f}"
                lx, ly = (x1 + x2) / 2.0, (y1 + arch_y * 1.5 + y2) / 3.5
            else:
                mid_x = (x1 + x2) / 2.0
                d_str = f"M {x1:.1f} {y1:.1f} C {mid_x:.1f} {y1:.1f}, {mid_x:.1f} {y2:.1f}, {x2:.1f} {y2:.1f}"
                lx, ly = mid_x, (y1 + y2) / 2.0
        elif nb_v["col"] == nb_u["col"]:
            going_down = nb_v["row"] > nb_u["row"]
            x1 = nb_u["cx"]
            y1 = (nb_u["by"] + nb_u["bh"]) if going_down else nb_u["by"]
            x2 = nb_v["cx"]
            y2 = (nb_v["by"] - 3.0) if going_down else (nb_v["by"] + nb_v["bh"] + 3.0)
            d_str = f"M {x1:.1f} {y1:.1f} L {x2:.1f} {y2:.1f}"
            lx, ly = (x1 + x2) / 2.0, (y1 + y2) / 2.0
        else:
            # Feedback / backward update loop routed cleanly beneath the lower block
            x1, y1 = nb_u["cx"], nb_u["by"] + nb_u["bh"]
            x2, y2 = nb_v["cx"], nb_v["by"] + nb_v["bh"] + 3.0
            loop_y = max(nb_u["by"] + nb_u["bh"], nb_v["by"] + nb_v["bh"]) + 30.0 + (out_slot * 8.0)
            d_str = f"M {x1:.1f} {y1:.1f} C {x1:.1f} {loop_y:.1f}, {x2:.1f} {loop_y:.1f}, {x2:.1f} {y2:.1f}"
            lx, ly = (x1 + x2) / 2.0, loop_y - 6.0

        edge_nodes.append(
            f'<path class="diagram-schematic-edge" d="{d_str}" fill="none" '
            f'stroke="{stroke_col}" stroke-width="1.75"{dash_attr} marker-end="url(#{marker_id})" />'
        )
        if elbl:
            disp_e = elbl if len(elbl) <= 20 else elbl[:19].rstrip() + "…"
            ew = max(38.0, len(disp_e) * 5.6 + 12.0)
            eh = 16.0
            edge_nodes.append(
                f'<rect class="diagram-edge-pill" x="{lx - ew / 2:.1f}" y="{ly - eh / 2:.1f}" '
                f'width="{ew:.1f}" height="{eh:.1f}" rx="4" fill="#ffffff" fill-opacity="0.92" '
                f'stroke="#e2e8f0" stroke-width="0.9" />'
                f'<text x="{lx:.1f}" y="{ly + 3.4:.1f}" text-anchor="middle" '
                f'font-family="Inter, system-ui, sans-serif" font-size="9.8" font-weight="500" '
                f'fill="{stroke_col}">{html.escape(disp_e, quote=True)}</text>'
            )

    edge_nodes.append("</g>")
    svg_parts.extend(edge_nodes)

    # Render interactive architecture module cards + centered clickable <text data-part="i">
    for nb in node_boxes:
        idx = nb["index"]
        fill_c, stroke_c, badge_c, badge_txt = _SCHEMATIC_ROLE_STYLES.get(
            nb["role"], _SCHEMATIC_ROLE_STYLES["process"]
        )
        raw_lbl = nb["label"]
        disp_lbl = raw_lbl if len(raw_lbl) <= 26 else raw_lbl[:25].rstrip() + "…"
        font_sz = 12.5 if len(disp_lbl) <= 20 else 11.4
        safe_lbl = html.escape(disp_lbl, quote=True)
        safe_title = html.escape(raw_lbl, quote=True)

        svg_parts.append(
            f'<rect class="diagram-schematic-box" data-part="{idx}" data-part-shape="{idx}" '
            f'x="{nb["bx"]:.1f}" y="{nb["by"]:.1f}" width="{nb["bw"]:.1f}" height="{nb["bh"]:.1f}" '
            f'rx="12" fill="{fill_c}" stroke="{stroke_c}" stroke-width="1.8">'
            f"<title>{safe_title}</title></rect>"
            f'<text class="diagram-schematic-role" x="{nb["cx"]:.1f}" y="{nb["by"] + 19.0:.1f}" '
            f'text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="9.2" '
            f'font-weight="700" letter-spacing="0.08em" fill="{badge_c}" pointer-events="none">'
            f"{badge_txt}</text>"
            f'<text x="{nb["cx"]:.1f}" y="{nb["by"] + 50.0:.1f}" text-anchor="middle" '
            f'font-family="Inter, system-ui, sans-serif" font-size="{font_sz:.1f}" font-weight="600" '
            f'data-part="{idx}" role="button" tabindex="0">{safe_lbl}</text>'
        )

    svg_parts.append("</svg>")
    return "\n".join(svg_parts)


def raw_svg_fingerprint(svg: str) -> str:
    """Stable hash of an SVG's geometry/markup to detect when Espresso repeats the parent diagram."""
    normalized = re.sub(r"\s+", " ", svg).strip()
    return hashlib.sha256(normalized.encode("utf-8", errors="ignore")).hexdigest()


def zoom_viewbox_to_anchors(svg: str, items: list[dict]) -> str:
    """Crop & clip the SVG artwork tightly around the located sub-part anchors for a true zoom-in."""
    open_match = _SVG_OPEN_RE.search(svg)
    closing = svg.rfind("</svg>")
    if not open_match or closing == -1 or not items:
        return svg

    vx, vy, vw, vh = parse_viewbox(svg)
    xs = [max(vx, min(vx + vw, float(it["anchor_x"]))) for it in items]
    ys = [max(vy, min(vy + vh, float(it["anchor_y"]))) for it in items]

    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    span_x = max_x - min_x
    span_y = max_y - min_y

    # Pad around the sub-part cluster while ensuring a clear zoom-in (45%..78% of original width/height)
    pad_x = max(vw * 0.16, span_x * 0.35)
    pad_y = max(vh * 0.20, span_y * 0.40)

    target_w = max(vw * 0.45, min(vw * 0.78, span_x + 2 * pad_x))
    target_h = max(vh * 0.45, min(vh * 0.78, span_y + 2 * pad_y))
    cx = (min_x + max_x) / 2.0
    cy = (min_y + max_y) / 2.0

    crop_x = max(vx, min(vx + vw - target_w, cx - target_w / 2.0))
    crop_y = max(vy, min(vy + vh - target_h, cy - target_h / 2.0))

    attrs = open_match.group(1)
    new_vb_attr = f'viewBox="{crop_x:.1f} {crop_y:.1f} {target_w:.1f} {target_h:.1f}"'
    if _VIEWBOX_RE.search(attrs):
        attrs = _VIEWBOX_RE.sub(new_vb_attr, attrs, count=1)
    else:
        attrs = f"{attrs} {new_vb_attr}"
    attrs = re.sub(r'\s+(?:width|height)\s*=\s*["\'][^"\']*["\']', "", attrs, flags=re.IGNORECASE)

    inner = svg[open_match.end() : closing]
    clip_id = "diagram-zoom-clip"
    clipped_inner = (
        f'<defs><clipPath id="{clip_id}">'
        f'<rect x="{crop_x:.1f}" y="{crop_y:.1f}" width="{target_w:.1f}" height="{target_h:.1f}" />'
        f"</clipPath></defs>"
        f'<g clip-path="url(#{clip_id})">{inner}</g>'
    )
    return f"<svg{attrs}>{clipped_inner}</svg>"


def tag_parts(svg: str, labels: list[str]) -> tuple[str, list[str], set[int]]:
    """Backwards-compatible helper: tags native labels and places any missing ones with default anchors."""
    tagged, svg_labels, found, _ = tag_native_parts(svg, labels)
    missing = [(i, label) for i, label in enumerate(labels) if i not in found]
    if missing:
        vx, vy, vw, vh = parse_viewbox(tagged)
        n = len(missing)
        items = []
        for pos, (idx, label) in enumerate(missing):
            side = "left" if pos < n // 2 else "right"
            ax = vx + (vw * 0.32 if side == "left" else vw * 0.68)
            ay = vy + vh * (0.2 + 0.6 * (pos / max(n - 1, 1)))
            items.append({"index": idx, "label": label, "anchor_x": ax, "anchor_y": ay, "side": side})
            found.add(idx)
            svg_labels.append(label)
        tagged = inject_pointed_labels(tagged, items)
    return tagged, svg_labels, found
