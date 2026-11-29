"""Branded graphics rendered with Pillow: single posters and carousels (PNG slides plus a PDF for LinkedIn).

Every design is drawn from the brand colours and text the owner entered, at each platform's recommended size.
Text is auto-fitted (wrapped, then shrunk) so it stays readable on a phone and never runs off the canvas.
"""
from __future__ import annotations

import io
import math
import re
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SIZES: dict[str, tuple[int, int, str]] = {
    "square": (1080, 1080, "Square 1:1 — Instagram, Facebook, LinkedIn"),
    "portrait": (1080, 1350, "Portrait 4:5 — Instagram feed"),
    "landscape": (1200, 627, "Landscape 1.91:1 — LinkedIn, Facebook, Bluesky"),
    "x": (1600, 900, "Wide 16:9 — X"),
    "pinterest": (1000, 1500, "Tall 2:3 — Pinterest"),
    "youtube": (1280, 720, "YouTube thumbnail 16:9"),
    "story": (1080, 1920, "Story / reel cover 9:16"),
    "carousel": (1080, 1350, "Carousel slides 4:5 — Instagram, LinkedIn (PDF)"),
}
TEMPLATES = ("headline", "tips", "quote", "announcement")
DEFAULT_COLORS = {"primary": "#6366F1", "secondary": "#06B6D4", "accent": "#F472B6", "background": "#0B1020",
                  "text": "#F8FAFC"}

_BOLD = ("C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf",
         "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
         "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
         "/System/Library/Fonts/Supplemental/Arial Bold.ttf")
_REGULAR = ("C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
            "/System/Library/Fonts/Supplemental/Arial.ttf")
_DEVANAGARI = ("C:/Windows/Fonts/Nirmala.ttc", "C:/Windows/Fonts/NirmalaB.ttc",
               "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf",
               "/usr/share/fonts/truetype/lohit-devanagari/Lohit-Devanagari.ttf")


