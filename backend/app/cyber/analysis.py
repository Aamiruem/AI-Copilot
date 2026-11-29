"""Local analysis toolkit: nothing here touches the network or executes the input.

- password strength and password-policy audit (NIST SP 800-63B)
- hash identification
- static file analysis ("sandbox" = the file is only read, never run): hashes, type, entropy, PE header,
  suspicious API/command strings, embedded IOCs, built-in signature rules, ClamAV/YARA when installed
- forensic metadata (EXIF, timestamps)
- log analysis (failed logins, brute force, privilege use, suspicious commands)
- phishing email analysis (authentication results, sender mismatch, link/text mismatch, urgency language)
- IOC extraction and classification
"""

import base64
import hashlib
import ipaddress
import math
import re
import shutil
import string
import struct
import subprocess
from collections import Counter
from datetime import UTC, datetime
from email import message_from_string, policy
from email.utils import parseaddr
from pathlib import Path

from .checks import finding

# ------------------------------------------------------------------ passwords
COMMON = {
    "password",
    "123456",
    "123456789",
    "qwerty",
    "abc123",
    "111111",
    "12345678",
    "iloveyou",
    "admin",
    "welcome",
    "monkey",
    "dragon",
    "letmein",
    "football",
    "baseball",
    "sunshine",
    "princess",
    "master",
    "passw0rd",
    "password1",
    "1234567",
    "12345",
    "123123",
    "000000",
    "qwerty123",
    "1q2w3e4r",
    "india123",
    "admin123",
    "root",
    "toor",
    "changeme",
    "secret",
    "trustno1",
    "superman",
    "pakistan",
    "india@123",
}
KEYBOARD_RUNS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890", "0987654321"]


def password_strength(pw: str) -> dict:
    """Entropy estimate with penalties for dictionary words, sequences and repeats. The password is never stored."""
    if not pw:
        return {"score": 0, "label": "empty", "entropy_bits": 0, "crack_time": "instant", "problems": ["Empty."]}
    pool = 0
    pool += 26 if re.search(r"[a-z]", pw) else 0
    pool += 26 if re.search(r"[A-Z]", pw) else 0
    pool += 10 if re.search(r"\d", pw) else 0
    pool += 33 if re.search(r"[^A-Za-z0-9]", pw) else 0
    bits = len(pw) * math.log2(max(pool, 1))
    problems = []
    low = pw.lower()
    leet = low.translate(str.maketrans("@0134$5!7", "aoieassit"))
    if low in COMMON or leet in COMMON or re.sub(r"\d+$", "", leet) in COMMON:
        problems.append("Appears in common-password lists.")
        bits = min(bits, 10)
    for run in KEYBOARD_RUNS:
        for i in range(len(run) - 3):
            if run[i : i + 4] in low:
                problems.append(f"Contains keyboard/number sequence '{run[i : i + 4]}'.")
                bits -= 12
                break
    if re.search(r"(.)\1{2,}", pw):
        problems.append("Contains repeated characters.")
        bits -= 8
    if re.search(r"(19|20)\d{2}", pw):
        problems.append("Contains a year — easy to guess.")
        bits -= 6
    if len(pw) < 12:
        problems.append("Shorter than 12 characters.")
    if pool <= 36 and len(pw) < 16:
        problems.append("Uses only one or two character classes.")
    bits = max(0.0, bits)
    guesses_per_sec = 1e10  # offline fast-hash attacker (GPU rig)
    seconds = (2**bits) / guesses_per_sec / 2
    score = 0 if bits < 28 else 1 if bits < 40 else 2 if bits < 60 else 3 if bits < 80 else 4
    return {
        "score": score,
        "label": ["very weak", "weak", "fair", "strong", "very strong"][score],
        "entropy_bits": round(bits, 1),
        "crack_time": _human_time(seconds),
        "length": len(pw),
        "classes": sum(bool(re.search(p, pw)) for p in (r"[a-z]", r"[A-Z]", r"\d", r"[^A-Za-z0-9]")),
        "problems": problems or ["No obvious weaknesses."],
    }


def _human_time(s: float) -> str:
    for unit, n in (("centuries", 3.15e9), ("years", 3.15e7), ("days", 86400), ("hours", 3600), ("minutes", 60)):
        if s >= n:
            v = s / n
            return f"{v:,.0f} {unit}" if v < 1e6 else f"more than a million {unit}"
    return "less than a minute" if s >= 1 else "instant"


