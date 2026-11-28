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
import xml.etree.ElementTree as ET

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


def sanitize(svg: str) -> str:
    m = _SVG_EXTRACT_RE.search(svg)
    if m:
        svg = m.group(0)
    svg = re.sub(r"<script\b.*?</script>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"<foreignObject\b.*?</foreignObject>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"\son\w+\s*=\s*(\"[^\"]*\"|'[^']*')", "", svg, flags=re.IGNORECASE)
    svg = re.sub(r"(href\s*=\s*[\"'])\s*javascript:[^\"']*", r"\1#", svg, flags=re.IGNORECASE)
    return svg


_SYNONYM_PAIRS = [
    ("bicuspid", "mitral"),
    ("bicuspid valve", "mitral valve"),
    ("combustor", "combustion chamber"),
    ("erythrocyte", "red blood cell"),
    ("leukocyte", "white blood cell"),
    ("thrombocyte", "platelet"),
    ("tympanic membrane", "eardrum"),
    ("trachea", "windpipe"),
    ("larynx", "voice box"),
    ("oesophagus", "esophagus"),
]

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
    if len(s) > 4 and s.endswith("ies"):
        return s[:-3] + "y"
    if len(s) > 3 and s.endswith("es"):
        return s[:-2]
    if len(s) > 3 and s.endswith("s"):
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


def _float_attr(el: ET.Element, name: str, default: float = 0.0) -> float:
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


def _element_bbox(tag: str, el: ET.Element) -> tuple[float, float, float, float] | None:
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
        root = ET.fromstring(svg)
    except ET.ParseError:
        return "\n".join(lines)

    shapes: list[tuple[float, str]] = []
    texts: list[str] = []

    def _walk(
        el: ET.Element,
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


def tag_native_parts(
    svg: str,
    labels: list[str],
    *,
    promote_unplanned: bool = False,
    diagram_topic: str = "",
) -> tuple[str, list[str], set[int], list[str]]:
    """Tag <text> nodes matching planned labels, and optionally promote any extra real SVG labels as lazy parts."""
    found: set[int] = set()
    svg_labels: list[str] = []
    extra_labels: list[str] = []
    extra_index_by_key: dict[str, int] = {}
    topic_canon = _canonical(diagram_topic) if diagram_topic else ""

    def replace(m: re.Match) -> str:
        attrs, inner = m.group(1), m.group(2)
        text = re.sub(r"\s+", " ", _TAG_RE.sub(" ", inner)).strip()
        if text:
            svg_labels.append(text)
        i = _match(text, labels)
        if i >= 0:
            found.add(i)
            return f'<text{attrs} data-part="{i}" role="button" tabindex="0">{inner}</text>'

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
                return f'<text{attrs} data-part="{new_idx}" role="button" tabindex="0">{inner}</text>'

        return m.group(0)

    return _TEXT_RE.sub(replace, svg), svg_labels, found, extra_labels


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

    font_size = 13.0 * unit
    pill_h = 30.0 * unit
    pill_rx = 9.0 * unit
    gap_edge = 22.0 * unit

    def _col_width(col: list[dict]) -> float:
        if not col:
            return 0.0
        longest = max(len(x["label"]) for x in col)
        pill_w = max(112.0, min(215.0, longest * 7.6 + 34.0)) * unit
        return pill_w + gap_edge + 14.0 * unit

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

    def _place_y_positions(col: list[dict]) -> list[float]:
        """Keep pills close to their target anchor_y while preventing pill collisions."""
        n = len(col)
        if n == 0:
            return []
        min_gap = pill_h + 12.0 * unit
        min_y = vy + pill_h / 2.0 + 10.0 * unit
        max_y = vy + vh - pill_h / 2.0 - 10.0 * unit
        ys = [max(min_y, min(max_y, item["anchor_y"])) for item in col]
        # Push overlapping pills apart downward, then clamp upward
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

    def _render_column(col: list[dict], side: str) -> None:
        ys = _place_y_positions(col)
        for item, cy in zip(col, ys):
            idx = item["index"]
            raw_label = item["label"]
            ax, ay = item["anchor_x"], item["anchor_y"]
            display = raw_label if len(raw_label) <= 24 else raw_label[:23].rstrip() + "…"
            pill_w = max(108.0, min(210.0, len(display) * 7.5 + 32.0)) * unit
            py = cy - pill_h / 2.0
            dot_r = 3.2 * unit

            if side == "left":
                px = vx - gap_edge - pill_w
                edge_x = px + pill_w
                elbow_x = vx - 6.0 * unit
            else:
                px = vx + vw + gap_edge
                edge_x = px
                elbow_x = vx + vw + 6.0 * unit

            dot_cx = px + 12.0 * unit
            text_x = px + 22.0 * unit
            safe_text = html.escape(display, quote=True)
            safe_title = html.escape(raw_label, quote=True)

            # Elbow polyline from pill -> margin elbow -> exact (anchor_x, anchor_y) on the item
            points = f"{edge_x:.1f},{cy:.1f} {elbow_x:.1f},{cy:.1f} {ax:.1f},{ay:.1f}"
            nodes.append(
                f'<g class="diagram-injected-label" data-part="{idx}" role="button" tabindex="0">'
                f"<title>{safe_title}</title>"
                f'<polyline class="diagram-label-leader-halo" fill="none" points="{points}" '
                f'stroke="#ffffff" stroke-opacity="0.85" stroke-width="{3.4 * unit:.2f}" '
                f'stroke-linecap="round" stroke-linejoin="round" />'
                f'<polyline class="diagram-label-leader" fill="none" points="{points}" '
                f'stroke="#464554" stroke-width="{1.6 * unit:.2f}" '
                f'stroke-dasharray="{4 * unit:.1f} {3 * unit:.1f}" '
                f'stroke-linecap="round" stroke-linejoin="round" />'
                f'<circle class="diagram-label-anchor-ring" cx="{ax:.1f}" cy="{ay:.1f}" '
                f'r="{6.2 * unit:.2f}" fill="#ffffff" fill-opacity="0.9" '
                f'stroke="#4338ca" stroke-width="{2.0 * unit:.2f}" />'
                f'<circle class="diagram-label-anchor" cx="{ax:.1f}" cy="{ay:.1f}" '
                f'r="{2.8 * unit:.2f}" fill="#4338ca" />'
                f'<rect class="diagram-label-pill" x="{px:.1f}" y="{py:.1f}" '
                f'width="{pill_w:.1f}" height="{pill_h:.1f}" rx="{pill_rx:.1f}" />'
                f'<circle class="diagram-label-dot" cx="{dot_cx:.1f}" cy="{cy:.1f}" '
                f'r="{dot_r:.2f}" />'
                f'<text class="diagram-label-text" x="{text_x:.1f}" y="{cy + font_size * 0.35:.1f}" '
                f'font-family="Inter, system-ui, sans-serif" font-size="{font_size:.1f}" '
                f'font-weight="600">{safe_text}</text>'
                f"</g>"
            )

    _render_column(left_items, "left")
    _render_column(right_items, "right")
    nodes.append("</g>")

    closing = svg.rfind("</svg>")
    if closing == -1:
        return svg
    return svg[:closing] + "\n" + "\n".join(nodes) + "\n" + svg[closing:]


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
