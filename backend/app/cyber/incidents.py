"""Incident response (NIST SP 800-61 style) with playbook checklists per incident type."""

from datetime import UTC, datetime

from ..models import CyberIncident, dumps, iso, loads

STAGES = ["detect", "analyse", "contain", "respond", "recover", "closed"]
PLAYBOOKS = {
    "generic": {
        "detect": ["Confirm the alert is a true positive", "Record first-seen time and source"],
        "analyse": ["Identify affected hosts, accounts and data", "Map activity to MITRE ATT&CK"],
        "contain": ["Isolate affected systems from the network", "Block malicious IPs/domains"],
        "respond": ["Remove the root cause", "Rotate exposed credentials"],
        "recover": ["Restore from known-good backups", "Monitor for recurrence for 7 days"],
    },
    "exposure": {
        "detect": ["Verify the exposed service/file from the finding evidence"],
        "analyse": ["Check access logs for prior exploitation", "Determine what the exposure revealed"],
        "contain": ["Firewall the port or block the path immediately"],
        "respond": ["Fix the configuration permanently", "Rotate any secrets that were exposed"],
        "recover": ["Re-run the assessment to confirm the fix (Retry)", "Document the change"],
    },
    "malware": {
        "detect": ["Preserve the sample and record its SHA-256"],
        "analyse": ["Review static analysis findings and IOCs", "Search endpoints for the hash and IOCs"],
        "contain": ["Isolate infected endpoints", "Block extracted domains/IPs at the perimeter"],
        "respond": ["Reimage or clean infected hosts", "Reset credentials used on infected hosts"],
        "recover": ["Restore data from offline backups", "Add detection rules (YARA/EDR) for the sample"],
    },
    "phishing": {
        "detect": ["Collect the original email with full headers"],
        "analyse": ["Run the phishing analyzer", "Find other recipients and who clicked"],
        "contain": ["Purge the message from mailboxes", "Block sender domain and URLs"],
        "respond": ["Reset passwords / revoke sessions of users who entered credentials"],
        "recover": ["Notify users and run awareness training", "Tighten SPF/DKIM/DMARC"],
    },
    "brute_force": {
        "detect": ["Confirm the failed-login spike in logs"],
        "analyse": ["List source IPs and targeted accounts", "Check for any successful login from those IPs"],
        "contain": ["Block the source IPs", "Lock or protect targeted accounts"],
        "respond": ["Enforce MFA and rate limiting", "Disable password SSH where possible"],
        "recover": ["Monitor authentication logs", "Review lockout policy (Password Policy Audit)"],
    },
}


def guess_playbook(texts: list[str]) -> str:
    joined = " ".join(texts).lower()
    if any(w in joined for w in ("phish", "spf", "dmarc", "link text")):
        return "phishing"
    if any(w in joined for w in ("brute", "failed sign", "failed password")):
        return "brute_force"
    if any(w in joined for w in ("malware", "ransom", "powershell", "packer", "injection", "shadow")):
        return "malware"
    if any(w in joined for w in ("exposed", "open tcp", "git repository", ".env", "listener")):
        return "exposure"
    return "generic"


def checklist(playbook: str) -> list[dict]:
    pb = PLAYBOOKS.get(playbook, PLAYBOOKS["generic"])
    return [{"stage": st, "text": t, "done": False} for st in STAGES[:-1] for t in pb.get(st, [])]


def note(inc: CyberIncident, actor: str, kind: str, text: str) -> None:
    tl = loads(inc.timeline, [])
    tl.append({"t": datetime.now(UTC).isoformat(), "actor": actor, "kind": kind, "text": text[:2000]})
    inc.timeline = dumps(tl[-500:])
    inc.updated_at = datetime.now(UTC)


def as_dict(i: CyberIncident) -> dict:
    cl = loads(i.checklist, [])
    return {
        "id": i.id,
        "title": i.title,
        "severity": i.severity,
        "stage": i.stage,
        "playbook": i.playbook,
        "checklist": cl,
        "progress": round(100 * sum(c["done"] for c in cl) / len(cl)) if cl else 0,
        "timeline": loads(i.timeline, []),
        "finding_ids": loads(i.finding_ids, []),
        "assignee": i.assignee,
        "summary": i.summary,
        "created_at": iso(i.created_at),
        "updated_at": iso(i.updated_at),
        "closed_at": iso(i.closed_at),
    }