def policy_audit(p: dict) -> list[dict]:
    """Audit a password policy against NIST SP 800-63B and CIS guidance."""
    out = []
    ref = "NIST SP 800-63B §5.1.1"

    def add(title, sev, desc, fix):
        out.append(
            finding(
                title,
                sev,
                category="Password policy",
                check="password_policy",
                host="policy",
                description=desc,
                evidence=f"Policy submitted: {p}",
                remediation=fix,
                attack="T1110",
            )
        )

    min_len = int(p.get("min_length") or 0)
    if min_len < 8:
        add(
            f"Minimum length {min_len} is below 8",
            "high",
            f"{ref} requires at least 8 characters.",
            "Require at least 12 characters (15 for administrators).",
        )
    elif min_len < 12:
        add(
            f"Minimum length {min_len} is below the recommended 12",
            "medium",
            "Short passwords fall quickly to offline cracking.",
            "Raise the minimum to 12+ characters.",
        )
    if int(p.get("max_length") or 64) < 64:
        add("Maximum length below 64", "low", f"{ref}: allow at least 64 characters so passphrases work.", "Allow at least 64 characters.")
    if p.get("rotation_days") and int(p["rotation_days"]) < 365:
        add(
            f"Forced rotation every {p['rotation_days']} days",
            "low",
            "NIST advises against periodic forced changes: they push users toward predictable patterns.",
            "Only force a change on evidence of compromise.",
        )
    if not p.get("blocklist"):
        add(
            "No breached/common password blocklist",
            "high",
            f"{ref} requires checking new passwords against known-compromised lists.",
            "Reject passwords found in breach corpora (e.g. a k-anonymity breach-check API) and common lists.",
        )
    if not p.get("lockout_threshold") and not p.get("rate_limit"):
        add(
            "No lockout or rate limiting on failed logins",
            "high",
            "Unlimited guessing makes online brute force and credential stuffing practical.",
            "Throttle after 5-10 failures per account and per source IP; alert on spikes.",
        )
    elif p.get("lockout_threshold") and int(p["lockout_threshold"]) > 20:
        add(
            "Lockout threshold is very high",
            "medium",
            "More than 20 attempts gives online attackers room.",
            "Use 5-10 attempts with progressive delays.",
        )
    if not p.get("mfa"):
        add(
            "Multi-factor authentication not required",
            "high",
            "Passwords alone do not stop phishing or credential stuffing.",
            "Require MFA (authenticator app or security key), at least for administrators and remote access.",
        )
    if p.get("complexity_rules") and min_len < 12:
        add(
            "Complexity rules instead of length",
            "info",
            "Composition rules (1 upper, 1 digit, 1 symbol) add little strength compared with length.",
            "Favour length and blocklists over composition rules.",
        )
    if p.get("storage") and p["storage"].lower() not in ("argon2", "argon2id", "bcrypt", "scrypt", "pbkdf2"):
        add(
            f"Weak password storage ({p['storage']})",
            "critical",
            "Fast or unsalted hashes are cracked in bulk after a database leak.",
            "Store passwords with Argon2id (or bcrypt/scrypt) with a per-user salt.",
        )
    if not out:
        add("Password policy meets the audited baseline", "info", "No gaps found against the checks performed.", "Review annually.")
    return out


# ------------------------------------------------------------------ hashes
HASH_PATTERNS = [
    (r"^\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{53}$", "bcrypt", "3200"),
    (r"^\$argon2(id|i|d)\$", "Argon2", "—"),
    (r"^\$6\$", "SHA-512 crypt (Linux /etc/shadow)", "1800"),
    (r"^\$5\$", "SHA-256 crypt", "7400"),
    (r"^\$1\$", "MD5 crypt", "500"),
    (r"^\$apr1\$", "Apache MD5 (htpasswd)", "1600"),
    (r"^\$y\$", "yescrypt", "—"),
    (r"^pbkdf2_sha256\$", "Django PBKDF2-SHA256", "10000"),
    (r"^\{SHA\}[A-Za-z0-9+/=]{28}$", "LDAP SHA-1 (base64)", "101"),
    (r"^[a-f0-9]{32}:[a-z0-9]+$", "MD5 with salt (md5($pass.$salt))", "10"),
    (r"^[A-Fa-f0-9]{32}$", "MD5 or NTLM (32 hex)", "0 / 1000"),
    (r"^[A-Fa-f0-9]{40}$", "SHA-1 (40 hex)", "100"),
    (r"^[A-Fa-f0-9]{56}$", "SHA-224 / SHA3-224", "1300 / 17300"),
    (r"^[A-Fa-f0-9]{64}$", "SHA-256 / SHA3-256 (64 hex)", "1400 / 17400"),
    (r"^[A-Fa-f0-9]{96}$", "SHA-384", "10800"),
    (r"^[A-Fa-f0-9]{128}$", "SHA-512 / SHA3-512 / Whirlpool (128 hex)", "1700 / 17600"),
    (r"^[A-Fa-f0-9]{16}$", "MySQL323 / half MD5 / CRC-64", "200"),
    (r"^\*[A-F0-9]{40}$", "MySQL 4.1+ (SHA1(SHA1))", "300"),
    (r"^[A-Fa-f0-9]{8}$", "CRC-32 / Adler-32", "11500"),
    (r"^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$", "JSON Web Token (not a hash: decodable)", "16500"),
]
FAST = {"MD5", "SHA-1", "NTLM", "MySQL", "CRC"}


