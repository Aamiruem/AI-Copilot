"""Original Social Media Engagement ML Predictor & Content Synthesizer."""

from __future__ import annotations

import math
import re
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.ensemble import GradientBoostingRegressor

from config import settings

PLATFORM_CONFIG: dict[str, dict[str, Any]] = {
    "x": {"ideal_len": 210, "max_len": 280, "ideal_hashtags": 2, "peak_hours": [9, 12, 17, 20]},
    "linkedin": {"ideal_len": 750, "max_len": 2200, "ideal_hashtags": 3, "peak_hours": [8, 10, 12, 17]},
    "instagram": {"ideal_len": 350, "max_len": 2000, "ideal_hashtags": 6, "peak_hours": [11, 14, 18, 21]},
    "youtube": {"ideal_len": 420, "max_len": 3000, "ideal_hashtags": 3, "peak_hours": [15, 17, 19, 21]},
    "discord": {"ideal_len": 260, "max_len": 1800, "ideal_hashtags": 0, "peak_hours": [13, 18, 20, 22]},
    "slack": {"ideal_len": 240, "max_len": 1800, "ideal_hashtags": 0, "peak_hours": [9, 11, 14, 16]},
}

POSITIVE_WORDS = {
    "launch", "fast", "ai", "automate", "build", "free", "new", "smart",
    "boost", "scale", "save", "guide", "secret", "win", "best", "open",
    "ship", "real", "clean", "instant", "future", "breakthrough", "proven",
}
CTA_PATTERNS = [
    r"\bcomment\b", r"\breply\b", r"\bshare\b", r"\bfollow\b", r"\btry\b",
    r"\bcheck out\b", r"\bwhat do you think\b", r"\blet me know\b", r"\blink\b", r"\bdownload\b",
]


