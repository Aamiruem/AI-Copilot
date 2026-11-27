"""Defensive static scan of workspace code: leaked secrets and risky patterns (no network, no exploitation)."""
import re

from .base import ToolError, register, schema
from .files import rel, safe_path

TEXT_SUFFIXES = {".py", ".js", ".ts", ".tsx", ".jsx", ".java", ".go", ".rb", ".php", ".cs", ".env", ".yml",
                 ".yaml", ".json", ".toml", ".ini", ".cfg", ".sh", ".ps1", ".sql", ".txt", ".md", ".html"}

RULES: list[tuple[str, str, re.Pattern, str]] = [
    ("high", "AWS access key", re.compile(r"AKIA[0-9A-Z]{16}"), "Revoke the key and load it from a secrets manager."),
    ("high", "Private key material", re.compile(r"-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"),
     "Remove the key from source control and rotate it."),
    ("high", "Hard-coded secret", re.compile(
        r"""(?i)(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["'][^"'\s]{8,}["']"""),
     "Move secrets to environment variables or a vault."),
    ("high", "Shell injection risk", re.compile(r"shell\s*=\s*True"), "Pass an argument list and avoid shell=True."),
    ("high", "Dynamic code execution", re.compile(r"(?<![\w.])(eval|exec)\s*\("), "Avoid eval/exec on untrusted input."),
    ("medium", "OS command execution", re.compile(r"os\.system\s*\(|os\.popen\s*\("), "Use subprocess with an argument list."),
    ("high", "Unsafe deserialization", re.compile(r"pickle\.loads?\s*\(|yaml\.load\s*\((?![^)]*SafeLoader)"),
     "Use json or yaml.safe_load for untrusted data."),
    ("medium", "SQL built with string formatting", re.compile(r"""execute\s*\(\s*f["']|execute\s*\([^)]*%\s*\(|execute\s*\([^)]*\+"""),
     "Use parameterized queries."),
    ("medium", "TLS verification disabled", re.compile(r"verify\s*=\s*False"), "Keep certificate verification enabled."),
    ("low", "Weak hash algorithm", re.compile(r"(?i)\b(md5|sha1)\s*\("), "Use SHA-256+ (or bcrypt/argon2 for passwords)."),
    ("low", "Debug mode enabled", re.compile(r"(?i)debug\s*=\s*True"), "Disable debug mode in production."),
    ("medium", "Wildcard CORS", re.compile(r"""allow_origins\s*=\s*\[\s*["']\*["']"""), "Restrict CORS to trusted origins."),
]


@register("security_scan", "Defensive static analysis of workspace files for leaked secrets and insecure code patterns.",
          schema({"path": {"type": "string", "description": "File or folder in the workspace, default '.'"}}),
          category="security")
def security_scan(ctx, path: str = ".") -> str:
    target = safe_path(path, ctx, must_exist=True)
    files = [target] if target.is_file() else [p for p in target.rglob("*") if p.is_file()
                                                 and (p.suffix.lower() in TEXT_SUFFIXES or p.name.startswith(".env"))
                                                 and ".runs" not in p.parts]
    if len(files) > 2000:
        raise ToolError("Too many files; scan a sub-folder.")
    findings = []
    for f in files:
        try:
            lines = f.read_text(encoding="utf-8", errors="ignore").splitlines()
        except OSError:
            continue
        for n, line in enumerate(lines, 1):
            for severity, title, pattern, fix in RULES:
                if pattern.search(line):
                    findings.append((severity, f"{rel(f, ctx)}:{n}", title, line.strip()[:120], fix))
    if not findings:
        return f"Scanned {len(files)} file(s): no findings."
    order = {"high": 0, "medium": 1, "low": 2}
    findings.sort(key=lambda x: order[x[0]])
    summary = {s: sum(1 for f in findings if f[0] == s) for s in order}
    body = "\n".join(f"[{s.upper()}] {loc} — {t}\n    {code}\n    fix: {fix}" for s, loc, t, code, fix in findings[:60])
    return f"Scanned {len(files)} file(s): {summary['high']} high, {summary['medium']} medium, {summary['low']} low.\n\n{body}"