def identify_hash(value: str) -> dict:
    v = value.strip()
    matches = [{"type": name, "hashcat_mode": mode} for pat, name, mode in HASH_PATTERNS if re.match(pat, v)]
    note = ""
    if matches and any(k in matches[0]["type"] for k in FAST):
        note = "Fast, unsalted hash: unsuitable for passwords. Use Argon2id or bcrypt."
    elif matches and any(k in matches[0]["type"] for k in ("bcrypt", "Argon2", "yescrypt")):
        note = "Slow, salted password hash: good choice for password storage."
    jwt = None
    if matches and matches[0]["type"].startswith("JSON Web Token"):
        try:
            head, body = (base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)).decode() for p in v.split(".")[:2])
            jwt = {"header": head, "payload": body}
            if '"none"' in head.lower():
                note = "JWT uses alg=none: signature is not verified — critical if a server accepts it."
        except (ValueError, UnicodeDecodeError):
            pass
    return {"input_length": len(v), "candidates": matches or [{"type": "Unknown format", "hashcat_mode": "—"}], "note": note, "jwt": jwt}


def digests(data: bytes) -> dict:
    return {
        "md5": hashlib.md5(data).hexdigest(),
        "sha1": hashlib.sha1(data).hexdigest(),  # noqa: S324 - IOC formats
        "sha256": hashlib.sha256(data).hexdigest(),
        "sha512": hashlib.sha512(data).hexdigest(),
    }


# ------------------------------------------------------------------ IOCs
IOC_RE = {
    "url": re.compile(r"\bhttps?://[^\s\"'<>()]{4,300}", re.I),
    "domain": re.compile(
        r"\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|net|org|io|ru|cn|info|biz|xyz|top|"
        r"in|co|me|tk|ml|ga|cf|gq|pw|cc|su|onion|online|site|club|shop|app|dev)\b",
        re.I,
    ),
    "ipv4": re.compile(r"\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b"),
    "email": re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
    "md5": re.compile(r"\b[a-fA-F0-9]{32}\b"),
    "sha1": re.compile(r"\b[a-fA-F0-9]{40}\b"),
    "sha256": re.compile(r"\b[a-fA-F0-9]{64}\b"),
    "cve": re.compile(r"\bCVE-\d{4}-\d{4,7}\b", re.I),
    "btc": re.compile(r"\b(?:bc1|[13])[a-km-zA-HJ-NP-Z1-9]{25,39}\b"),
    "registry": re.compile(r"\bHK(?:LM|CU|EY_LOCAL_MACHINE|EY_CURRENT_USER)\\[^\s\"']{3,200}", re.I),
}


INTERNAL_NETS = [
    ipaddress.ip_network(n)
    for n in (
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "255.255.255.255/32",
    )
]


def extract_iocs(text: str, limit: int = 200) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for kind, rx in IOC_RE.items():
        vals = []
        for m in rx.findall(text):
            v = m if isinstance(m, str) else m[0]
            if kind == "ipv4":
                try:
                    if any(ipaddress.ip_address(v) in n for n in INTERNAL_NETS):
                        continue
                except ValueError:
                    continue
            if v not in vals:
                vals.append(v)
            if len(vals) >= limit:
                break
        if kind == "domain":  # drop domains that are only part of an extracted URL/email we already have
            vals = [d for d in vals if not re.match(r"^\d+\.\d+", d)]
        if vals:
            out[kind] = vals
    for h in ("sha256", "sha1"):  # longer hashes are not also md5s
        for v in out.get(h, []):
            out["md5"] = [m for m in out.get("md5", []) if m not in v]
    return {k: v for k, v in out.items() if v}


def classify_ioc(value: str) -> dict:
    v = value.strip()
    for kind in ("url", "email", "cve", "sha256", "sha1", "md5", "ipv4", "domain", "btc"):
        if IOC_RE[kind].fullmatch(v):
            info: dict = {"value": v, "type": kind}
            if kind == "ipv4":
                ip = ipaddress.ip_address(v)
                info["scope"] = "private" if ip.is_private else "loopback" if ip.is_loopback else "public"
            return info
    try:
        ip = ipaddress.ip_address(v)
        return {"value": v, "type": f"ipv{ip.version}", "scope": "public" if ip.is_global else "private"}
    except ValueError:
        return {"value": v, "type": "unknown"}