class SocialMLEngine:
    """GradientBoostingRegressor engagement predictor + offline multi-platform synthesizer."""

    def __init__(self, models_dir: Path | None = None) -> None:
        self.models_dir = models_dir or settings.models_dir
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.model_path = self.models_dir / "social_engagement_gbr.joblib"
        self.model: GradientBoostingRegressor = self._load_or_train()

    def _extract_features(
        self, content: str, platform: str, media_type: str, hour: int
    ) -> tuple[np.ndarray, dict[str, Any]]:
        plat = platform.lower() if platform.lower() in PLATFORM_CONFIG else "linkedin"
        cfg = PLATFORM_CONFIG[plat]
        text = content.strip()
        length = len(text)
        words = re.findall(r"\b\w+\b", text)
        word_count = len(words)
        hashtags = re.findall(r"#\w+", text)
        hashtag_count = len(hashtags)

        len_ratio = min(1.5, length / max(1, cfg["ideal_len"]))
        len_fit = max(0.0, 1.0 - abs(1.0 - len_ratio))
        over_limit = 1.0 if length > cfg["max_len"] else 0.0

        first_line = text.splitlines()[0] if text.splitlines() else text
        hook_score = 0.0
        if any(c.isdigit() for c in first_line):
            hook_score += 0.35
        if "?" in first_line or "!" in first_line:
            hook_score += 0.35
        if 20 <= len(first_line) <= 95:
            hook_score += 0.30

        lower_words = {w.lower() for w in words}
        pos_hits = len(lower_words & POSITIVE_WORDS)
        sentiment_strength = min(1.0, pos_hits / 4.0)

        cta_present = 1.0 if any(re.search(p, text.lower()) for p in CTA_PATTERNS) or "?" in text else 0.0
        hashtag_diff = abs(hashtag_count - cfg["ideal_hashtags"])
        hashtag_fit = max(0.0, 1.0 - (hashtag_diff / max(2.0, cfg["ideal_hashtags"] + 2.0)))
        line_breaks = min(1.0, text.count("\n") / 4.0)
        has_media = 1.0 if media_type in {"image", "video", "carousel"} else 0.0

        min_hour_dist = min(min(abs(hour - ph), 24 - abs(hour - ph)) for ph in cfg["peak_hours"])
        hour_fit = max(0.0, 1.0 - min_hour_dist / 6.0)
        avg_word_len = float(np.mean([len(w) for w in words])) if words else 5.0
        readability = max(0.0, min(1.0, 1.0 - abs(avg_word_len - 5.2) / 5.0))

        vec = np.array(
            [
                len_fit,
                over_limit,
                hook_score,
                sentiment_strength,
                cta_present,
                hashtag_fit,
                line_breaks,
                has_media,
                hour_fit,
                readability,
                min(1.0, word_count / 60.0),
            ],
            dtype=float,
        )
        details = {
            "length": length,
            "ideal_length": cfg["ideal_len"],
            "word_count": word_count,
            "hashtag_count": hashtag_count,
            "ideal_hashtags": cfg["ideal_hashtags"],
            "length_fit": round(len_fit, 2),
            "hook_strength": round(hook_score, 2),
            "sentiment_energy": round(sentiment_strength, 2),
            "has_cta": bool(cta_present),
            "hashtag_fit": round(hashtag_fit, 2),
            "hour_fit": round(hour_fit, 2),
            "readability": round(readability, 2),
            "has_media": bool(has_media),
        }
        return vec, details

    def _load_or_train(self) -> GradientBoostingRegressor:
        if self.model_path.exists():
            try:
                return joblib.load(self.model_path)
            except Exception:
                pass

        rng = np.random.default_rng(77)
        n = 600
        x = np.column_stack(
            [
                rng.uniform(0.1, 1.0, n),
                rng.choice([0.0, 1.0], n, p=[0.9, 0.1]),
                rng.uniform(0.0, 1.0, n),
                rng.uniform(0.0, 1.0, n),
                rng.choice([0.0, 1.0], n, p=[0.4, 0.6]),
                rng.uniform(0.0, 1.0, n),
                rng.uniform(0.0, 1.0, n),
                rng.choice([0.0, 1.0], n, p=[0.45, 0.55]),
                rng.uniform(0.1, 1.0, n),
                rng.uniform(0.3, 1.0, n),
                rng.uniform(0.1, 1.0, n),
            ]
        )
        y = (
            18.0
            + 20.0 * x[:, 0]
            - 22.0 * x[:, 1]
            + 18.0 * x[:, 2]
            + 11.0 * x[:, 3]
            + 10.0 * x[:, 4]
            + 9.0 * x[:, 5]
            + 6.0 * x[:, 6]
            + 11.0 * x[:, 7]
            + 10.0 * x[:, 8]
            + 7.0 * x[:, 9]
            + rng.normal(0.0, 2.5, n)
        )
        y = np.clip(y, 5.0, 99.0)
        model = GradientBoostingRegressor(
            n_estimators=120,
            learning_rate=0.07,
            max_depth=3,
            random_state=42,
        )
        model.fit(x, y)
        try:
            joblib.dump(model, self.model_path)
        except Exception:
            pass
        return model

    def predict_engagement(
        self,
        content: str,
        platform: str = "linkedin",
        media_type: str = "none",
        hour: int = 10,
    ) -> dict[str, Any]:
        vec, details = self._extract_features(content, platform, media_type, hour)
        score = float(np.clip(self.model.predict(vec.reshape(1, -1))[0], 5.0, 99.0))

        tips: list[str] = []
        if details["hook_strength"] < 0.5:
            tips.append("Strengthen your opening line with a concrete number, question, or bold result.")
        if not details["has_cta"]:
            tips.append("Add a clear Call-To-Action (e.g., ask a question or invite replies).")
        if details["hashtag_fit"] < 0.65:
            tips.append(f"Aim for ~{details['ideal_hashtags']} focused hashtags for {platform}.")
        if details["length_fit"] < 0.55:
            tips.append(f"Adjust length closer to ~{details['ideal_length']} chars for {platform}.")
        if not details["has_media"]:
            tips.append("Attaching an image or short demo clip boosts predicted reach.")
        if details["hour_fit"] < 0.6:
            peaks = PLATFORM_CONFIG.get(platform.lower(), PLATFORM_CONFIG["linkedin"])["peak_hours"]
            tips.append(f"Schedule near peak hours ({', '.join(f'{h:02d}:00' for h in peaks)}).")

        tier = (
            "Viral Potential"
            if score >= 82
            else ("Strong" if score >= 68 else ("Moderate" if score >= 52 else "Needs Optimization"))
        )
        return {
            "score": round(score, 1),
            "tier": tier,
            "breakdown": details,
            "suggestions": tips,
            "model": "GradientBoostingRegressor (11-feature NLP + Timing Model)",
        }

    def best_times_heatmap(self, platform: str = "linkedin") -> list[dict[str, Any]]:
        plat = platform.lower() if platform.lower() in PLATFORM_CONFIG else "linkedin"
        peaks = PLATFORM_CONFIG[plat]["peak_hours"]
        hours = []
        for h in range(24):
            dist = min(min(abs(h - ph), 24 - abs(h - ph)) for ph in peaks)
            score = round(100.0 * math.exp(-(dist**2) / 9.5), 1)
            hours.append({"hour": h, "label": f"{h:02d}:00", "score": score, "is_peak": h in peaks})
        return hours

    def synthesize_post_offline(
        self,
        topic: str,
        platform: str = "linkedin",
        tone: str = "builder",
        goal: str = "engagement",
    ) -> dict[str, Any]:
        plat = platform.lower() if platform.lower() in PLATFORM_CONFIG else "linkedin"
        clean_topic = topic.strip() or "automating daily PC workflows with local AI"
        tag_words = [
            re.sub(r"[^a-zA-Z0-9]", "", w).capitalize()
            for w in clean_topic.split()
            if len(w) > 3
        ][:3]
        base_tags = ["#AI", "#Automation", "#BuildInPublic"] + [f"#{w}" for w in tag_words]
        ideal_n = PLATFORM_CONFIG[plat]["ideal_hashtags"]
        hashtags = list(dict.fromkeys(base_tags))[: max(0, ideal_n)]
        tag_line = " ".join(hashtags)

        if plat == "x":
            draft = (
                f"Most people waste 2+ hours/day on repetitive tasks around {clean_topic}.\n\n"
                f"Here's how we automated the entire loop with Skydive AI:\n"
                f"- Real-time telemetry + ML anomaly alerts\n"
                f"- Local RAG memory + guarded commands\n"
                f"- Smart scheduled publishing\n\n"
                f"What workflow would you automate first? {tag_line}"
            )
        elif plat == "instagram":
            draft = (
                f"Turning {clean_topic} into a 1-click AI workflow.\n\n"
                f"Built with a full-stack ML engine that predicts engagement, monitors system health, "
                f"and keeps your content calendar moving.\n\n"
                f"Save this for your next build & comment 'SKYDIVE' if you want the breakdown!\n\n"
                f"{tag_line}"
            )
        elif plat in {"discord", "slack"}:
            draft = (
                f"Update on **{clean_topic}** ({tone} mode):\n"
                f"• Automation pipeline is live and verified\n"
                f"• ML diagnostics & smart scheduling active\n\n"
                f"Drop your feedback or feature requests below!"
            )
        else:
            draft = (
                f"Why {clean_topic} is changing how solo builders operate in 2026:\n\n"
                f"Instead of juggling disconnected scripts and manual dashboards, we combined:\n"
                f"1. Real-time system telemetry + IsolationForest anomaly detection\n"
                f"2. Local semantic RAG memory over project files\n"
                f"3. ML-scored social automation with human-in-the-loop approval\n\n"
                f"The goal ({goal}) isn't replacing human judgment—it's removing friction.\n\n"
                f"How are you combining AI + automation in your stack right now?\n\n"
                f"{tag_line}"
            )

        best_hour = PLATFORM_CONFIG[plat]["peak_hours"][0]
        pred = self.predict_engagement(draft, platform=plat, media_type="image", hour=best_hour)
        return {
            "platform": plat,
            "content": draft,
            "hashtags": hashtags,
            "recommended_hour": best_hour,
            "prediction": pred,
            "engine": "skydive-ml-offline",
        }

    def get_stats(self) -> dict[str, Any]:
        return {
            "model_type": "GradientBoostingRegressor Engagement Predictor + NLP Synthesizer",
            "supported_platforms": list(PLATFORM_CONFIG.keys()),
            "persisted": self.model_path.exists(),
        }


social_ml = SocialMLEngine()
