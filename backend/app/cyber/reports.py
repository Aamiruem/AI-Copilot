"""Security reports built only from recorded assessments, findings and evidence. HTML (print to PDF from the
browser), CSV and JSON."""

import csv
import html
import io
from collections import Counter
from datetime import UTC, datetime

from ..models import CyberAssessment, CyberFinding, CyberTarget, iso, loads
from .knowledge import ASSESSMENT_BY_ID, ATTACK

SEV_ORDER = ["critical", "high", "medium", "low", "info"]
SEV_COLOR = {"critical": "#dc2626", "high": "#ea580c", "medium": "#ca8a04", "low": "#2563eb", "info": "#64748b"}
IMPACT = {
    "critical": "Direct path to compromise or data exposure; fix immediately.",
    "high": "Likely to be exploited or to enable a serious attack; fix within days.",
    "medium": "Weakens defences or aids an attacker; schedule a fix.",
    "low": "Hardening improvement or minor information leak.",
    "info": "Observation recorded for completeness.",
}


def build(
    assessments: list[CyberAssessment],
    findings: list[CyberFinding],
    targets: dict[str, CyberTarget],
    author: str,
    retests: dict[str, list[CyberFinding]] | None = None,
) -> dict:
    counts = Counter(f.severity for f in findings)
    risk = max((a.risk_score for a in assessments), default=0)
    hosts = sorted({a.host for a in assessments if a.host})
    tools_used = sorted({t for a in assessments for t in loads(a.tools_used, [])})
    worst = next((s for s in SEV_ORDER if counts.get(s)), "info")
    summary = (
        f"{len(assessments)} assessment(s) covering {', '.join(hosts) or 'local evidence'} produced "
        f"{len(findings)} finding(s): "
        + ", ".join(f"{counts[s]} {s}" for s in SEV_ORDER if counts.get(s))
        + f". Highest risk score {risk}/100. Overall exposure: {worst.upper()}. {IMPACT[worst]}"
    )
    retest_rows = []
    for f in findings:
        if retests is None:
            break
        later = retests.get(f.host + "|" + f.title)
        if later is not None:
            retest_rows.append({"title": f.title, "host": f.host, "result": "still present" if later else "resolved"})
    return {
        "generated_at": datetime.now(UTC).isoformat(),
        "author": author,
        "executive_summary": summary,
        "risk_score": risk,
        "counts": {s: counts.get(s, 0) for s in SEV_ORDER},
        "scope": [
            {
                "target": t.name,
                "owner": t.owner,
                "kind": t.kind,
                "hosts": loads(t.hosts, []),
                "authorization": t.verified_by,
                "approved_by": t.approved_by,
                "attestation": t.attestation,
                "status": t.status,
            }
            for t in targets.values()
        ],
        "assessments": [
            {
                "id": a.id,
                "type": ASSESSMENT_BY_ID.get(a.kind, {}).get("label", a.kind),
                "host": a.host,
                "status": a.status,
                "intensity": a.intensity,
                "started": iso(a.started_at),
                "finished": iso(a.finished_at),
                "steps": [s["name"] for s in loads(a.steps, [])],
                "risk_score": a.risk_score,
            }
            for a in assessments
        ],
        "tools": tools_used,
        "methodology": "Scope verified before testing; non-destructive detection techniques only (TCP connect audit, "
        "TLS handshakes, HTTP GET requests with scope-checked redirects, signature matching on responses, "
        "static file analysis). No exploitation, credential attacks or data extraction were performed.",
        "findings": [finding_dict(f) for f in sorted(findings, key=lambda f: SEV_ORDER.index(f.severity))],
        "retest": retest_rows,
    }


def finding_dict(f: CyberFinding) -> dict:
    return {
        "id": f.id,
        "assessment_id": f.assessment_id,
        "host": f.host,
        "check": f.check,
        "title": f.title,
        "severity": f.severity,
        "confidence": f.confidence,
        "category": f.category,
        "description": f.description,
        "evidence": f.evidence,
        "impact": f.impact or IMPACT.get(f.severity, ""),
        "remediation": f.remediation,
        "reproduce": f.reproduce,
        "status": f.status,
        "created_at": iso(f.created_at),
        "attack": [
            {"id": t, "name": ATTACK.get(t, ("", ""))[0], "tactic": ATTACK.get(t, ("", ""))[1]} for t in (f.attack or "").split(",") if t
        ],
    }


def to_csv(report: dict) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(
        ["severity", "confidence", "title", "host", "category", "status", "attack", "description", "evidence", "remediation", "found_at"]
    )
    for f in report["findings"]:
        w.writerow(
            [
                f["severity"],
                f["confidence"],
                f["title"],
                f["host"],
                f["category"],
                f["status"],
                " ".join(a["id"] for a in f["attack"]),
                f["description"],
                f["evidence"],
                f["remediation"],
                f["created_at"],
            ]
        )
    return buf.getvalue()


