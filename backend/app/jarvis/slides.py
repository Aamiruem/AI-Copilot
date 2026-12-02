"""JARVIS presentation maker: "make a presentation about X" -> a downloadable PowerPoint (.pptx).

Idea from JARVIS-MARK5's Powerpointer module (github.com/Likhithsai2580/JARVIS-MARK5, MIT; Powerpointer itself is
Apache-2.0): the language model writes the deck as structured text and a builder turns it into slides. Re-implemented
here without its dependencies: the outline comes from JARVIS's own local-first engines (no unofficial GPT proxies),
falls back to the Wikipedia article when no model is available, and the .pptx is written directly as Office Open XML
with the standard library (no python-pptx / lxml, which some Windows Application Control policies block).
"""

import html
import io
import re
import zipfile
from datetime import UTC, datetime
from urllib.parse import quote

import httpx

from . import engines

UA = {"User-Agent": "Autopilot-Jarvis/1.0 (presentation maker)"}
SKIP_SECTIONS = {
    "see also", "references", "external links", "notes", "further reading", "bibliography", "sources",
    "citations", "footnotes", "explanatory notes", "works cited", "gallery", "notes and references",
}

PROMPT = """You write slide decks. Answer ONLY with the deck in this exact format, nothing before or after it:

# Deck title
> One-line subtitle

## Slide title
- point (one short sentence, under 120 characters)
- point
- point

Rules: {n} content slides after the title. The first content slide is "Overview"; the last is "Summary" (key
takeaways). 3 to 5 points per slide. Short slide titles. Plain facts, no markdown inside points, no numbering."""


# ---------------------------------------------------------------- outline
def parse_outline(text: str) -> dict:
    """Parse the model's '# title / > subtitle / ## slide / - point' text (tolerant of small-model noise)."""
    deck = {"title": "", "subtitle": "", "slides": []}
    for raw in text.splitlines():
        line = raw.strip().strip("*").strip()
        if not line or line.startswith("```"):
            continue
        if m := re.match(r"^#\s+(?:title:\s*)?(.+)$", line, re.I):
            if not deck["title"]:
                deck["title"] = m.group(1).strip()
        elif m := re.match(r"^(?:##+|#?\s*slide\s*\d*\s*[:.-])\s*(?:header:\s*)?(.+)$", line, re.I):
            deck["slides"].append({"title": m.group(1).strip().strip(":"), "bullets": []})
        elif m := re.match(r"^>\s*(.+)$", line):
            if not deck["slides"]:
                deck["subtitle"] = m.group(1).strip()
        elif m := re.match(r"^(?:[-*•–]|\d+[.)])\s+(.+)$", line):
            if deck["slides"]:
                deck["slides"][-1]["bullets"].append(m.group(1).strip())
        elif deck["slides"] and len(line) > 3 and not line.lower().startswith(("content:", "#")):
            deck["slides"][-1]["bullets"].append(line)
    deck["slides"] = [s for s in deck["slides"] if s["title"] and s["bullets"]]
    for s in deck["slides"]:
        s["bullets"] = [_clip(b, 170) for b in s["bullets"][:6]]
        s["title"] = _clip(re.sub(r"^(?:slide\s*\d*|\d+)\s*[:.)\-–]\s*", "", s["title"], flags=re.I) or s["title"], 70)
    return deck


def _clip(text: str, n: int) -> str:
    text = re.sub(r"\s+", " ", re.sub(r"\*\*|__|`", "", text)).strip()
    return text if len(text) <= n else text[: n - 1].rsplit(" ", 1)[0] + "…"


def _sentences(text: str, k: int) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"“(])", re.sub(r"\s+", " ", text).strip())
    return [_clip(p, 170) for p in parts if len(p) > 25][:k]