# ------------------------------------------------------------------ static file analysis
MAGIC = [
    (b"MZ", "Windows executable (PE)"),
    (b"\x7fELF", "Linux executable (ELF)"),
    (b"%PDF", "PDF document"),
    (b"PK\x03\x04", "ZIP container (zip, docx, xlsx, jar, apk)"),
    (b"\xd0\xcf\x11\xe0", "OLE2 (legacy Office doc / MSI)"),
    (b"\x89PNG", "PNG image"),
    (b"\xff\xd8\xff", "JPEG image"),
    (b"GIF8", "GIF image"),
    (b"Rar!", "RAR archive"),
    (b"7z\xbc\xaf", "7-Zip archive"),
    (b"\x1f\x8b", "GZIP archive"),
    (b"#!", "Script with shebang"),
    (b"\xca\xfe\xba\xbe", "Mach-O universal / Java class"),
    (b"{\\rtf", "RTF document"),
]
SUSPICIOUS = [
    (r"VirtualAlloc(Ex)?|WriteProcessMemory|CreateRemoteThread|NtUnmapViewOfSection", "Process injection APIs", "high", "T1055"),
    (r"URLDownloadToFile|InternetOpenUrl|WinHttpOpen|bitsadmin\s+/transfer", "Downloads payloads from the internet", "medium", "T1105"),
    (r"powershell(\.exe)?\s+[^\n]{0,40}-(e|enc|encodedcommand)\b", "Encoded PowerShell command", "high", "T1059.001,T1027"),
    (r"IEX\s*\(|Invoke-Expression|DownloadString\(", "PowerShell download-and-execute", "high", "T1059.001"),
    (r"cmd(\.exe)?\s+/c\s", "Spawns cmd.exe", "low", "T1059.003"),
    (
        r"vssadmin(\.exe)?\s+delete\s+shadows|wbadmin\s+delete|bcdedit.+recoveryenabled\s+no",
        "Deletes backups / shadow copies (ransomware behaviour)",
        "critical",
        "T1490",
    ),
    (r"\\CurrentVersion\\Run\b|schtasks\s+/create|New-Service|sc\s+create", "Persistence mechanism", "high", "T1547.001,T1053.005"),
    (r"mimikatz|sekurlsa|lsass(\.exe)?|procdump.+lsass", "Credential dumping references", "critical", "T1003.001"),
    (r"keylog|GetAsyncKeyState|SetWindowsHookEx", "Keylogging APIs", "high", "T1056.001"),
    (r"IsDebuggerPresent|CheckRemoteDebuggerPresent|vmware|virtualbox|sandboxie", "Anti-analysis / sandbox evasion", "medium", "T1497"),
    (
        r"AutoOpen|Document_Open|Workbook_Open|Shell\(|WScript\.Shell|CreateObject\(",
        "Office macro auto-execution",
        "high",
        "T1204.002,T1059.005",
    ),
    (r"/JavaScript|/JS\s|/OpenAction|/Launch|/EmbeddedFile", "PDF active content", "medium", "T1204.002"),
    (r"\.onion\b", "Tor hidden-service address", "medium", "T1090.003"),
    (r"your files (have been|are) encrypted|bitcoin|decrypt(ion)? key|ransom", "Ransom note language", "high", "T1486"),
    (r"(?:[A-Za-z0-9+/]{4}){60,}={0,2}", "Large base64 blob (possible embedded payload)", "low", "T1027"),
    (r"chmod\s+\+x|/dev/tcp/|nc\s+-e|bash\s+-i\s+>&", "Reverse shell / Unix execution pattern", "high", "T1059.004"),
    (r"crontab\s+-|/etc/cron", "Cron persistence", "medium", "T1053.003"),
]


def entropy(data: bytes) -> float:
    if not data:
        return 0.0
    counts = Counter(data)
    n = len(data)
    return -sum(c / n * math.log2(c / n) for c in counts.values())


def printable_strings(data: bytes, min_len: int = 5, limit: int = 5000) -> list[str]:
    out = []
    for m in re.finditer(rb"[\x20-\x7e]{%d,}" % min_len, data):
        out.append(m.group().decode("ascii"))
        if len(out) >= limit:
            break
    for m in re.finditer(rb"(?:[\x20-\x7e]\x00){%d,}" % min_len, data):  # UTF-16LE strings in PE files
        out.append(m.group().decode("utf-16le", "ignore"))
        if len(out) >= limit * 2:
            break
    return out


def pe_info(data: bytes) -> dict | None:
    if data[:2] != b"MZ" or len(data) < 0x40:
        return None
    try:
        off = struct.unpack_from("<I", data, 0x3C)[0]
        if data[off : off + 4] != b"PE\x00\x00":
            return None
        machine, nsec, ts = struct.unpack_from("<HHI", data, off + 4)
        opt = off + 24
        magic = struct.unpack_from("<H", data, opt)[0]
        sec_table = opt + struct.unpack_from("<H", data, off + 20)[0]
        sections = []
        for i in range(min(nsec, 40)):
            s = sec_table + i * 40
            name = data[s : s + 8].rstrip(b"\x00").decode("latin-1")
            raw_size, raw_ptr = struct.unpack_from("<II", data, s + 16)
            chunk = data[raw_ptr : raw_ptr + raw_size]
            chars = struct.unpack_from("<I", data, s + 36)[0]
            sections.append(
                {
                    "name": name,
                    "size": raw_size,
                    "entropy": round(entropy(chunk), 2),
                    "executable": bool(chars & 0x20000000),
                    "writable": bool(chars & 0x80000000),
                }
            )
        return {
            "machine": {0x14C: "x86", 0x8664: "x64", 0xAA64: "ARM64"}.get(machine, hex(machine)),
            "format": "PE32+" if magic == 0x20B else "PE32",
            "sections": sections,
            "compiled": datetime.fromtimestamp(ts, UTC).isoformat() if 0 < ts < 4102444800 else f"invalid ({ts})",
        }
    except struct.error:
        return None


