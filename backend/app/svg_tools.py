"""Make the SVG safe to inline and make its labels clickable.

The front-end puts the SVG straight into the page, so we strip anything executable
(Espresso says it sends none, but we don't trust input we didn't write), then tag
each <text> that matches a part with data-part="<index>" so React can attach clicks.
"""
import re

_TEXT_RE = re.compile(r"<text\b([^>]*)>(.*?)</text>", re.DOTALL | re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")


def sanitize(svg: str) -> str:
    svg = re.sub(r"<script\b.*?</script>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"<foreignObject\b.*?</foreignObject>", "", svg, flags=re.DOTALL | re.IGNORECASE)
    svg = re.sub(r"\son\w+\s*=\s*(\"[^\"]*\"|'[^']*')", "", svg, flags=re.IGNORECASE)
    svg = re.sub(r"(href\s*=\s*[\"'])\s*javascript:[^\"']*", r"\1#", svg, flags=re.IGNORECASE)
    return svg


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def _match(text: str, labels: list[str]) -> int:
    t = _norm(text)
    if len(t) < 3:
        return -1
    for i, label in enumerate(labels):  # exact match first
        if t == _norm(label):
            return i
    for i, label in enumerate(labels):  # then a label split over two lines, or extra words
        n = _norm(label)
        if (t in n and len(t) >= 4) or n in t:
            return i
    return -1


def tag_parts(svg: str, labels: list[str]) -> tuple[str, list[str], set[int]]:
    """Returns (tagged svg, every text label in the svg, indexes of parts found)."""
    found: set[int] = set()
    svg_labels: list[str] = []

    def replace(m: re.Match) -> str:
        attrs, inner = m.group(1), m.group(2)
        text = _TAG_RE.sub(" ", inner).strip()
        if text:
            svg_labels.append(text)
        i = _match(text, labels)
        if i < 0:
            return m.group(0)
        found.add(i)
        return f'<text{attrs} data-part="{i}">{inner}</text>'

    return _TEXT_RE.sub(replace, svg), svg_labels, found