async def wikipedia_outline(topic: str, n: int) -> dict | None:
    """Build a deck from the Wikipedia article: intro -> Overview, each main section -> one slide."""
    async with httpx.AsyncClient(timeout=15, headers=UA) as c:
        s = await c.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action": "opensearch", "search": topic, "limit": 1, "format": "json"},
        )
        hits = s.json()[1] if s.status_code == 200 else []
        if not hits:
            return None
        title = hits[0]
        r = await c.get(
            "https://en.wikipedia.org/w/api.php",
            params={
                "action": "query", "prop": "extracts", "explaintext": 1, "exsectionformat": "wiki",
                "redirects": 1, "titles": title, "format": "json",
            },
        )
    pages = (r.json().get("query") or {}).get("pages") or {} if r.status_code == 200 else {}
    text = next(iter(pages.values()), {}).get("extract", "")
    if not text:
        return None
    chunks = re.split(r"^==\s*([^=].*?)\s*==\s*$", text, flags=re.M)
    intro, sections = chunks[0], list(zip(chunks[1::2], chunks[2::2], strict=False))
    slides = []
    if pts := _sentences(intro, 4):
        slides.append({"title": "Overview", "bullets": pts})
    for head, body in sections:
        if len(slides) >= n - 1:
            break
        if head.strip().lower() in SKIP_SECTIONS:
            continue
        body = re.sub(r"^===+.*?===+\s*$", "", body, flags=re.M)
        if pts := _sentences(body, 4):
            slides.append({"title": _clip(head, 70), "bullets": pts})
    if not slides:
        return None
    url = f"https://en.wikipedia.org/wiki/{quote(title.replace(' ', '_'))}"
    slides.append({"title": "Sources", "bullets": [f"Wikipedia: {title}", url]})
    return {"title": title, "subtitle": "A JARVIS briefing", "slides": slides, "source": "wikipedia", "url": url}


async def make_outline(topic: str, n: int, s=None) -> dict:
    """Outline from the language model (local first); Wikipedia when no model answers usefully."""
    msgs = [
        {"role": "system", "content": PROMPT.format(n=n)},
        {"role": "user", "content": f"Make a presentation about: {topic}"},
    ]
    policy = getattr(s, "policy", "local_first")
    ans = await engines.answer(msgs, policy, False, getattr(s, "local_model", ""))
    if ans.engine != "none":
        deck = parse_outline(ans.text)
        if len(deck["slides"]) >= 3:
            if len(deck["slides"]) > n:  # small models overshoot: keep the first slides and the closing summary
                deck["slides"] = deck["slides"][: n - 1] + deck["slides"][-1:]
            deck["title"] = deck["title"] or topic.title()
            deck["subtitle"] = deck["subtitle"] or "A JARVIS briefing"
            deck["source"], deck["model"] = "ai", ans.model
            return deck
    try:
        deck = await wikipedia_outline(topic, n)
    except httpx.HTTPError:
        deck = None
    if deck:
        return deck
    raise LookupError(
        f"I couldn't build a presentation about “{topic}”: no language model answered and Wikipedia has no article on it."
    )


# ---------------------------------------------------------------- .pptx writer
W, H = 12192000, 6858000  # 16:9, EMU
NAVY, PANEL, CYAN, WHITE, MUTED = "0B1220", "111B2E", "22D3EE", "F1F5F9", "94A3B8"
NS = (
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
)
XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CORE_REL = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties"
EMPTY_TREE = (
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/>'
    "</a:xfrm></p:grpSpPr>"
)


def _esc(t: str) -> str:
    return html.escape(t, quote=False)


def _rect(sid: int, x: int, y: int, w: int, h: int, color: str) -> str:
    return (
        f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="Shape {sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'
        f'<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
        "<a:ln><a:noFill/></a:ln></p:spPr></p:sp>"
    )


def _text(sid: int, x: int, y: int, w: int, h: int, paras: list[str], size: int, color: str, *,
          bold: bool = False, bullets: bool = False, anchor: str = "t") -> str:
    ps = []
    for t in paras:
        ppr = (
            '<a:pPr marL="342900" indent="-342900"><a:spcBef><a:spcPts val="900"/></a:spcBef>'
            f'<a:buClr><a:srgbClr val="{CYAN}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="&#8226;"/></a:pPr>'
            if bullets
            else "<a:pPr><a:buNone/></a:pPr>"
        )
        ps.append(
            f'<a:p>{ppr}<a:r><a:rPr lang="en-US" sz="{size * 100}" b="{1 if bold else 0}" dirty="0">'
            f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr>'
            f"<a:t>{_esc(t)}</a:t></a:r></a:p>"
        )
    return (
        f'<p:sp><p:nvSpPr><p:cNvPr id="{sid}" name="Text {sid}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
        f'<p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
        f'<p:txBody><a:bodyPr wrap="square" lIns="0" rIns="0" anchor="{anchor}"><a:normAutofit/></a:bodyPr>'
        f'<a:lstStyle/>{"".join(ps)}</p:txBody></p:sp>'
    )