def analyze_file(path: Path, name: str, ctx=None) -> tuple[dict, list[dict]]:
    data = path.read_bytes()
    h = digests(data)
    kind = next((label for sig, label in MAGIC if data.startswith(sig)), "Unknown / text")
    ext = Path(name).suffix.lower()
    ent = entropy(data)
    strings = printable_strings(data)
    joined = "\n".join(strings)
    report: dict = {
        "name": name,
        "size": len(data),
        "type": kind,
        "extension": ext,
        "entropy": round(ent, 3),
        "hashes": h,
        "strings_count": len(strings),
        "pe": pe_info(data),
    }
    out: list[dict] = []

    def add(title, sev, desc, evidence, attack="", confidence="medium", fix=""):
        out.append(
            finding(
                title,
                sev,
                category="Malware analysis",
                check="file",
                host=name,
                description=desc,
                evidence=evidence,
                attack=attack,
                confidence=confidence,
                remediation=fix or "Do not run this file. Quarantine it and search endpoints for the SHA-256.",
            )
        )

    out.append(
        finding(
            f"File identity: {name}",
            "info",
            category="Forensics",
            check="file",
            host=name,
            description="Hashes are stable identifiers to search in threat-intelligence platforms and EDR.",
            evidence=f"Type: {kind}\nSize: {len(data):,} bytes\nEntropy: {ent:.3f} bits/byte\n"
            + "\n".join(f"{k.upper()}: {v}" for k, v in h.items()),
        )
    )
    exec_types = ("Windows executable", "Linux executable", "Script")
    if ext in (".pdf", ".docx", ".xlsx", ".jpg", ".png", ".txt", ".doc") and kind.startswith(exec_types):
        add(
            "File extension disguises an executable",
            "high",
            f"The name ends in {ext} but the content is a {kind}.",
            f"Magic bytes: {data[:8].hex()}",
            "T1036.008",
            "high",
        )
    if re.search(r"\.(pdf|docx?|xlsx?|jpg|png|txt)\s*\.(exe|scr|js|vbs|bat|cmd|ps1|lnk|hta)$", name, re.I):
        add(
            "Double file extension",
            "high",
            "A classic trick to make an executable look like a document.",
            f"File name: {name}",
            "T1036.007",
            "high",
        )
    if ent > 7.2 and len(data) > 4096 and not kind.startswith(("ZIP", "GZIP", "RAR", "7-Zip", "PNG", "JPEG", "GIF")):
        add(
            "Very high entropy (packed or encrypted content)",
            "medium",
            "Entropy above 7.2 in a non-archive file usually means packing, encryption or an embedded payload.",
            f"Entropy {ent:.3f} bits/byte over {len(data):,} bytes",
            "T1027.002",
        )
    pe = report["pe"]
    if pe:
        for s in pe["sections"]:
            if s["executable"] and s["writable"]:
                add(
                    f"PE section {s['name']} is writable and executable",
                    "medium",
                    "W+X sections are typical of self-modifying or unpacking code.",
                    str(s),
                    "T1027.002",
                )
            if s["name"].upper().startswith(("UPX", ".ASPACK", ".PETITE", ".MPRESS", ".THEMIDA")):
                add(
                    f"Packer section {s['name']}",
                    "medium",
                    "The executable is compressed/protected by a packer.",
                    str(s),
                    "T1027.002",
                    "high",
                )
    for pat, title, sev, attack in SUSPICIOUS:
        m = re.search(pat, joined, re.I)
        if m:
            ctx and ctx.check()
            add(title, sev, f"String pattern associated with: {title.lower()}.", f"Matched: {m.group(0)[:200]}", attack)
    iocs = extract_iocs(joined)
    report["iocs"] = iocs
    if iocs:
        out.append(
            finding(
                "Indicators extracted from the file",
                "info",
                category="Threat intelligence",
                check="file",
                host=name,
                confidence="medium",
                description="Network and file indicators embedded in the file's strings.",
                evidence="\n".join(f"{k}: {', '.join(v[:15])}" for k, v in iocs.items()),
            )
        )
    report["engines"] = _external_engines(path, out, name)
    return report, out


