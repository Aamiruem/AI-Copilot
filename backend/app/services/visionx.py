"""VisionX verification rules.

Detection happens in the browser. The decision does not: the page sends what the detector saw in each frame, and this
module turns that evidence into VERIFIED / NOT_VERIFIED / NEEDS_REVIEW with a plain-language reason for every part of it.

A detector's confidence is not proof of identity, so nothing is VERIFIED from one weak look: the rules ask for the
expected objects in most frames, a decent mean confidence, a sharp and evenly lit picture, and (when a reference image
was given) a close visual match. Anything in between goes to a person.
"""
from statistics import median

VERIFIED, NOT_VERIFIED, NEEDS_REVIEW = "VERIFIED", "NOT_VERIFIED", "NEEDS_REVIEW"

PASS_RATIO = 0.8  # the expected count must hold in at least this share of frames
MISSING_RATIO = 0.2  # seen in fewer frames than this = missing
UNEXPECTED_RATIO = 0.5  # an unlisted object in this share of frames counts as really there
GOOD_CONFIDENCE = 0.6
SINGLE_FRAME_CONFIDENCE = 0.8  # one still image needs a clearer detection
SIMILAR_PASS, SIMILAR_FAIL = 0.8, 0.6
SHARPNESS_MIN = 0.15  # 0..1 from the page (normalised edge energy)
BRIGHTNESS_RANGE = (0.12, 0.92)


def _plural(label: str, n: int) -> str:
    return label if n == 1 else f"{label}s"


def decide(
    frames: list[list[dict]],
    expected: list[dict],
    *,
    strict: bool = False,
    min_score: float = 0.5,
    similarity: float | None = None,
    quality: dict | None = None,
) -> dict:
    """frames: per frame, the detections [{label, score}]. expected: [{label, min, max}].
    Returns {status, confidence, reasons: [{level, text}], evidence}."""
    n = len(frames)
    reasons: list[dict] = []
    per_label: dict[str, dict] = {}
    confidences: list[float] = []

    def add(level: str, text: str) -> None:
        reasons.append({"level": level, "text": text})

    seen = [[d for d in frame if float(d.get("score", 0)) >= min_score] for frame in frames]
    for exp in expected:
        label, lo = exp["label"], int(exp.get("min", 1))
        hi = exp.get("max")
        hi = None if hi in (None, "") else int(hi)
        counts = [sum(1 for d in frame if d.get("label") == label) for frame in seen]
        scores = [float(d["score"]) for frame in seen for d in frame if d.get("label") == label]
        present = sum(1 for c in counts if c >= lo) / n
        within = sum(1 for c in counts if c >= lo and (hi is None or c <= hi)) / n
        over = sum(1 for c in counts if hi is not None and c > hi) / n
        mean = sum(scores) / len(scores) if scores else 0.0
        typical = int(median(counts)) if counts else 0
        per_label[label] = {"present": round(present, 3), "within": round(within, 3), "typical": typical,
                            "confidence": round(mean, 3), "min": lo, "max": hi}
        want = f"{lo}+" if hi is None else (str(lo) if lo == hi else f"{lo}-{hi}")
        frames_txt = f"{round(present * n)} of {n} frame{'s' if n != 1 else ''}"
        if present < MISSING_RATIO:
            add("fail", f"Missing: expected {want} {_plural(label, max(lo, 2))}, found in {frames_txt}.")
        elif over >= UNEXPECTED_RATIO:
            add("fail", f"Too many {_plural(label, 2)}: expected at most {hi}, usually saw {typical} (duplicate or extra).")
        elif n == 1 and within == 1 and mean < SINGLE_FRAME_CONFIDENCE:
            add("review", f"{label.capitalize()} found once at {mean:.0%}. One image at this confidence needs a person to look.")
        elif within >= PASS_RATIO and mean >= GOOD_CONFIDENCE:
            add("pass", f"{label.capitalize()}: {typical} found as expected ({want}) in {frames_txt}, {mean:.0%} confidence.")
            confidences.append(mean * within)
        elif within >= PASS_RATIO:
            add("review", f"{label.capitalize()} found as expected but at only {mean:.0%} confidence.")
            confidences.append(mean * within)
        else:
            add("review", f"{label.capitalize()} matched the expected count ({want}) in only {round(within * n)} of {n} frames.")
            confidences.append(mean * within)

    wanted = {e["label"] for e in expected}
    others: dict[str, float] = {}
    for frame in seen:
        for label in {d.get("label") for d in frame} - wanted:
            others[label] = others.get(label, 0) + 1 / n
    for label, share in sorted(others.items(), key=lambda kv: -kv[1]):
        if share >= UNEXPECTED_RATIO:
            add("fail" if strict else "note", f"Unexpected object: {label} (in {share:.0%} of frames).")
        elif share >= MISSING_RATIO and strict:
            add("review", f"Possibly an unexpected {label} (in {share:.0%} of frames).")

    if similarity is not None:
        sim = max(0.0, min(1.0, float(similarity)))
        if sim >= SIMILAR_PASS:
            add("pass", f"Looks like the reference image ({sim:.0%} visual similarity).")
            confidences.append(sim)
        elif sim >= SIMILAR_FAIL:
            add("review", f"Only partly like the reference image ({sim:.0%} visual similarity).")
            confidences.append(sim)
        else:
            add("fail", f"Does not look like the reference image ({sim:.0%} visual similarity).")

    q = quality or {}
    sharp, bright = q.get("sharpness"), q.get("brightness")
    if sharp is not None and float(sharp) < SHARPNESS_MIN:
        add("review", "The picture is blurry, so small details cannot be trusted.")
    if bright is not None and not BRIGHTNESS_RANGE[0] <= float(bright) <= BRIGHTNESS_RANGE[1]:
        add("review", "The picture is too dark." if float(bright) < BRIGHTNESS_RANGE[0] else "The picture is too bright.")

    levels = {r["level"] for r in reasons}
    status = NOT_VERIFIED if "fail" in levels else NEEDS_REVIEW if "review" in levels or not confidences else VERIFIED
    confidence = round(sum(confidences) / len(confidences), 3) if confidences else 0.0
    evidence = {"frames": n, "min_score": min_score, "labels": per_label, "others": {k: round(v, 3) for k, v in others.items()},
                "similarity": similarity, "quality": {k: q[k] for k in ("sharpness", "brightness") if k in q}}
    return {"status": status, "confidence": confidence, "reasons": reasons, "evidence": evidence}
