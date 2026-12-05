"""MAC address vendor lookup (OUI = the first 3 bytes, assigned to manufacturers by the IEEE).

Sources, in order — only real registries, never a guessed list:
1. backend/data/oui.csv: the official IEEE MA-L registry, downloaded on request by an administrator.
2. Nmap's nmap-mac-prefixes or Wireshark's manuf file, when those tools are installed.
Independently of any registry, a MAC with the "locally administered" bit set is reported as randomized: phones and
laptops use such private addresses per Wi-Fi network, so no manufacturer can be known from them.
"""

import csv
import io
import re
import threading
from pathlib import Path

import httpx

from ..config import DATA_DIR

IEEE_URL = "https://standards-oui.ieee.org/oui/oui.csv"
IEEE_FILE = DATA_DIR / "oui.csv"
TOOL_FILES = [
    ("nmap", Path("/usr/share/nmap/nmap-mac-prefixes")),
    ("nmap", Path("/usr/local/share/nmap/nmap-mac-prefixes")),
    ("nmap", Path(r"C:\Program Files (x86)\Nmap\nmap-mac-prefixes")),
    ("nmap", Path(r"C:\Program Files\Nmap\nmap-mac-prefixes")),
    ("wireshark", Path("/usr/share/wireshark/manuf")),
    ("wireshark", Path(r"C:\Program Files\Wireshark\manuf")),
]
MAC_RX = re.compile(r"^([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})(?:[:-]?[0-9a-f]{2}){3}$", re.I)

_lock = threading.Lock()
_table: dict[str, str] | None = None
_source = ""


class OuiError(RuntimeError):
    pass


def prefix(mac: str) -> str | None:
    m = MAC_RX.match((mac or "").strip())
    return "".join(m.groups()).upper() if m else None


def randomized(mac: str) -> bool:
    """Locally administered (second-lowest bit of the first byte): a private / randomized address."""
    p = prefix(mac)
    return bool(p) and bool(int(p[:2], 16) & 0b10)


def parse_ieee(text: str) -> dict[str, str]:
    rows = csv.reader(io.StringIO(text))
    head = next(rows, [])
    if len(head) < 3 or "Assignment" not in head[1]:
        raise OuiError("That file is not the IEEE OUI registry.")
    return {r[1].strip().upper(): r[2].strip() for r in rows if len(r) >= 3 and re.fullmatch(r"[0-9A-Fa-f]{6}", r[1].strip())}


def parse_nmap(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        if len(line) > 7 and not line.startswith("#") and re.fullmatch(r"[0-9A-Fa-f]{6}", line[:6]):
            out[line[:6].upper()] = line[7:].strip()
    return out


def parse_manuf(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        parts = line.split("\t")
        m = re.fullmatch(r"([0-9A-Fa-f]{2})[:-]([0-9A-Fa-f]{2})[:-]([0-9A-Fa-f]{2})", parts[0].strip()) if parts else None
        if m and len(parts) >= 2:
            out["".join(m.groups()).upper()] = (parts[2] if len(parts) > 2 and parts[2].strip() else parts[1]).strip()
    return out


def _load() -> dict[str, str]:
    global _table, _source
    with _lock:
        if _table is not None:
            return _table
        table, source = {}, ""
        try:
            if IEEE_FILE.is_file():
                table, source = parse_ieee(IEEE_FILE.read_text(encoding="utf-8", errors="replace")), "IEEE registry"
        except (OSError, OuiError):
            table = {}
        if not table:
            for kind, path in TOOL_FILES:
                try:
                    if path.is_file():
                        text = path.read_text(encoding="utf-8", errors="replace")
                        table = parse_nmap(text) if kind == "nmap" else parse_manuf(text)
                        source = f"{kind} ({path})"
                        break
                except OSError:
                    continue
        _table, _source = table, source
        return table


def reset() -> None:
    global _table
    with _lock:
        _table = None


def status() -> dict:
    t = _load()
    return {"source": _source or "none", "entries": len(t), "ieee_file": IEEE_FILE.is_file()}


def lookup(mac: str) -> dict:
    """{vendor, randomized} for a MAC. vendor is None when unknown or randomized (no vendor can be known)."""
    p = prefix(mac)
    if not p:
        return {"vendor": None, "randomized": False}
    if randomized(mac):
        return {"vendor": None, "randomized": True}
    return {"vendor": _load().get(p), "randomized": False}


def download() -> dict:
    """Fetch the official IEEE registry (≈4 MB) and cache it in backend/data/oui.csv."""
    try:
        r = httpx.get(IEEE_URL, timeout=60, follow_redirects=True, headers={"User-Agent": "Autopilot-CyberCommand/1.0"})
        r.raise_for_status()
    except httpx.HTTPError as exc:
        raise OuiError(f"Could not download the IEEE registry: {exc}") from exc
    table = parse_ieee(r.text)
    if len(table) < 10000:
        raise OuiError("The downloaded registry looks incomplete; kept the previous one.")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = IEEE_FILE.with_suffix(".tmp")
    tmp.write_text(r.text, encoding="utf-8")
    tmp.replace(IEEE_FILE)
    reset()
    return status()