def _external_engines(path: Path, out: list[dict], name: str) -> list[str]:
    used = []
    clam = shutil.which("clamscan")
    if clam:
        used.append("ClamAV")
        try:
            p = subprocess.run([clam, "--no-summary", str(path)], capture_output=True, text=True, timeout=120)  # noqa: S603
            if p.returncode == 1:
                out.append(
                    finding(
                        "ClamAV signature match",
                        "critical",
                        category="Malware analysis",
                        check="clamav",
                        host=name,
                        confidence="high",
                        evidence=p.stdout.strip()[:1000],
                        remediation="Quarantine the file and investigate where it came from.",
                    )
                )
        except subprocess.TimeoutExpired:
            pass
    try:
        import yara  # type: ignore

        rules_dir = Path(__file__).parent / "yara"
        files = {f.stem: str(f) for f in rules_dir.glob("*.yar")} if rules_dir.exists() else {}
        if files:
            used.append("YARA")
            for m in yara.compile(filepaths=files).match(str(path), timeout=60):
                out.append(
                    finding(
                        f"YARA rule matched: {m.rule}",
                        "high",
                        category="Malware analysis",
                        check="yara",
                        host=name,
                        confidence="high",
                        evidence=str(m.strings)[:1000],
                    )
                )
    except ImportError:
        pass
    return used


def forensic_metadata(path: Path, name: str) -> tuple[dict, list[dict]]:
    meta: dict = {}
    try:
        from PIL import ExifTags, Image

        with Image.open(path) as img:
            meta["image"] = {"format": img.format, "size": img.size, "mode": img.mode}
            exif = img.getexif()
            tags = {ExifTags.TAGS.get(k, str(k)): str(v)[:200] for k, v in exif.items()}
            gps = exif.get_ifd(0x8825) if exif else {}
            if gps:
                tags["GPSInfo"] = {ExifTags.GPSTAGS.get(k, str(k)): str(v) for k, v in gps.items()}
            meta["exif"] = tags
    except Exception:  # noqa: BLE001 - not an image
        pass
    data = path.read_bytes()
    if data.startswith(b"%PDF"):
        info = {}
        for key in (b"Author", b"Creator", b"Producer", b"CreationDate", b"ModDate", b"Title"):
            m = re.search(rb"/" + key + rb"\s*\(([^)]{0,200})\)", data)
            if m:
                info[key.decode()] = m.group(1).decode("latin-1")
        meta["pdf"] = info
    if data.startswith(b"PK\x03\x04"):
        import io
        import zipfile

        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                meta["archive"] = [
                    {"name": i.filename, "size": i.file_size, "modified": "{:04d}-{:02d}-{:02d} {:02d}:{:02d}".format(*i.date_time[:5])}
                    for i in z.infolist()[:200]
                ]
                if "docProps/core.xml" in z.namelist():
                    core = z.read("docProps/core.xml").decode("utf-8", "ignore")
                    meta["office"] = dict(re.findall(r"<(?:dc|cp|dcterms):(\w+)[^>]*>([^<]{0,200})<", core))
        except zipfile.BadZipFile:
            pass
    out = []
    if meta.get("exif", {}).get("GPSInfo"):
        out.append(
            finding(
                "Image contains GPS location",
                "medium",
                category="Privacy / forensics",
                check="forensics",
                host=name,
                evidence=str(meta["exif"]["GPSInfo"])[:600],
                description="The photo reveals where it was taken.",
                remediation="Strip EXIF metadata before publishing images.",
            )
        )
    author = (meta.get("pdf") or {}).get("Author") or (meta.get("office") or {}).get("creator")
    if author:
        out.append(
            finding(
                "Document author recorded in metadata",
                "low",
                category="Privacy / forensics",
                check="forensics",
                host=name,
                evidence=f"Author: {author}",
                description="Metadata reveals user names useful for phishing or password guessing.",
                remediation="Remove document metadata before sharing externally.",
            )
        )
    out.append(
        finding(
            f"Forensic metadata of {name}",
            "info",
            category="Forensics",
            check="forensics",
            host=name,
            evidence=str(meta)[:3500] if meta else "No embedded metadata found.",
        )
    )
    return meta, out


# ------------------------------------------------------------------ logs
LOG_RULES = [
    (r"Failed password for (invalid user )?(\S+) from (\S+)", "ssh_fail"),
    (r"Invalid user (\S+) from (\S+)", "ssh_invalid"),
    (r"authentication failure;.*rhost=(\S+)", "pam_fail"),
    (r"Accepted (password|publickey) for (\S+) from (\S+)", "ssh_ok"),
    (r"An account failed to log on|EventID[=: ]+4625", "win_fail"),
    (r"EventID[=: ]+4624", "win_ok"),
    (r"EventID[=: ]+(4720|4728|4732|4756)", "win_account_change"),
    (r"EventID[=: ]+1102|audit log was cleared", "log_cleared"),
    (r"sudo: .*COMMAND=(.+)", "sudo"),
    (r"\" (4\d\d|5\d\d) \d+", "http_error"),
    (r"(union\s+select|<script|\.\./\.\./|/etc/passwd|cmd\.exe|\$\{jndi:)", "web_attack"),
    (r"(wget|curl)\s+http[^\s]+\s*\|\s*(sh|bash)", "download_exec"),
    (r"auth\.login_failed", "app_fail"),
]
IP_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")