def to_html(report: dict, brand: str) -> str:
    e = html.escape
    counts = report["counts"]
    sev_cells = "".join(
        f'<div class="kpi" style="border-color:{SEV_COLOR[s]}"><b style="color:{SEV_COLOR[s]}">{counts[s]}</b><span>{s}</span></div>'
        for s in SEV_ORDER
    )
    scope_rows = (
        "".join(
            f"<tr><td>{e(s['target'])}</td><td>{e(s['owner'])}</td><td>{e(', '.join(s['hosts']))}</td>"
            f"<td>{e(s['authorization'])}{(' · approved by ' + e(s['approved_by'])) if s['approved_by'] else ''}"
            f"</td></tr>"
            for s in report["scope"]
        )
        or '<tr><td colspan="4">Local evidence only (no network target)</td></tr>'
    )
    runs = "".join(
        f"<tr><td>{e(a['type'])}</td><td>{e(a['host'] or '—')}</td><td>{e(a['status'])}</td>"
        f"<td>{e(a['intensity'])}</td><td>{e((a['started'] or '')[:19].replace('T', ' '))}</td>"
        f"<td>{a['risk_score']}</td></tr>"
        for a in report["assessments"]
    )
    fnds = []
    for i, f in enumerate(report["findings"], 1):
        attack = ", ".join(f"{a['id']} {a['name']}" for a in f["attack"])
        desc = f"<p>{e(f['description'])}</p>" if f["description"] else ""
        repro = f"<p><b>Reproduce (within scope).</b> <code>{e(f['reproduce'])}</code></p>" if f["reproduce"] else ""
        fix = f"<p><b>Remediation.</b> {e(f['remediation'])}</p>" if f["remediation"] else ""
        tech = f" · ATT&amp;CK: {e(attack)}" if attack else ""
        color = SEV_COLOR[f["severity"]]
        fnds.append(
            f'<section class="f"><h3><span class="sev" style="background:{color}">{e(f["severity"].upper())}</span> '
            f"{i}. {e(f['title'])}</h3>\n"
            f'<p class="meta">Host: {e(f["host"])} · Category: {e(f["category"])} · Confidence: {e(f["confidence"])} · '
            f"Status: {e(f['status'])}{tech}</p>\n{desc}\n"
            f"<p><b>Business impact.</b> {e(f['impact'])}</p>\n<p><b>Evidence</b></p><pre>{e(f['evidence'])}</pre>\n"
            f"{repro}\n{fix}</section>"
        )
    retest = "".join(f"<tr><td>{e(r['title'])}</td><td>{e(r['host'])}</td><td>{e(r['result'])}</td></tr>" for r in report["retest"])
    generated = e(report["generated_at"][:19].replace("T", " "))
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>{e(brand)} security assessment report</title>
<style>
body{{font:14px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;max-width:960px;margin:32px auto;padding:0 24px}}
h1{{font-size:26px;margin:0}}h2{{border-bottom:2px solid #0f172a;padding-bottom:4px;margin-top:32px}}
.sub{{color:#475569}}.kpis{{display:flex;gap:10px;flex-wrap:wrap}}.kpi{{border:2px solid;border-radius:8px;padding:8px 14px;min-width:80px}}
.kpi b{{font-size:22px;display:block}}.kpi span{{text-transform:uppercase;font-size:11px;color:#475569}}
table{{border-collapse:collapse;width:100%}}td,th{{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top}}
th{{background:#f1f5f9}}pre{{background:#0f172a;color:#e2e8f0;padding:10px;border-radius:6px;white-space:pre-wrap;word-break:break-all;font-size:12px}}
.f{{border:1px solid #e2e8f0;border-radius:8px;padding:4px 16px 8px;margin:14px 0;break-inside:avoid}}
.sev{{color:#fff;border-radius:4px;padding:1px 7px;font-size:11px;vertical-align:middle}}.meta{{color:#475569;font-size:12px}}
.print{{position:fixed;top:12px;right:12px;padding:8px 14px;border-radius:6px;border:0;background:#0f172a;color:#fff;cursor:pointer}}
@media print{{.print{{display:none}}body{{margin:0}}}}
</style></head><body>
<button class="print" onclick="window.print()">Save as PDF</button>
<h1>Security Assessment Report</h1>
<p class="sub">{e(brand)} Cyber Command · generated {generated} UTC · prepared for {e(report["author"])}</p>
<h2>1. Executive summary</h2><p>{e(report["executive_summary"])}</p><div class="kpis">{sev_cells}
<div class="kpi" style="border-color:#0f172a"><b>{report["risk_score"]}</b><span>risk score /100</span></div></div>
<h2>2. Scope and authorization</h2><table><tr><th>Target</th><th>Owner</th><th>Hosts</th><th>Authorization</th></tr>{scope_rows}</table>
<h2>3. Methodology</h2><p>{e(report["methodology"])}</p><p><b>Tools used:</b> {e(", ".join(report["tools"]) or "—")}</p>
<table><tr><th>Assessment</th><th>Host</th><th>Status</th><th>Intensity</th><th>Started (UTC)</th><th>Risk</th></tr>{runs}</table>
<h2>4. Findings ({len(report["findings"])})</h2>{"".join(fnds) or "<p>No findings.</p>"}
{f"<h2>5. Retest results</h2><table><tr><th>Finding</th><th>Host</th><th>Result</th></tr>{retest}</table>" if retest else ""}
<p class="sub" style="margin-top:40px">Confidential. Findings reflect the state observed at test time within the authorized scope.</p>
</body></html>"""