def _slide(shapes: list[str]) -> str:
    return (
        f"{XML}<p:sld {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"{NAVY}\"/></a:solidFill>"
        f"<a:effectLst/></p:bgPr></p:bg><p:spTree>{EMPTY_TREE}{''.join(shapes)}</p:spTree></p:cSld>"
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
    )


def _title_slide(title: str, subtitle: str, stamp: str) -> str:
    return _slide([
        _rect(2, 0, 0, 228600, H, CYAN),
        _text(3, 914400, 1900000, W - 1828800, 1600000, [title], 44, WHITE, bold=True, anchor="b"),
        _rect(4, 914400, 3650000, 1371600, 45720, CYAN),
        _text(5, 914400, 3850000, W - 1828800, 900000, [subtitle], 22, MUTED),
        _text(6, 914400, H - 900000, W - 1828800, 400000, [stamp], 12, MUTED),
    ])


def _content_slide(idx: int, total: int, title: str, bullets: list[str]) -> str:
    longest = max((len(b) for b in bullets), default=0)
    size = 22 if len(bullets) <= 3 and longest < 110 else 20 if len(bullets) <= 4 else 18
    return _slide([
        _rect(2, 0, 0, W, 1188720, PANEL),
        _rect(3, 0, 1188720, W, 36576, CYAN),
        _text(4, 685800, 260000, W - 1371600, 760000, [title], 32, WHITE, bold=True, anchor="ctr"),
        _text(5, 685800, 1600000, W - 1371600, H - 2400000, bullets, size, WHITE, bullets=True),
        _text(6, W - 2286000, H - 640000, 1600200, 380000, [f"{idx} / {total}"], 12, MUTED),
    ])


THEME = (
    f'{XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Jarvis">'
    '<a:themeElements><a:clrScheme name="Jarvis">'
    '<a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>'
    f'<a:dk2><a:srgbClr val="{NAVY}"/></a:dk2><a:lt2><a:srgbClr val="{WHITE}"/></a:lt2>'
    f'<a:accent1><a:srgbClr val="{CYAN}"/></a:accent1><a:accent2><a:srgbClr val="6366F1"/></a:accent2>'
    '<a:accent3><a:srgbClr val="A855F7"/></a:accent3><a:accent4><a:srgbClr val="F59E0B"/></a:accent4>'
    '<a:accent5><a:srgbClr val="10B981"/></a:accent5><a:accent6><a:srgbClr val="EF4444"/></a:accent6>'
    '<a:hlink><a:srgbClr val="38BDF8"/></a:hlink><a:folHlink><a:srgbClr val="A78BFA"/></a:folHlink>'
    '</a:clrScheme><a:fontScheme name="Jarvis">'
    '<a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>'
    '<a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>'
    '</a:fontScheme><a:fmtScheme name="Jarvis"><a:fillStyleLst>'
    + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' * 3
    + "</a:fillStyleLst><a:lnStyleLst>"
    + '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>' * 3
    + "</a:lnStyleLst><a:effectStyleLst>"
    + "<a:effectStyle><a:effectLst/></a:effectStyle>" * 3
    + "</a:effectStyleLst><a:bgFillStyleLst>"
    + '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>' * 3
    + "</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"
)
CLRMAP = (
    'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
    'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'
)
MASTER = (
    f"{XML}<p:sldMaster {NS}><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg>"
    f"<p:spTree>{EMPTY_TREE}</p:spTree></p:cSld><p:clrMap {CLRMAP}/>"
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
    "<p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>"
)
LAYOUT = (
    f'{XML}<p:sldLayout {NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>{EMPTY_TREE}</p:spTree>'
    "</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
)