def analyze_logs(text: str) -> tuple[dict, list[dict]]:
    lines = text.splitlines()[:200000]
    counts: Counter = Counter()
    fail_ips: Counter = Counter()
    fail_users: Counter = Counter()
    samples: dict[str, list[str]] = {}
    for line in lines:
        for pat, tag in LOG_RULES:
            m = re.search(pat, line, re.I)
            if not m:
                continue
            counts[tag] += 1
            samples.setdefault(tag, [])
            if len(samples[tag]) < 5:
                samples[tag].append(line[:300])
            if tag in ("ssh_fail", "ssh_invalid", "pam_fail", "win_fail", "app_fail", "web_attack", "http_error"):
                ips = IP_RE.findall(line)
                if ips:
                    fail_ips[ips[-1]] += 1
                if tag == "ssh_fail":
                    fail_users[m.group(2)] += 1
    out: list[dict] = []

    def add(title, sev, tag, desc, fix, attack=""):
        out.append(
            finding(
                title,
                sev,
                category="Log analysis",
                check="logs",
                host="logs",
                description=desc,
                evidence="\n".join(samples.get(tag, []))[:3000],
                remediation=fix,
                attack=attack,
            )
        )

    brute = [(ip, n) for ip, n in fail_ips.most_common(20) if n >= 10]
    if brute:
        out.append(
            finding(
                f"Brute-force pattern from {len(brute)} source(s)",
                "high",
                category="Log analysis",
                check="logs",
                host="logs",
                attack="T1110.001",
                description="Ten or more failed authentications / attack requests from the same address.",
                evidence="\n".join(f"{ip}: {n} events" for ip, n in brute),
                remediation="Block the sources, enable fail2ban/CrowdSec, require keys or MFA.",
            )
        )
    if counts["ssh_ok"] and brute and any(ip in " ".join(samples.get("ssh_ok", [])) for ip, _ in brute):
        add(
            "Successful login from an address that was brute-forcing",
            "critical",
            "ssh_ok",
            "A source with many failures later authenticated: possible compromised account.",
            "Reset the account's credentials, review its session activity, isolate the host.",
            "T1078",
        )
    if counts["log_cleared"]:
        add(
            "Audit log was cleared",
            "high",
            "log_cleared",
            "Clearing logs is a common anti-forensics step.",
            "Investigate who cleared it; forward logs to a central SIEM.",
            "T1070.001",
        )
    if counts["win_account_change"]:
        add(
            "Accounts created or added to groups",
            "medium",
            "win_account_change",
            "New accounts or privileged group changes should be verified.",
            "Confirm each change was authorised.",
            "T1136",
        )
    if counts["web_attack"]:
        add(
            f"{counts['web_attack']} web attack signature(s) in requests",
            "medium",
            "web_attack",
            "Requests contain SQL injection, XSS, path traversal or JNDI patterns.",
            "Check whether any returned 200; add WAF rules; patch the application.",
            "T1190",
        )
    if counts["download_exec"]:
        add(
            "Download-and-execute command observed",
            "high",
            "download_exec",
            "A command piped downloaded content into a shell.",
            "Find the process and the URL; treat the host as suspect.",
            "T1105,T1059.004",
        )
    if counts["sudo"]:
        add(
            f"{counts['sudo']} privileged (sudo) command(s)",
            "info",
            "sudo",
            "Privileged commands for review.",
            "Verify unusual commands.",
            "T1548.003",
        )
    summary = {
        "lines": len(lines),
        "matches": dict(counts),
        "top_failed_sources": fail_ips.most_common(10),
        "top_failed_users": fail_users.most_common(10),
    }
    if not out:
        out.append(
            finding(
                "No suspicious patterns in the submitted log",
                "info",
                category="Log analysis",
                check="logs",
                host="logs",
                evidence=f"{len(lines)} lines analysed; signature counts: {dict(counts) or 'none'}",
            )
        )
    return summary, out


# ------------------------------------------------------------------ phishing
URGENT = re.compile(
    r"\b(urgent|immediately|suspend(ed)?|verify your (account|identity)|within 24 hours|final notice|"
    r"unusual (sign-in|activity)|password (will )?expire|confirm your|locked|invoice attached|"
    r"gift card|wire transfer|kyc|otp)\b",
    re.I,
)