@lru_cache(maxsize=64)
def _font(size: int, bold: bool = True, devanagari: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in (_DEVANAGARI if devanagari else ()) + (_BOLD if bold else _REGULAR):
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    return ImageFont.load_default(size=size)


def _hex(value: str, fallback: str) -> tuple[int, int, int]:
    v = (value or fallback).lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", v):
        v = fallback.lstrip("#")
    return tuple(int(v[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def _mix(a, b, t: float):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def _luminance(c) -> float:
    def ch(x):
        x /= 255
        return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in c)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _readable_on(bg) -> tuple[int, int, int]:
    return (15, 23, 42) if _luminance(bg) > 0.45 else (248, 250, 252)


def _has_devanagari(text: str) -> bool:
    return any("ऀ" <= ch <= "ॿ" for ch in text or "")


def _wrap(draw: ImageDraw.ImageDraw, text: str, font, width: int) -> list[str]:
    lines: list[str] = []
    for para in (text or "").split("\n"):
        words, line = para.split(), ""
        for w in words:
            trial = f"{line} {w}".strip()
            if draw.textlength(trial, font=font) <= width or not line:
                line = trial
            else:
                lines.append(line)
                line = w
        lines.append(line)
    return [ln for ln in lines if ln is not None]


def _fit(draw, text: str, width: int, max_height: int, start: int, minimum: int, bold: bool = True,
         spacing: float = 1.18):
    """Largest font size (from `start` down) at which `text` fits the box."""
    dev = _has_devanagari(text)
    size = start
    while size >= minimum:
        font = _font(size, bold, dev)
        lines = _wrap(draw, text, font, width)
        height = math.ceil(len(lines) * size * spacing)
        if height <= max_height and all(draw.textlength(ln, font=font) <= width for ln in lines):
            return font, lines, size
        size -= 2
    font = _font(minimum, bold, dev)
    lines = _wrap(draw, text, font, width)
    max_lines = max(1, int(max_height // (minimum * spacing)))
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        lines[-1] = lines[-1].rstrip(" .,") + "…"
    return font, lines, minimum


def _draw_lines(draw, lines, font, size, x, y, fill, spacing: float = 1.18) -> int:
    for ln in lines:
        draw.text((x, y), ln, font=font, fill=fill)
        y += round(size * spacing)
    return y


def _background(w: int, h: int, colors: dict) -> Image.Image:
    bg = _hex(colors.get("background"), DEFAULT_COLORS["background"])
    primary = _hex(colors.get("primary"), DEFAULT_COLORS["primary"])
    secondary = _hex(colors.get("secondary"), DEFAULT_COLORS["secondary"])
    img = Image.new("RGB", (w, h), bg)
    # soft diagonal gradient from the background towards the primary colour
    side = math.ceil(math.hypot(w, h))  # rotate a square larger than the canvas, then crop: no empty corners
    big = Image.linear_gradient("L").resize((side, side)).rotate(-35, resample=Image.BICUBIC)
    left, top_ = (side - w) // 2, (side - h) // 2
    grad = big.crop((left, top_, left + w, top_ + h))
    tint = Image.new("RGB", (w, h), _mix(bg, primary, 0.35))
    img = Image.composite(tint, img, grad.point(lambda v: int(v * 0.85)))
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    r = int(max(w, h) * 0.42)
    for i in range(18, 0, -1):  # blurred circles without a blur filter: stacked low-alpha discs
        alpha = int(10 + i * 1.2)
        rr = int(r * i / 18)
        g.ellipse((w - rr * 0.9 - rr, -rr * 0.6 - rr * 0.2, w - rr * 0.9 + rr, -rr * 0.6 + rr * 1.8),
                  fill=(*secondary, alpha // 3))
        g.ellipse((-rr * 0.7, h - rr * 0.9, -rr * 0.7 + rr * 1.6, h - rr * 0.9 + rr * 1.6), fill=(*primary, alpha // 3))
    img = Image.alpha_composite(img.convert("RGBA"), glow)
    # subtle dotted grid
    d = ImageDraw.Draw(img)
    step = max(36, w // 24)
    dot = (*_readable_on(bg), 22)
    for yy in range(step, h, step):
        for xx in range(step, w, step):
            d.point((xx, yy), fill=dot)
    return img


def _badge(draw, img, x: int, y: int, size: int, brand: dict, colors: dict) -> int:
    """Logo badge (initials in a rounded square) plus the company name. Returns the badge bottom."""
    primary = _hex(colors.get("primary"), DEFAULT_COLORS["primary"])
    accent = _hex(colors.get("secondary"), DEFAULT_COLORS["secondary"])
    text_c = _hex(colors.get("text"), DEFAULT_COLORS["text"])
    logo = (brand.get("logo_text") or "".join(w[0] for w in (brand.get("company") or "AI").split()[:2])).upper()[:3]
    tile = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad = Image.linear_gradient("L").rotate(-45).resize((size, size))
    fill = Image.composite(Image.new("RGBA", (size, size), (*accent, 255)),
                           Image.new("RGBA", (size, size), (*primary, 255)), grad)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=size // 4, fill=255)
    tile.paste(fill, (0, 0), mask)
    td = ImageDraw.Draw(tile)
    font, _, fs = _fit(td, logo, int(size * 0.78), int(size * 0.6), int(size * 0.5), 10)
    tw = td.textlength(logo, font=font)
    td.text(((size - tw) / 2, (size - fs * 1.18) / 2 + fs * 0.02), logo, font=font, fill=(255, 255, 255))
    img.alpha_composite(tile, (x, y))
    name = brand.get("company") or brand.get("person_name") or ""
    if name:
        f = _font(max(14, int(size * 0.42)), True, _has_devanagari(name))
        draw.text((x + size + int(size * 0.32), y + size / 2), name, font=f, fill=text_c, anchor="lm")
    return y + size


def _footer(draw, w: int, h: int, pad: int, brand: dict, colors: dict, page: str = "") -> None:
    text_c = _hex(colors.get("text"), DEFAULT_COLORS["text"])
    muted = _mix(text_c, _hex(colors.get("background"), DEFAULT_COLORS["background"]), 0.35)
    primary = _hex(colors.get("primary"), DEFAULT_COLORS["primary"])
    size = max(16, int(min(w, h) * 0.024))
    f = _font(size, False)
    y = h - pad - size
    draw.line((pad, y - size, w - pad, y - size), fill=(*primary, 160), width=max(2, size // 8))
    left = (brand.get("website") or "").replace("https://", "").replace("http://", "").rstrip("/")
    right = page or brand.get("tagline") or ""
    if left:
        draw.text((pad, y), left, font=f, fill=muted)
    if right:
        fr = _font(size, False, _has_devanagari(right))
        draw.text((w - pad, y), right, font=fr, fill=muted, anchor="ra")


def _pill(draw, x: int, y: int, text: str, size: int, colors: dict) -> int:
    accent = _hex(colors.get("accent"), DEFAULT_COLORS["accent"])
    f = _font(size, True, _has_devanagari(text))
    tw = draw.textlength(text.upper(), font=f)
    padx, pady = int(size * 0.8), int(size * 0.45)
    draw.rounded_rectangle((x, y, x + tw + padx * 2, y + size + pady * 2), radius=size, fill=(*accent, 52),
                           outline=(*accent, 220), width=2)
    draw.text((x + padx, y + pady - size * 0.08), text.upper(), font=f, fill=_readable_on(_mix(accent, (0, 0, 0), 0.6)))
    return y + size + pady * 2


def render_slide(w: int, h: int, template: str, spec: dict, brand: dict, page: str = "") -> Image.Image:
    colors = {**DEFAULT_COLORS, **{k: v for k, v in (brand.get("colors") or {}).items() if v}}
    img = _background(w, h, colors)
    draw = ImageDraw.Draw(img)
    pad = int(min(w, h) * 0.075)
    text_c = _hex(colors.get("text"), DEFAULT_COLORS["text"])
    secondary = _hex(colors.get("secondary"), DEFAULT_COLORS["secondary"])
    muted = _mix(text_c, _hex(colors.get("background"), DEFAULT_COLORS["background"]), 0.25)
    badge = int(min(w, h) * 0.075)
    top = _badge(draw, img, pad, pad, badge, brand, colors) + int(pad * 0.6)
    bottom = h - pad - int(min(w, h) * 0.08)
    inner = w - pad * 2
    headline = (spec.get("headline") or "").strip()
    sub = (spec.get("subline") or "").strip()
    points = [p for p in (spec.get("points") or []) if p and p.strip()][:6]
    label = (spec.get("label") or "").strip()
    if label:
        top = _pill(draw, pad, top, label[:28], max(14, int(min(w, h) * 0.022)), colors) + int(pad * 0.45)
    avail = bottom - top
    if template == "quote":
        mark = int(min(w, h) * 0.1)
        font, lines, size = _fit(draw, headline, inner, int((avail - mark) * 0.7), int(min(w, h) * 0.075),
                                 int(min(w, h) * 0.034))
        block = mark + round(size * 1.18) * len(lines) + (int(min(w, h) * 0.08) if sub else 0)
        top += max(0, (avail - block) / 2.4)  # optical centre
        qf = _font(int(min(w, h) * 0.22), True)
        draw.text((pad - 6, top - int(min(w, h) * 0.06)), "“", font=qf, fill=(*secondary, 200))
        top += mark
        y = _draw_lines(draw, lines, font, size, pad, top, text_c)
        if sub:
            f2, l2, s2 = _fit(draw, f"— {sub}", inner, bottom - y - 10, int(min(w, h) * 0.034), 14, bold=False)
            _draw_lines(draw, l2, f2, s2, pad, y + int(size * 0.6), muted)
    elif template == "tips" and points:
        hf, hl, hs = _fit(draw, headline, inner, int(avail * 0.32), int(min(w, h) * 0.068), int(min(w, h) * 0.032))
        y = _draw_lines(draw, hl, hf, hs, pad, top, text_c) + int(hs * 0.5)
        per = (bottom - y) / max(1, len(points))
        num = max(18, int(min(per * 0.5, min(w, h) * 0.05)))
        for i, point in enumerate(points, 1):
            cy = y + (per - num * 1.6) / 2 if per > num * 2.2 else y
            draw.rounded_rectangle((pad, cy, pad + num * 1.6, cy + num * 1.6), radius=num // 2,
                                   fill=(*secondary, 230))
            nf = _font(num, True)
            draw.text((pad + num * 0.8, cy + num * 0.8), str(i), font=nf, fill=_readable_on(secondary), anchor="mm")
            pf, pl, ps = _fit(draw, point, inner - int(num * 2.2), int(per * 0.92), int(min(per * 0.36,
                              min(w, h) * 0.04)), 14, bold=False)
            block = len(pl) * ps * 1.18
            _draw_lines(draw, pl, pf, ps, pad + int(num * 2.2), cy + num * 0.8 - block / 2, text_c)
            y += per
    else:  # headline / announcement
        if template == "announcement":
            top = _pill(draw, pad, top, spec.get("kicker") or "New", max(16, int(min(w, h) * 0.028)), colors) + int(
                pad * 0.5)
            avail = bottom - top
        rest = sub or "  •  ".join(points[:3])
        share = 0.62 if rest else 0.9
        font, lines, size = _fit(draw, headline, inner, int(avail * share), int(min(w, h) * 0.1),
                                 int(min(w, h) * 0.036))
        head_h = round(size * 1.18) * len(lines)
        gap = int(size * 0.8)
        f2 = l2 = None
        s2 = 0
        if rest:
            f2, l2, s2 = _fit(draw, rest, inner, avail - head_h - gap, int(min(w, h) * 0.042), 14, bold=False)
        total = head_h + (gap + round(s2 * 1.18) * len(l2) if l2 else 0)
        y = top + max(0, (avail - total) / 2.4)  # optical centre: slightly above the middle
        y = _draw_lines(draw, lines, font, size, pad, y, text_c)
        bar_y = y + int(size * 0.2)
        draw.rounded_rectangle((pad, bar_y, pad + int(w * 0.12), bar_y + max(6, size // 9)), radius=4,
                               fill=(*secondary, 255))
        if l2:
            _draw_lines(draw, l2, f2, s2, pad, y + gap, muted)
    _footer(draw, w, h, pad, brand, colors, page)
    return img.convert("RGB")


def render(size: str, template: str, spec: dict, brand: dict) -> list[Image.Image]:
    """One image, or for size 'carousel' a cover, one slide per point and a closing call-to-action slide."""
    if size not in SIZES:
        raise ValueError(f"Unknown size: {size}")
    if template not in TEMPLATES:
        raise ValueError(f"Unknown template: {template}")
    w, h, _ = SIZES[size]
    if size != "carousel":
        return [render_slide(w, h, template, spec, brand)]
    points = [p for p in (spec.get("points") or []) if p and p.strip()][:8]
    if not points:
        raise ValueError("A carousel needs at least one point (one slide per point).")
    total = len(points) + 2
    slides = [render_slide(w, h, "headline", {"headline": spec.get("headline", ""), "label": spec.get("label") or "Swipe",
                                              "subline": spec.get("subline", "")}, brand, f"1/{total}")]
    for i, point in enumerate(points, 2):
        head, _, body = point.partition(":")
        slides.append(render_slide(w, h, "headline", {"label": f"{i - 1:02d}", "headline": head.strip(),
                                                      "subline": body.strip()}, brand, f"{i}/{total}"))
    cta = spec.get("cta") or brand.get("cta") or "Follow for more"
    slides.append(render_slide(w, h, "announcement", {"kicker": "Next step", "headline": cta,
                                                      "subline": brand.get("website", "")}, brand, f"{total}/{total}"))
    return slides


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def pdf_bytes(slides: list[Image.Image]) -> bytes:
    buf = io.BytesIO()
    slides[0].save(buf, "PDF", save_all=True, append_images=slides[1:], resolution=150)
    return buf.getvalue()