def _rels(items: list[tuple[str, str, str]]) -> str:
    body = "".join(
        f'<Relationship Id="{i}" Type="{t if t.startswith("http") else f"{REL}/{t}"}" Target="{tg}"/>'
        for i, t, tg in items
    )
    return f'{XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{body}</Relationships>'


def build_pptx(deck: dict) -> bytes:
    """Write the deck as a .pptx (Office Open XML) with a dark JARVIS theme: title slide + one slide per section."""
    content = deck["slides"]
    total = len(content) + 1
    stamp = f"Generated by JARVIS · Autopilot · {datetime.now(UTC):%d %b %Y}"
    slides = [_title_slide(_clip(deck["title"], 90), _clip(deck.get("subtitle") or "", 140), stamp)]
    slides += [_content_slide(i + 2, total, s["title"], s["bullets"]) for i, s in enumerate(content)]

    ct_slides = "".join(
        f'<Override PartName="/ppt/slides/slide{i}.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>'
        for i in range(1, len(slides) + 1)
    )
    content_types = (
        f'{XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/ppt/presentation.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
        '<Override PartName="/ppt/slideMasters/slideMaster1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
        '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
        '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '<Override PartName="/docProps/app.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        f"{ct_slides}</Types>"
    )
    sld_ids = "".join(f'<p:sldId id="{255 + i}" r:id="rId{i + 2}"/>' for i in range(1, len(slides) + 1))
    presentation = (
        f'{XML}<p:presentation {NS} saveSubsetFonts="1">'
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
        f'<p:sldIdLst>{sld_ids}</p:sldIdLst><p:sldSz cx="{W}" cy="{H}"/><p:notesSz cx="6858000" cy="9144000"/>'
        "</p:presentation>"
    )
    pres_rels = [("rId1", "slideMaster", "slideMasters/slideMaster1.xml"), ("rId2", "theme", "theme/theme1.xml")]
    pres_rels += [(f"rId{i + 2}", "slide", f"slides/slide{i}.xml") for i in range(1, len(slides) + 1)]
    now = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    core = (
        f'{XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        f"<dc:title>{_esc(deck['title'])}</dc:title><dc:creator>JARVIS (Autopilot)</dc:creator>"
        f'<dcterms:created xsi:type="dcterms:W3CDTF">{now}</dcterms:created>'
        f'<dcterms:modified xsi:type="dcterms:W3CDTF">{now}</dcterms:modified></cp:coreProperties>'
    )
    app = (
        f'{XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        f"<Application>Autopilot JARVIS</Application><Slides>{len(slides)}</Slides></Properties>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types)
        z.writestr("_rels/.rels", _rels([
            ("rId1", "officeDocument", "ppt/presentation.xml"),
            ("rId2", CORE_REL, "docProps/core.xml"),
            ("rId3", "extended-properties", "docProps/app.xml"),
        ]))
        z.writestr("docProps/core.xml", core)
        z.writestr("docProps/app.xml", app)
        z.writestr("ppt/presentation.xml", presentation)
        z.writestr("ppt/_rels/presentation.xml.rels", _rels(pres_rels))
        z.writestr("ppt/theme/theme1.xml", THEME)
        z.writestr("ppt/slideMasters/slideMaster1.xml", MASTER)
        z.writestr("ppt/slideMasters/_rels/slideMaster1.xml.rels", _rels([
            ("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"), ("rId2", "theme", "../theme/theme1.xml"),
        ]))
        z.writestr("ppt/slideLayouts/slideLayout1.xml", LAYOUT)
        z.writestr("ppt/slideLayouts/_rels/slideLayout1.xml.rels",
                   _rels([("rId1", "slideMaster", "../slideMasters/slideMaster1.xml")]))
        for i, xml in enumerate(slides, 1):
            z.writestr(f"ppt/slides/slide{i}.xml", xml)
            z.writestr(f"ppt/slides/_rels/slide{i}.xml.rels",
                       _rels([("rId1", "slideLayout", "../slideLayouts/slideLayout1.xml")]))
    return buf.getvalue()


def filename(title: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-")[:60] or "presentation"
    return f"{slug}.pptx"
