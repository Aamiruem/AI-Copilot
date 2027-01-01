"""Platform rules, caption validation and risk checks. Pure functions: no network, no database.

Validation has two levels:
- errors   block publishing (the platform would reject the post, or it breaks a hard rule of this app);
- warnings are shown to the reviewer but do not block.
Risk flags force human approval in every mode (approval, semi-automatic and autopilot).
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

CATEGORIES = ("educational", "professional", "business", "engagement", "announcement")
MODES = ("approval", "semi", "autopilot")
STATUSES = ("draft", "pending_approval", "approved", "scheduled", "publishing", "success", "pending",
            "verification_required", "failed", "rejected", "cancelled")
# statuses in which a post may still be edited
EDITABLE = {"draft", "pending_approval", "approved", "scheduled", "failed", "rejected"}


@dataclass(frozen=True)
class Platform:
    id: str
    name: str
    max_chars: int
    max_hashtags: int
    best_hashtags: tuple[int, int]
    needs_media: bool
    media: tuple[str, ...]  # sizes this platform uses, see graphics.SIZES
    publish: bool  # can publish through an official API here
    verify: str  # how a published post is verified
    metrics: str  # what analytics the API returns
    connect: tuple[dict, ...] = field(default=())  # fields the connect form asks for
    docs: str = ""
    note: str = ""
    weekly: int = 3  # suggested starting posts per week (not a quota)
    times: tuple[str, ...] = ("10:00",)


PLATFORMS: dict[str, Platform] = {p.id: p for p in (
    Platform("linkedin", "LinkedIn", 3000, 5, (3, 5), False, ("landscape", "square", "portrait", "carousel"), True,
             "LinkedIn returns the post ID on success. Reading posts back needs a partner-only permission, so "
             "posts are marked 'verification required' until you confirm them (one click) or the read succeeds.",
             "Not available without LinkedIn partner (Community Management API) access.",
             ({"key": "access_token", "label": "Access token (w_member_social; openid profile)", "secret": True},
              {"key": "organization_id", "label": "Organization ID (optional, to post as a company page)"}),
             "https://learn.microsoft.com/linkedin/marketing/community-management/shares/posts-api",
             weekly=4, times=("09:00", "12:30")),
    Platform("x", "X (Twitter)", 280, 2, (1, 2), False, ("x", "square"), True,
             "The post is read back with GET /2/tweets/:id and its text compared.",
             "Likes, reposts, replies, quotes, bookmarks and impressions (public_metrics / non_public_metrics).",
             ({"key": "access_token", "label": "OAuth 2.0 user access token (tweet.write tweet.read users.read "
                                               "media.write offline.access)", "secret": True},
              {"key": "refresh_token", "label": "Refresh token (optional, for automatic renewal)", "secret": True}),
             "https://docs.x.com/x-api/posts/creation-of-a-post", weekly=10, times=("09:00", "13:00", "18:00")),
    Platform("facebook", "Facebook Page", 63206, 3, (1, 3), False, ("landscape", "square"), True,
             "The post is read back from the Graph API with its permalink.",
             "Reactions, comments and shares (impressions need the read_insights permission).",
             ({"key": "page_id", "label": "Page ID (optional, found for you)"},
              {"key": "access_token", "label": "Access token (pages_show_list, pages_manage_posts, pages_read_engagement)",
               "secret": True}),
             "https://developers.facebook.com/docs/pages-api/posts", weekly=4, times=("11:00", "19:00")),
    Platform("instagram", "Instagram (professional)", 2200, 30, (3, 5), True, ("square", "portrait", "carousel"), True,
             "The media is read back from the Graph API with its permalink.",
             "Likes and comments; reach, saves and shares with instagram_manage_insights.",
             ({"key": "ig_user_id", "label": "Instagram account ID (optional, found for you)"},
              {"key": "access_token", "label": "Access token (instagram_basic, instagram_content_publish, pages_show_list)",
               "secret": True}),
             "https://developers.facebook.com/docs/instagram-platform/content-publishing",
             "Instagram downloads images from a public URL, so PUBLIC_API_URL must be a public https address.",
             weekly=4, times=("11:00", "19:30")),
    Platform("threads", "Threads", 500, 1, (0, 1), False, ("square", "portrait"), True,
             "The post is read back from the Threads API with its permalink.",
             "Views, likes, replies, reposts and quotes (threads_manage_insights).",
             ({"key": "threads_user_id", "label": "Threads user ID (optional, found for you)"},
              {"key": "access_token", "label": "Access token (threads_basic, threads_content_publish)",
               "secret": True}),
             "https://developers.facebook.com/docs/threads/posts",
             "Image posts need a public PUBLIC_API_URL (Threads downloads the image).", weekly=5,
             times=("10:00", "18:00")),
    Platform("pinterest", "Pinterest", 500, 5, (2, 5), True, ("pinterest",), True,
             "The pin is read back with GET /v5/pins/{id}.",
             "Impressions, saves, pin clicks and outbound clicks (pin analytics).",
             ({"key": "board_id", "label": "Board ID (optional if you have one board)"},
              {"key": "access_token", "label": "Access token (pins:write, boards:read, user_accounts:read)",
               "secret": True},
              {"key": "refresh_token", "label": "Refresh token (optional)", "secret": True}),
             "https://developers.pinterest.com/docs/api/v5/pins-create", weekly=3, times=("20:00",)),
    Platform("bluesky", "Bluesky", 300, 3, (1, 3), False, ("landscape", "square"), True,
             "The post is read back with app.bsky.feed.getPosts and its text compared.",
             "Likes, reposts, replies and quotes.",
             ({"key": "identifier", "label": "Handle (e.g. name.bsky.social)"},
              {"key": "app_password", "label": "App password (Settings > Privacy and security > App passwords)",
               "secret": True}),
             "https://docs.bsky.app/docs/advanced-guides/posts", weekly=5, times=("10:00", "17:00")),
    Platform("telegram", "Telegram channel", 4096, 5, (0, 3), False, ("square", "landscape", "portrait"), True,
             "Telegram returns the stored message when it is sent, and that reply is compared with what was sent. "
             "The Bot API cannot read channel posts back later.",
             "Not available: the Telegram Bot API does not report views for channel posts.",
             ({"key": "bot_token", "label": "Bot token from @BotFather (looks like 123456:ABC...)", "secret": True},
              {"key": "chat_id", "label": "Channel username (@mychannel) or chat ID"}),
             "https://core.telegram.org/bots/api#sendmessage",
             "Create a bot with @BotFather, add it to your channel as an administrator who can post messages, "
             "then paste the bot token and the channel username.", weekly=5, times=("09:00", "19:00")),
    Platform("youtube", "YouTube", 5000, 15, (3, 5), False, ("youtube",), True,
             "The video is read back with videos.list (title, description, privacy). A video you upload yourself is "
             "checked publicly from its URL.", "Views, likes and comments.",
             ({"key": "client_id", "label": "Google OAuth client ID"},
              {"key": "client_secret", "label": "Google OAuth client secret", "secret": True},
              {"key": "refresh_token", "label": "Refresh token (scope youtube)", "secret": True}),
             "https://developers.google.com/youtube/v3/guides/uploading_a_video",
             "YouTube takes videos only. Until Google has audited your API project, YouTube keeps videos uploaded "
             "through it private: open YouTube Studio to check.",
             weekly=1, times=("17:00",)),
    Platform("sandbox", "Sandbox (test)", 3000, 10, (1, 5), False, ("square", "landscape", "portrait", "carousel"),
             True, "The post is read back from the sandbox store.", "Likes recorded in the sandbox.",
             ({"key": "name", "label": "Name for this test account"},),
             "", "Nothing leaves this app. Use it to try the whole workflow before connecting real accounts.",
             weekly=3, times=("10:00",)),
)}

# Platforms that take video here: (longest seconds, largest MB). The tighter of the API's and a normal account's limit.
VIDEO: dict[str, tuple[int, int]] = {
    "instagram": (900, 300), "youtube": (43200, 2000), "facebook": (14400, 1000), "threads": (300, 1000),
    "linkedin": (1800, 500), "x": (140, 512), "telegram": (3600, 50), "bluesky": (180, 100), "pinterest": (900, 1000),
    "sandbox": (3600, 2000),
}

HASHTAG_RE = re.compile(r"(?<![\w#])#([\wऀ-ॿ]+)", re.UNICODE)
URL_RE = re.compile(r"https?://[^\s)>\]]+", re.IGNORECASE)


def platform(pid: str) -> Platform:
    if pid not in PLATFORMS:
        raise ValueError(f"Unknown platform: {pid}")
    return PLATFORMS[pid]


def normalize_hashtags(tags: list[str] | str) -> list[str]:
    if isinstance(tags, str):
        tags = re.split(r"[\s,]+", tags)
    out: list[str] = []
    for t in tags:
        t = re.sub(r"[^\wऀ-ॿ]", "", (t or "").strip().lstrip("#"))
        if t and t.lower() not in {x.lower() for x in out}:
            out.append(t)
    return out


def compose(caption: str, hashtags: list[str], link: str = "") -> str:
    """The exact text that is published: caption, link (if not already in it), then hashtags not already used."""
    text = (caption or "").strip()
    if link and link not in text:
        text = f"{text}\n\n{link}" if text else link
    used = {h.lower() for h in HASHTAG_RE.findall(text)}
    extra = [f"#{h}" for h in hashtags if h.lower() not in used]
    if extra:
        text = f"{text}\n\n{' '.join(extra)}" if text else " ".join(extra)
    return text


def x_length(text: str) -> int:
    """X counts every link as 23 characters."""
    return len(URL_RE.sub("x" * 23, text))


def text_length(pid: str, text: str) -> int:
    return x_length(text) if pid == "x" else len(text)


def with_utm(link: str, pid: str, campaign: str) -> str:
    """Add utm_source/medium/campaign so website visits can be traced back to the post."""
    if not link:
        return link
    parts = urlparse(link)
    if parts.scheme not in {"http", "https"}:
        return link
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    query.setdefault("utm_source", pid)
    query.setdefault("utm_medium", "social")
    query.setdefault("utm_campaign", campaign[:60])
    return urlunparse(parts._replace(query=urlencode(query)))


# ------------------------------------------------------------------ risk checks
_RISKS: list[tuple[str, str, re.Pattern]] = [
    ("pricing", "Mentions prices, discounts or payment terms: a person must approve commercial commitments.",
     re.compile(r"(₹|\$|€|£|\brs\.?\s?\d|\binr\b|\busd\b|\bprice[sd]?\b|\bpricing\b|\bdiscount|\b\d+\s?% off\b|"
                r"\bfree trial\b|\bper hour\b|\bquote\b)", re.I)),
    ("commitment", "Promises results, guarantees or delivery dates.",
     re.compile(r"\b(guarantee[sd]?|100\s?%|within \d+ (hours|days|weeks)|delivered in \d+|assured|risk[- ]free)\b",
                re.I)),
    ("claim", "States an achievement, client, award, ranking or certification: confirm it is true and listed "
              "in your brand facts.",
     re.compile(r"\b(award(ed|s)?|certified|certification|(our|happy|satisfied|many|\d+\+?) (clients|customers)|"
                r"(clients|customers) (like|including|such as)|trusted by|"
                r"#1\b|number one|best in|leading|top[- ]rated|revenue|raised \$?\d|featured in|partnered with)\b",
                re.I)),
    ("news", "Time-sensitive news: confirm the date and source before publishing.",
     re.compile(r"\b(breaking|just (announced|released|launched)|today|this week|yesterday|announced)\b", re.I)),
    ("political", "Political, religious or controversial topic: needs your explicit approval.",
     re.compile(r"\b(election|vote for|bjp|congress party|modi|rahul gandhi|trump|biden|harris|religion|religious|"
                r"hindu|muslim|christian|caste|war\b|israel|palestine|gaza|ukraine|russia|abortion|protest)\b", re.I)),
    ("personal_data", "Contains an email address or phone number: make sure sharing it is intended.",
     re.compile(r"([\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s-]{8,}\d)")),
    ("statistic", "Contains a statistic: keep a source for it.",
     re.compile(r"\b\d+(\.\d+)?\s?(%|percent|x faster|times faster|million|billion|crore|lakh)\b", re.I)),
]


def risk_flags(text: str, avoid: list[str] | None = None, allowed_contacts: list[str] | None = None) -> list[dict]:
    flags: list[dict] = []
    for code, message, pattern in _RISKS:
        match = pattern.search(text or "")
        if not match:
            continue
        found = match.group(0).strip()
        if code == "personal_data" and allowed_contacts and any(found in c for c in allowed_contacts):
            continue
        flags.append({"code": code, "message": message, "match": found[:60]})
    lowered = (text or "").lower()
    for topic in avoid or []:
        if topic and topic.lower() in lowered:
            flags.append({"code": "avoid", "message": f"Mentions a topic on your 'never post about' list: {topic}.",
                          "match": topic})
    return flags


# ------------------------------------------------------------------ validation
_GENERIC = ("in today's fast-paced world", "unlock the power", "game-changer", "revolutionize", "delve into",
            "in the ever-evolving", "harness the power", "elevate your", "look no further", "the world of")


def validate(pid: str, caption: str, hashtags: list[str], link: str = "", alt_text: str = "",
             media_count: int = 0, extra: dict[str, Any] | None = None, video: dict[str, Any] | None = None) -> dict:
    """Check a post against the platform's limits and basic writing quality."""
    p = platform(pid)
    extra = extra or {}
    errors: list[str] = []
    warnings: list[str] = []
    text = compose(caption, hashtags, link)
    length = text_length(pid, text)
    if not (caption or "").strip():
        errors.append("The caption is empty.")
    if length > p.max_chars:
        errors.append(f"{p.name} allows {p.max_chars} characters; this post has {length}.")
    elif length > p.max_chars * 0.9:
        warnings.append(f"Close to the {p.max_chars}-character limit ({length}).")
    tags = HASHTAG_RE.findall(text)
    if len(tags) > p.max_hashtags:
        errors.append(f"{p.name}: at most {p.max_hashtags} hashtags (this post has {len(tags)}).")
    elif tags and len(tags) > p.best_hashtags[1]:
        warnings.append(f"{len(tags)} hashtags: {p.best_hashtags[0]}–{p.best_hashtags[1]} usually read better.")
    if p.needs_media and media_count == 0:
        errors.append(f"{p.name} posts need an image. Create or attach a graphic.")
    if video:
        if pid not in VIDEO:
            errors.append(f"{p.name} videos are not supported here.")
        else:
            longest, largest = VIDEO[pid]
            if (video.get("seconds") or 0) > longest:
                errors.append(f"{p.name} videos can be at most {longest} seconds; this one is "
                              f"{round(video['seconds'])}. Trim it or make a shorter one.")
            if (video.get("bytes") or 0) > largest * 1024 * 1024:
                errors.append(f"{p.name} videos can be at most {largest} MB.")
            if pid == "instagram" and (video.get("width") or 0) >= (video.get("height") or 1):
                warnings.append("Instagram posts videos as Reels: vertical 9:16 fills the screen.")
    elif media_count and not (alt_text or "").strip():
        warnings.append("Add alt text so people using screen readers can understand the image.")
    if pid == "pinterest" and not (extra.get("pin_title") or "").strip():
        warnings.append("Pinterest: add a pin title (up to 100 characters).")
    if pid == "pinterest" and len(extra.get("pin_title") or "") > 100:
        errors.append("Pinterest pin titles are limited to 100 characters.")
    if pid == "youtube":
        if not video:
            warnings.append("No video attached: attach one to upload it from here, or upload it yourself and paste "
                            "its URL.")
        if re.search(r"[<>]", f"{text}{extra.get('video_title') or ''}"):
            errors.append("YouTube does not allow < or > in titles and descriptions.")
        title = extra.get("video_title") or ""
        if not title.strip():
            errors.append("YouTube: add a video title.")
        elif len(title) > 100:
            errors.append("YouTube titles are limited to 100 characters.")
    if link and not re.match(r"https?://[^\s]+\.[^\s]+", link):
        errors.append("The link must be a full http(s) address.")
    # writing quality
    if re.search(r"\b(\w+)\s+\1\b", caption or "", re.I):
        word = re.search(r"\b(\w+)\s+\1\b", caption, re.I).group(1)
        if word.lower() not in {"very", "so", "bye", "ha", "no"}:
            warnings.append(f"Repeated word: '{word} {word}'.")
    if re.search(r"[ \t]{2,}", caption or ""):
        warnings.append("Double spaces in the caption.")
    if re.search(r"[,.;:!?](?=[A-Za-z]{2})", re.sub(URL_RE, "", caption or "")):
        warnings.append("A punctuation mark is not followed by a space.")
    for a, b in (("(", ")"), ("[", "]")):
        if (caption or "").count(a) != (caption or "").count(b):
            warnings.append(f"Unbalanced '{a}{b}'.")
    letters = [c for c in caption or "" if c.isalpha()]
    if len(letters) > 40 and sum(c.isupper() for c in letters) / len(letters) > 0.5:
        warnings.append("Mostly capital letters: reads as shouting.")
    for phrase in _GENERIC:
        if phrase in (caption or "").lower():
            warnings.append(f"Generic phrase '{phrase}': say something specific instead.")
            break
    return {"ok": not errors, "errors": errors, "warnings": warnings, "length": length, "limit": p.max_chars,
            "hashtag_count": len(tags), "text": text}


def similar(a: str, b: str) -> float:
    """Word-set (Jaccard) similarity, used to stop near-duplicate posts on one account."""
    wa = set(re.findall(r"\w{3,}", (a or "").lower()))
    wb = set(re.findall(r"\w{3,}", (b or "").lower()))
    if not wa or not wb:
        return 0.0
    return len(wa & wb) / len(wa | wb)


def text_matches(expected: str, actual: str) -> bool:
    """Platforms shorten links and normalise whitespace: compare words, ignoring URLs."""
    def words(s: str) -> list[str]:
        return re.findall(r"[\wऀ-ॿ]+", URL_RE.sub(" ", s or "").lower())

    exp, act = words(expected), words(actual)
    if not exp:
        return not act
    common = sum(1 for w in exp if w in set(act))
    return common / len(exp) >= 0.9