def analyze_email(raw: str) -> tuple[dict, list[dict]]:
    msg = message_from_string(raw, policy=policy.default)
    frm = parseaddr(str(msg.get("From", "")))
    reply = parseaddr(str(msg.get("Reply-To", "")))
    ret = parseaddr(str(msg.get("Return-Path", "")))
    auth = " ".join(str(v) for v in msg.get_all("Authentication-Results", []) or [])
    body_parts = []
    for part in msg.walk() if msg.is_multipart() else [msg]:
        if part.get_content_type() in ("text/plain", "text/html"):
            try:
                body_parts.append(part.get_content())
            except (LookupError, ValueError):
                body_parts.append(str(part.get_payload(decode=True) or b"", "latin-1"))
    body = "\n".join(body_parts) or (raw.split("\n\n", 1)[1] if "\n\n" in raw else raw)
    links = re.findall(r'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', body, re.I | re.S)
    attachments = [p.get_filename() for p in msg.walk() if p.get_filename()]
    out: list[dict] = []
    dom = frm[1].split("@")[-1].lower() if "@" in frm[1] else ""

    def add(title, sev, evidence, desc, attack="T1566"):
        out.append(
            finding(
                title,
                sev,
                category="Phishing",
                check="phishing",
                host=dom or "email",
                evidence=evidence,
                description=desc,
                attack=attack,
                remediation="Do not click links or open attachments. Report it to your security team and "
                "block the sender domain / URLs if confirmed malicious.",
            )
        )

    for mech in ("spf", "dkim", "dmarc"):
        m = re.search(mech + r"=(\w+)", auth, re.I)
        if m and m.group(1).lower() in ("fail", "softfail", "none", "permerror", "temperror"):
            add(
                f"{mech.upper()} {m.group(1).lower()}",
                "high" if mech == "dmarc" or m.group(1).lower() == "fail" else "medium",
                f"Authentication-Results: {auth[:500]}",
                f"The message failed {mech.upper()} authentication: the sender may be spoofed.",
            )
    if not auth:
        add(
            "No Authentication-Results header",
            "low",
            "Header missing",
            "Cannot confirm SPF/DKIM/DMARC; paste the full original headers for a complete check.",
        )
    if reply[1] and dom and reply[1].split("@")[-1].lower() != dom:
        add(
            "Reply-To differs from From domain",
            "medium",
            f"From: {frm[1]}\nReply-To: {reply[1]}",
            "Replies go to a different domain than the apparent sender — common in BEC fraud.",
        )
    if ret[1] and dom and ret[1].split("@")[-1].lower() != dom:
        add(
            "Return-Path differs from From domain",
            "low",
            f"From: {frm[1]}\nReturn-Path: {ret[1]}",
            "The envelope sender differs from the visible sender.",
        )
    if (
        frm[0]
        and re.search(r"(paypal|microsoft|google|apple|amazon|bank|sbi|hdfc|icici|netflix|dhl|fedex)", frm[0], re.I)
        and dom
        and not re.search(r"(paypal|microsoft|google|apple|amazon|sbi|hdfc|icici|netflix|dhl|fedex)\.", dom)
    ):
        add(
            "Display name impersonates a brand",
            "high",
            f"From: {frm[0]} <{frm[1]}>",
            "The display name names a well-known brand but the address domain does not belong to it.",
            "T1566,T1656",
        )
    for href, text in links[:50]:
        shown = re.sub(r"<[^>]+>", "", text).strip()
        hd = re.sub(r"^https?://", "", href).split("/")[0].lower()
        if re.match(r"https?://", shown) and hd and hd not in shown.lower():
            add(
                "Link text shows a different URL than its target",
                "high",
                f"Shown: {shown}\nActual: {href}",
                "The visible link hides its real destination.",
                "T1566.002",
            )
        if re.match(r"^https?://\d+\.\d+\.\d+\.\d+", href):
            add("Link points to a raw IP address", "medium", href, "Legitimate services rarely link to bare IPs.", "T1566.002")
        if re.search(r"xn--|bit\.ly|tinyurl|t\.co/|is\.gd|cutt\.ly|rb\.gy", href, re.I):
            add("Shortened or punycode link", "medium", href, "Hides the real destination or imitates a domain.", "T1566.002")
    for a in attachments:
        if re.search(r"\.(exe|scr|js|vbs|bat|cmd|ps1|hta|iso|img|lnk|docm|xlsm|html?)$", a or "", re.I):
            add(f"Risky attachment type: {a}", "high", a, "This file type can execute code or bypass mail filters.", "T1566.001")
    urgent = sorted({m.group(0).lower() for m in URGENT.finditer(body)})
    if urgent:
        add(
            "Pressure / urgency language",
            "low" if len(urgent) < 3 else "medium",
            ", ".join(urgent),
            "Social-engineering language designed to rush the reader.",
            "T1566",
        )
    iocs = extract_iocs(raw)
    risk = sum({"critical": 40, "high": 25, "medium": 12, "low": 5}.get(f["severity"], 0) for f in out)
    verdict = "likely phishing" if risk >= 50 else "suspicious" if risk >= 20 else "no strong phishing indicators"
    summary = {
        "from": f"{frm[0]} <{frm[1]}>",
        "subject": str(msg.get("Subject", "")),
        "reply_to": reply[1],
        "links": len(links),
        "attachments": attachments,
        "risk": min(100, risk),
        "verdict": verdict,
        "iocs": iocs,
    }
    return summary, out


def b64(text: str, decode: bool) -> str:
    if decode:
        return base64.b64decode(text.strip() + "=" * (-len(text.strip()) % 4)).decode("utf-8", "replace")
    return base64.b64encode(text.encode()).decode()


def rot13(text: str) -> str:
    lc, uc = string.ascii_lowercase, string.ascii_uppercase
    return text.translate(str.maketrans(lc + uc, lc[13:] + lc[:13] + uc[13:] + uc[:13]))
