"""Original NLP Intent Classifier & Slot Extractor for Skydive PC & Social OS."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.svm import LinearSVC

from config import settings

BASE_INTENT_TRAINING_DATA: list[tuple[str, str]] = [
    ("show system status", "system_status"),
    ("check cpu and ram usage", "system_status"),
    ("how is my pc health right now", "system_status"),
    ("give me live telemetry and disk space", "system_status"),
    ("is my computer running hot or overloaded", "system_status"),
    ("check memory consumption and battery", "system_status"),
    ("what processes are using the most cpu", "system_status"),
    ("show top running apps and resource stats", "system_status"),
    ("diagnose pc performance slowdown", "system_status"),
    ("check network throughput and uptime", "system_status"),
    ("run powershell command get-process", "pc_command"),
    ("execute command ipconfig", "pc_command"),
    ("open notepad or launch vscode", "pc_command"),
    ("open calculator", "pc_command"),
    ("check windows services status", "pc_command"),
    ("run systeminfo in terminal", "pc_command"),
    ("list active tcp connections", "pc_command"),
    ("clear temp cache or flush dns", "pc_command"),
    ("kill process by pid", "pc_command"),
    ("terminate hanging application", "pc_command"),
    ("run script on my pc", "pc_command"),
    ("check git status in terminal", "pc_command"),
    ("organize files in my workspace", "file_organize"),
    ("scan downloads folder and categorize files", "file_organize"),
    ("classify documents and media automatically", "file_organize"),
    ("find duplicate or oversized files", "file_organize"),
    ("clean up messy directory and sort by type", "file_organize"),
    ("preview smart folder organization", "file_organize"),
    ("index local documents into knowledge base", "file_organize"),
    ("group my files by topic using ml", "file_organize"),
    ("search my knowledge base for architecture notes", "rag_query"),
    ("what did my notes say about deployment", "rag_query"),
    ("ask local documents about project roadmap", "rag_query"),
    ("find information in indexed files", "rag_query"),
    ("summarize my saved research notes", "rag_query"),
    ("retrieve context from local memory", "rag_query"),
    ("query personal vector database", "rag_query"),
    ("look up saved api docs in rag", "rag_query"),
    ("create a linkedin post about launching skydive ai", "social_generate"),
    ("write a viral twitter thread on ai automation", "social_generate"),
    ("draft an instagram caption for product demo", "social_generate"),
    ("generate social media campaign for youtube", "social_generate"),
    ("compose a discord announcement for community", "social_generate"),
    ("make 3 engaging post variants about python ml", "social_generate"),
    ("write a social post and score its engagement", "social_generate"),
    ("create content for social media marketing", "social_generate"),
    ("schedule social media posts for peak engagement", "social_schedule"),
    ("queue approved posts to publish automatically", "social_schedule"),
    ("show my social media content calendar", "social_schedule"),
    ("find best time to post on linkedin and x", "social_schedule"),
    ("publish pending post via webhook", "social_schedule"),
    ("automate daily social media posting", "social_schedule"),
    ("check social media approval queue", "social_schedule"),
    ("predict engagement score for this post", "social_schedule"),
    ("create an automated workflow every 30 minutes", "workflow_automate"),
    ("automate pc health monitoring schedule", "workflow_automate"),
    ("run automation workflow now", "workflow_automate"),
    ("set up recurring system cleanup task", "workflow_automate"),
    ("list active automation pipelines", "workflow_automate"),
    ("pause or enable background scheduler", "workflow_automate"),
    ("build a trigger and action rule", "workflow_automate"),
    ("automate my daily pc and social routine", "workflow_automate"),
    ("hello skydive what can you do", "general_chat"),
    ("explain how your machine learning models work", "general_chat"),
    ("help me plan my workday", "general_chat"),
    ("who are you and what tools do you have", "general_chat"),
    ("summarize our conversation", "general_chat"),
    ("give me ideas to boost productivity", "general_chat"),
]

PLATFORMS = ["x", "twitter", "linkedin", "instagram", "youtube", "discord", "slack"]


@dataclass
class IntentPrediction:
    intent: str
    confidence: float
    scores: dict[str, float]
    entities: dict[str, Any]


class IntentEngine:
    """TF-IDF (word + char n-gram) calibrated SVM classifier with online updates."""

    def __init__(self, models_dir: Path | None = None) -> None:
        self.models_dir = models_dir or settings.models_dir
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.custom_data_path = self.models_dir / "intent_custom_samples.json"
        self.model_path = self.models_dir / "intent_model.joblib"
        self.custom_samples: list[tuple[str, str]] = self._load_custom_samples()
        self.pipeline: Pipeline = self._load_or_train()

    def _load_custom_samples(self) -> list[tuple[str, str]]:
        if not self.custom_data_path.exists():
            return []
        try:
            raw = json.loads(self.custom_data_path.read_text(encoding="utf-8"))
            return [(str(item["text"]), str(item["intent"])) for item in raw]
        except Exception:
            return []

    def _build_pipeline(self) -> Pipeline:
        features = FeatureUnion(
            [
                (
                    "word",
                    TfidfVectorizer(
                        ngram_range=(1, 2),
                        lowercase=True,
                        sublinear_tf=True,
                        stop_words="english",
                    ),
                ),
                (
                    "char",
                    TfidfVectorizer(
                        analyzer="char_wb",
                        ngram_range=(3, 5),
                        lowercase=True,
                        sublinear_tf=True,
                    ),
                ),
            ]
        )
        clf = CalibratedClassifierCV(
            LinearSVC(C=1.4, class_weight="balanced", random_state=42),
            cv=3,
            method="sigmoid",
        )
        return Pipeline([("features", features), ("clf", clf)])

    def train(self, save: bool = True) -> dict[str, Any]:
        dataset = BASE_INTENT_TRAINING_DATA + self.custom_samples
        texts = [t for t, _ in dataset]
        labels = [y for _, y in dataset]
        pipeline = self._build_pipeline()
        pipeline.fit(texts, labels)
        self.pipeline = pipeline
        if save:
            joblib.dump(self.pipeline, self.model_path)
        preds = self.pipeline.predict(texts)
        acc = float(np.mean(preds == np.array(labels)))
        return {
            "sample_count": len(dataset),
            "custom_sample_count": len(self.custom_samples),
            "intents": sorted(set(labels)),
            "train_accuracy": round(acc, 4),
        }

    def _load_or_train(self) -> Pipeline:
        if self.model_path.exists():
            try:
                loaded = joblib.load(self.model_path)
                if hasattr(loaded, "predict_proba"):
                    return loaded
            except Exception:
                pass
        dataset = BASE_INTENT_TRAINING_DATA + self.custom_samples
        texts = [t for t, _ in dataset]
        labels = [y for _, y in dataset]
        pipeline = self._build_pipeline()
        pipeline.fit(texts, labels)
        try:
            joblib.dump(pipeline, self.model_path)
        except Exception:
            pass
        return pipeline

    def add_training_sample(self, text: str, intent: str) -> dict[str, Any]:
        clean_text = text.strip()
        clean_intent = intent.strip()
        if not clean_text or not clean_intent:
            raise ValueError("Both text and intent must be non-empty.")
        self.custom_samples.append((clean_text, clean_intent))
        self.custom_data_path.write_text(
            json.dumps(
                [{"text": t, "intent": y} for t, y in self.custom_samples],
                indent=2,
            ),
            encoding="utf-8",
        )
        return self.train(save=True)

    def extract_entities(self, text: str) -> dict[str, Any]:
        lower = text.lower()
        detected_platforms = []
        for p in PLATFORMS:
            if re.search(rf"\b{re.escape(p)}\b", lower):
                normalized = "x" if p == "twitter" else p
                if normalized not in detected_platforms:
                    detected_platforms.append(normalized)

        interval_match = re.search(
            r"\bevery\s+(\d+)\s*(min|minute|minutes|hour|hours|hr|hrs)\b", lower
        )
        interval_minutes = None
        if interval_match:
            val = int(interval_match.group(1))
            unit = interval_match.group(2)
            interval_minutes = val * 60 if unit.startswith("h") else val

        pid_match = re.search(r"\bpid\s*[:=]?\s*(\d+)\b", lower)
        pid = int(pid_match.group(1)) if pid_match else None

        quoted = re.findall(r'"([^"]+)"|\'([^\']+)\'', text)
        quoted_strings = [a or b for a, b in quoted if (a or b)]

        cmd_match = re.search(
            r"(?:run|execute)\s+(?:powershell|command|cmd)?\s*[:\-]?\s*(.+)$",
            text,
            re.IGNORECASE,
        )
        extracted_command = cmd_match.group(1).strip() if cmd_match else None

        topic_match = re.search(
            r"(?:about|on|regarding|for)\s+(.+?)(?:\s+(?:on|for|every)\s+|$)",
            text,
            re.IGNORECASE,
        )
        topic = topic_match.group(1).strip() if topic_match else None

        return {
            "platforms": detected_platforms or ["linkedin"],
            "interval_minutes": interval_minutes,
            "pid": pid,
            "quoted": quoted_strings,
            "command": extracted_command,
            "topic": topic,
        }

    def predict(self, text: str) -> IntentPrediction:
        clean = text.strip()
        if not clean:
            return IntentPrediction(
                intent="general_chat",
                confidence=1.0,
                scores={"general_chat": 1.0},
                entities={},
            )

        probs = self.pipeline.predict_proba([clean])[0]
        classes = list(self.pipeline.classes_)
        scores = {cls: round(float(p), 4) for cls, p in zip(classes, probs)}
        best_idx = int(np.argmax(probs))
        best_intent = classes[best_idx]
        confidence = float(probs[best_idx])

        lower = clean.lower()
        if lower.startswith(("run ", "execute ", "powershell ", "cmd ")) and confidence < 0.6:
            best_intent = "pc_command"
            confidence = max(confidence, 0.72)
        elif ("?" in clean or lower.startswith(("what ", "how ", "explain "))) and any(
            k in lower for k in ("note", "doc", "file", "rag", "knowledge", "indexed")
        ):
            best_intent = "rag_query"
            confidence = max(confidence, 0.74)

        return IntentPrediction(
            intent=best_intent,
            confidence=round(confidence, 4),
            scores=dict(sorted(scores.items(), key=lambda x: x[1], reverse=True)),
            entities=self.extract_entities(clean),
        )

    def get_stats(self) -> dict[str, Any]:
        dataset = BASE_INTENT_TRAINING_DATA + self.custom_samples
        return {
            "model_type": "TF-IDF (Word + Char N-grams) + Calibrated LinearSVC",
            "total_samples": len(dataset),
            "custom_samples": len(self.custom_samples),
            "classes": list(self.pipeline.classes_),
            "persisted": self.model_path.exists(),
        }


intent_engine = IntentEngine()
