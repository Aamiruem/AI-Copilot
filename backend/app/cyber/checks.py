"""Network and web security checks. Every function receives a `ctx` (see runner.Context) and only ever talks to the
address it is given; the runner has already proven that address is inside the approved scope.

Each check returns findings as dicts: title, severity, confidence, category, description, evidence, impact,
remediation, reproduce, attack (MITRE ATT&CK ids). Nothing is invented: evidence is the raw observation.
"""

import re
import socket
import ssl
import subprocess
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from urllib.parse import parse_qsl, urlencode, urljoin, urlparse, urlunparse

import httpx

USER_AGENT = "AAMIR-AI-CyberCommand/1.0 (authorized security assessment)"

# port -> (service, severity when exposed on a public address, severity on a private network, why it matters)
RISKY_PORTS: dict[int, tuple[str, str, str, str]] = {
    21: ("FTP", "medium", "low", "FTP sends credentials and data in clear text."),
    23: ("Telnet", "high", "medium", "Telnet sends credentials in clear text and is a common brute-force target."),
    25: ("SMTP", "low", "info", "Open mail relays are abused for spam; confirm relaying is restricted."),
    135: ("MS-RPC", "high", "low", "RPC endpoint mapper exposure enables enumeration and lateral movement."),
    139: ("NetBIOS", "high", "low", "NetBIOS/SMB exposure leaks host information and file shares."),
    445: ("SMB", "high", "low", "SMB on the internet is a leading ransomware entry point (e.g. EternalBlue)."),
    1433: ("MS SQL", "high", "medium", "Database ports should never be reachable from untrusted networks."),
    2375: ("Docker API (no TLS)", "critical", "critical", "An unauthenticated Docker API gives full control of the host."),
    3306: ("MySQL", "high", "medium", "Database ports should never be reachable from untrusted networks."),
    3389: ("RDP", "high", "medium", "Internet-facing RDP is heavily brute-forced; put it behind a VPN with MFA."),
    5432: ("PostgreSQL", "high", "medium", "Database ports should never be reachable from untrusted networks."),
    5900: ("VNC", "high", "medium", "VNC often has weak or no authentication."),
    6379: ("Redis", "high", "medium", "Redis has no authentication by default and can be abused to write files."),
    9200: ("Elasticsearch", "high", "medium", "Elasticsearch without auth exposes all indexed data."),
    11211: ("Memcached", "high", "medium", "Memcached exposure leaks cached data and enables UDP amplification."),
    27017: ("MongoDB", "high", "medium", "MongoDB without auth exposes all databases."),
}
COMMON_PORTS = {
    "light": [22, 80, 443, 3389, 8080],
    "normal": [
        21,
        22,
        23,
        25,
        53,
        80,
        110,
        135,
        139,
        143,
        443,
        445,
        993,
        995,
        1433,
        2375,
        3000,
        3306,
        3389,
        5000,
        5432,
        5900,
        6379,
        8000,
        8080,
        8443,
        9200,
        11211,
        27017,
    ],
}
COMMON_PORTS["deep"] = sorted(
    set(COMMON_PORTS["normal"])
    | {
        111,
        389,
        465,
        587,
        631,
        636,
        873,
        1521,
        2049,
        2376,
        4369,
        5001,
        5601,
        5672,
        5984,
        6443,
        7001,
        8081,
        8888,
        9000,
        9090,
        9300,
        10250,
        15672,
        50000,
    }
)
WEB_PORTS = {80, 443, 3000, 5000, 8000, 8080, 8081, 8443, 8888, 9000, 9090}


def finding(
    title: str,
    severity: str,
    *,
    confidence: str = "high",
    category: str = "",
    description: str = "",
    evidence: str = "",
    impact: str = "",
    remediation: str = "",
    reproduce: str = "",
    attack: str = "",
    check: str = "",
    host: str = "",
) -> dict:
    return {
        "title": title,
        "severity": severity,
        "confidence": confidence,
        "category": category,
        "description": description,
        "evidence": evidence[:4000],
        "impact": impact,
        "remediation": remediation,
        "reproduce": reproduce,
        "attack": attack,
        "check": check,
        "host": host,
    }


# ------------------------------------------------------------------ DNS
def dns_info(ctx, host: str, ips: list[str]) -> list[dict]:
    rdns = []
    for ip in ips:
        ctx.check()
        try:
            rdns.append(f"{ip} -> {socket.gethostbyaddr(ip)[0]}")
        except OSError:
            rdns.append(f"{ip} -> (no PTR record)")
    ctx.log(f"{host} resolves to {', '.join(ips)}")
    return [
        finding(
            f"DNS resolution for {host}",
            "info",
            category="Recon",
            check="dns",
            host=host,
            description="Addresses the host name resolved to at scan time, with reverse DNS.",
            evidence="\n".join([f"A/AAAA: {', '.join(ips)}", *rdns]),
            attack="T1590.002",
        )
    ]


# ------------------------------------------------------------------ ports
def _probe(ip: str, port: int, timeout: float) -> tuple[int, bool, str]:
    family = socket.AF_INET6 if ":" in ip else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as s:
        s.settimeout(timeout)
        if s.connect_ex((ip, port)) != 0:
            return port, False, ""
        banner = b""
        try:
            s.settimeout(min(timeout, 1.5))
            if port in WEB_PORTS:
                s.sendall(b"HEAD / HTTP/1.0\r\nHost: " + ip.encode() + b"\r\nUser-Agent: " + USER_AGENT.encode() + b"\r\n\r\n")
            banner = s.recv(256)
        except OSError:
            pass
        return port, True, banner.decode("latin-1", "replace").strip()


def port_scan(ctx, ip: str, ports: list[int], timeout: float = 1.0) -> list[tuple[int, str]]:
    """TCP connect scan of `ports` on one in-scope address. Returns [(port, banner)] for open ports."""
    open_ports: list[tuple[int, str]] = []
    done = 0
    with ThreadPoolExecutor(max_workers=32) as pool:
        futures = [pool.submit(_probe, ip, p, timeout) for p in ports]
        for fut in as_completed(futures):
            ctx.check()
            port, is_open, banner = fut.result()
            done += 1
            if is_open:
                open_ports.append((port, banner))
                ctx.log(f"{ip}:{port} open{(' — ' + banner.splitlines()[0][:80]) if banner else ''}")
            ctx.sub_progress(done / max(1, len(ports)))
    return sorted(open_ports)


def port_findings(host: str, ip: str, kind: str, open_ports: list[tuple[int, str]]) -> list[dict]:
    out = []
    if open_ports:
        out.append(
            finding(
                f"{len(open_ports)} open TCP port(s) on {host}",
                "info",
                category="Attack surface",
                check="ports",
                host=host,
                attack="T1046",
                description="Ports that accepted a TCP connection during the audit.",
                evidence="\n".join(f"{ip}:{p}/tcp open  {b.splitlines()[0][:100] if b else ''}" for p, b in open_ports),
                remediation="Close every port that does not need to be reachable from this network.",
            )
        )
    for port, banner in open_ports:
        if port not in RISKY_PORTS:
            continue
        service, sev_public, sev_private, why = RISKY_PORTS[port]
        sev = sev_public if kind == "public" else sev_private
        out.append(
            finding(
                f"{service} exposed on {host}:{port}",
                sev,
                category="Exposed service",
                check="ports",
                host=host,
                confidence="high" if banner else "medium",
                attack="T1133,T1046",
                description=f"Port {port} ({service}) accepted a connection. {why}",
                evidence=f"TCP connect to {ip}:{port} succeeded."
                + (f"\nBanner: {banner[:300]}" if banner else "\n(no banner: service inferred from the port number)"),
                impact=why,
                remediation=f"Restrict {service} with a firewall to trusted addresses, or disable it. Use a VPN for remote administration.",
                reproduce=f"nc -vz {ip} {port}",
            )
        )
    for port, banner in open_ports:  # version disclosure in banners
        m = re.search(
            r"(OpenSSH[_-][\d.p]+|Apache/[\d.]+|nginx/[\d.]+|Microsoft-IIS/[\d.]+|vsFTPd [\d.]+|"
            r"ProFTPD [\d.]+|Exim [\d.]+|Postfix)",
            banner,
        )
        if m:
            out.append(
                finding(
                    f"Service version disclosed on {host}:{port}",
                    "low",
                    category="Information disclosure",
                    check="ports",
                    host=host,
                    attack="T1592.002",
                    description="The service banner reveals the software name and version, which helps attackers pick matching exploits.",
                    evidence=f"Banner on {ip}:{port}: {banner.splitlines()[0][:200]}",
                    remediation="Hide version strings in the service configuration and keep the software "
                    "patched (compare the version with the vendor's security advisories).",
                )
            )
    return out


# ------------------------------------------------------------------ TLS
def tls_check(ctx, host: str, ip: str, port: int = 443, timeout: float = 6.0) -> list[dict]:
    out: list[dict] = []
    sni = host if not re.match(r"^[\d.:]+$", host) else None
    raw_ctx = ssl.create_default_context()
    raw_ctx.check_hostname = False
    raw_ctx.verify_mode = ssl.CERT_NONE
    try:
        with socket.create_connection((ip, port), timeout=timeout) as sock, raw_ctx.wrap_socket(sock, server_hostname=sni) as tls:
            proto, cipher = tls.version(), tls.cipher()
            der = tls.getpeercert(binary_form=True)
    except (OSError, ssl.SSLError) as exc:
        ctx.log(f"TLS handshake with {host}:{port} failed: {exc}", "warn")
        return [
            finding(
                f"No TLS service on {host}:{port}",
                "info",
                category="TLS",
                check="tls",
                host=host,
                confidence="medium",
                evidence=f"Handshake error: {exc}",
                description="The port did not complete a TLS handshake.",
            )
        ]
    ctx.log(f"{host}:{port} negotiated {proto} with {cipher[0]}")
    info = [f"Negotiated: {proto}, cipher {cipher[0]} ({cipher[2]} bits)"]

    # validation with the system trust store
    verify_error = ""
    try:
        vctx = ssl.create_default_context()
        with socket.create_connection((ip, port), timeout=timeout) as sock, vctx.wrap_socket(sock, server_hostname=sni or host) as tls:
            cert = tls.getpeercert()
    except ssl.SSLCertVerificationError as exc:
        verify_error, cert = exc.verify_message or str(exc), _decode_der(der)
    except (OSError, ssl.SSLError) as exc:
        verify_error, cert = str(exc), _decode_der(der)
    ctx.check()

    not_after = cert.get("notAfter") if cert else None
    subject = dict(x[0] for x in cert.get("subject", ())) if cert else {}
    issuer = dict(x[0] for x in cert.get("issuer", ())) if cert else {}
    sans = [v for k, v in cert.get("subjectAltName", ())] if cert else []
    info += [
        f"Subject CN: {subject.get('commonName', '?')}",
        f"Issuer: {issuer.get('organizationName') or issuer.get('commonName', '?')}",
        f"SANs: {', '.join(sans[:20]) or '—'}",
        f"Valid until: {not_after or '?'}",
    ]
    if verify_error:
        info.append(f"Validation: FAILED — {verify_error}")
        expired = "expired" in verify_error.lower()
        mismatch = "hostname" in verify_error.lower() or "match" in verify_error.lower()
        out.append(
            finding(
                "TLS certificate has expired"
                if expired
                else "TLS certificate hostname mismatch"
                if mismatch
                else "TLS certificate is not trusted",
                "critical" if expired else "high" if mismatch else "medium",
                category="TLS",
                check="tls",
                host=host,
                attack="T1557",
                description="Browsers and API clients will reject or warn about this certificate; users trained to click "
                "through warnings are exposed to interception.",
                evidence=f"Verification against the system trust store: {verify_error}",
                remediation="Install a valid certificate from a trusted CA covering this host name (e.g. Let's Encrypt) "
                "and automate renewal.",
                reproduce=f"openssl s_client -connect {host}:{port} -servername {host}",
            )
        )
    else:
        info.append("Validation: OK (trusted chain, hostname matches)")
    if not_after:
        try:
            exp = datetime.strptime(not_after, "%b %d %H:%M:%S %Y %Z").replace(tzinfo=UTC)
            days = (exp - datetime.now(UTC)).days
            info.append(f"Days until expiry: {days}")
            if 0 <= days < 30:
                out.append(
                    finding(
                        f"TLS certificate expires in {days} days",
                        "high" if days < 14 else "medium",
                        category="TLS",
                        check="tls",
                        host=host,
                        evidence=f"notAfter = {not_after}",
                        description="An expired certificate breaks every client connection.",
                        remediation="Renew the certificate now and automate renewal.",
                    )
                )
        except ValueError:
            pass

    # legacy protocol support
    for name, version in (("TLS 1.0", ssl.TLSVersion.TLSv1), ("TLS 1.1", ssl.TLSVersion.TLSv1_1)):
        ctx.check()
        accepted = _accepts(ip, port, sni, version, timeout)
        if accepted is None:
            info.append(f"{name}: could not be tested (this server's OpenSSL refuses to offer it)")
        elif accepted:
            info.append(f"{name}: ACCEPTED")
            out.append(
                finding(
                    f"Deprecated protocol {name} accepted by {host}:{port}",
                    "medium",
                    category="TLS",
                    check="tls",
                    host=host,
                    attack="T1557",
                    description=f"{name} is deprecated (RFC 8996) and has known weaknesses.",
                    evidence=f"A handshake limited to {name} succeeded.",
                    remediation="Allow only TLS 1.2 and TLS 1.3 in the server configuration.",
                    reproduce=f"openssl s_client -connect {host}:{port} -{name.replace(' ', '').replace('.', '_').lower()}",
                )
            )
        else:
            info.append(f"{name}: refused")
    if proto in ("TLSv1", "TLSv1.1", "SSLv3"):
        out.append(
            finding(
                f"Weak protocol negotiated ({proto})",
                "high",
                category="TLS",
                check="tls",
                host=host,
                evidence=info[0],
                remediation="Enable TLS 1.2/1.3 and disable older protocols.",
            )
        )
    if cipher[2] and cipher[2] < 128:
        out.append(
            finding(
                "Weak cipher negotiated",
                "high",
                category="TLS",
                check="tls",
                host=host,
                evidence=info[0],
                remediation="Disable ciphers below 128-bit strength.",
            )
        )
    out.insert(
        0,
        finding(
            f"TLS configuration of {host}:{port}",
            "info",
            category="TLS",
            check="tls",
            host=host,
            description="Observed TLS parameters and certificate.",
            evidence="\n".join(info),
        ),
    )
    return out


def _decode_der(der: bytes | None) -> dict:
    if not der:
        return {}
    try:
        from cryptography import x509

        c = x509.load_der_x509_certificate(der)
        sans = []
        try:
            ext = c.extensions.get_extension_for_class(x509.SubjectAlternativeName)
            sans = [("DNS", n) for n in ext.value.get_values_for_type(x509.DNSName)]
        except x509.ExtensionNotFound:
            pass
        cn = lambda name: [((a.oid._name, a.value),) for a in name]  # noqa: E731
        return {
            "notAfter": c.not_valid_after_utc.strftime("%b %d %H:%M:%S %Y GMT"),
            "subject": cn(c.subject),
            "issuer": cn(c.issuer),
            "subjectAltName": sans,
        }
    except Exception:  # noqa: BLE001 - malformed certificate: report what we can
        return {}


def _accepts(ip: str, port: int, sni: str | None, version, timeout: float) -> bool | None:
    try:
        c = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        c.check_hostname = False
        c.verify_mode = ssl.CERT_NONE
        c.minimum_version = version
        c.maximum_version = version
        try:
            c.set_ciphers("ALL:@SECLEVEL=0")
        except ssl.SSLError:
            pass
    except (ValueError, ssl.SSLError):
        return None
    try:
        with socket.create_connection((ip, port), timeout=timeout) as sock, c.wrap_socket(sock, server_hostname=sni):
            return True
    except ssl.SSLError as exc:
        if "no protocols available" in str(exc).lower() or "unsupported protocol" in str(exc).lower() and "alert" not in str(exc).lower():
            return None
        return False
    except OSError:
        return False


# ------------------------------------------------------------------ HTTP
def http_client() -> httpx.Client:
    # certificate problems are reported by the TLS check; here we still want to read the headers
    return httpx.Client(
        timeout=10.0,
        verify=False,
        follow_redirects=False,  # noqa: S501
        headers={"User-Agent": USER_AGENT},
    )


def fetch(ctx, client: httpx.Client, url: str, in_scope, **kw) -> httpx.Response:
    """GET following at most 5 redirects, refusing any hop that leaves the approved scope."""
    for _ in range(6):
        ctx.check()
        host = urlparse(url).hostname or ""
        if not in_scope(host):
            raise ctx.scope_error(f"Redirect to {host} is outside the approved scope; not followed.")
        resp = client.request(kw.pop("method", "GET"), url, **kw)
        ctx.count_request()
        if resp.is_redirect and resp.headers.get("location"):
            url = urljoin(url, resp.headers["location"])
            continue
        return resp
    raise ctx.scope_error("Too many redirects.")


SEC_HEADERS = [
    (
        "strict-transport-security",
        "Missing HTTP Strict-Transport-Security (HSTS)",
        "medium",
        "https",
        "Without HSTS a network attacker can downgrade the first visit to HTTP (SSL stripping).",
        "Add: Strict-Transport-Security: max-age=31536000; includeSubDomains",
        "T1557",
    ),
    (
        "content-security-policy",
        "Missing Content-Security-Policy",
        "medium",
        "any",
        "No CSP means any injected script runs with full page privileges (XSS impact is maximal).",
        "Define a Content-Security-Policy, starting with default-src 'self' and tightening from there.",
        "T1059.007",
    ),
    (
        "x-content-type-options",
        "Missing X-Content-Type-Options",
        "low",
        "any",
        "Browsers may MIME-sniff responses into executable content.",
        "Add: X-Content-Type-Options: nosniff",
        "",
    ),
    (
        "referrer-policy",
        "Missing Referrer-Policy",
        "low",
        "any",
        "Full URLs (which can carry tokens) leak to third-party sites in the Referer header.",
        "Add: Referrer-Policy: strict-origin-when-cross-origin",
        "",
    ),
    (
        "permissions-policy",
        "Missing Permissions-Policy",
        "info",
        "any",
        "Powerful browser features (camera, geolocation…) are not explicitly restricted.",
        "Add a Permissions-Policy that disables features the site does not use.",
        "",
    ),
]


def http_check(ctx, url: str, in_scope) -> list[dict]:
    out: list[dict] = []
    host = urlparse(url).hostname or ""
    with http_client() as client:
        try:
            resp = fetch(ctx, client, url, in_scope)
        except httpx.HTTPError as exc:
            ctx.log(f"HTTP request to {url} failed: {exc}", "warn")
            return [
                finding(
                    f"Web service at {url} not reachable",
                    "info",
                    confidence="medium",
                    category="Web",
                    check="http",
                    host=host,
                    evidence=str(exc),
                )
            ]
        h = resp.headers
        final = str(resp.url)
        ctx.log(f"GET {final} -> {resp.status_code} ({len(resp.content)} bytes)")
        head_dump = f"GET {final}\nHTTP {resp.status_code}\n" + "\n".join(
            f"{k}: {_mask_cookie(v) if k.lower() == 'set-cookie' else v}" for k, v in h.multi_items()
        )
        out.append(
            finding(
                f"HTTP response of {final}",
                "info",
                category="Web",
                check="http",
                host=host,
                description="Raw response headers used as evidence for the header checks.",
                evidence=head_dump,
            )
        )
        https = final.startswith("https://")
        for name, title, sev, scheme, why, fix, attack in SEC_HEADERS:
            if scheme == "https" and not https:
                continue
            if name not in h and not (name == "content-security-policy" and "content-security-policy-report-only" in h):
                out.append(
                    finding(
                        title,
                        sev,
                        category="Security headers",
                        check="headers",
                        host=host,
                        attack=attack,
                        description=why,
                        evidence=f"Header '{name}' absent from response of {final}",
                        remediation=fix,
                        reproduce=f"curl -sI {final}",
                    )
                )
        if "x-frame-options" not in h and "frame-ancestors" not in h.get("content-security-policy", ""):
            out.append(
                finding(
                    "Clickjacking protection missing",
                    "medium",
                    category="Security headers",
                    check="headers",
                    host=host,
                    description="The page can be framed by any site, enabling clickjacking.",
                    evidence="Neither X-Frame-Options nor CSP frame-ancestors is set.",
                    remediation="Add CSP frame-ancestors 'self' (or X-Frame-Options: DENY).",
                    reproduce=f"curl -sI {final}",
                )
            )
        hsts = h.get("strict-transport-security", "")
        m = re.search(r"max-age=(\d+)", hsts)
        if https and m and int(m.group(1)) < 15552000:
            out.append(
                finding(
                    "HSTS max-age is short",
                    "low",
                    category="Security headers",
                    check="headers",
                    host=host,
                    evidence=f"Strict-Transport-Security: {hsts}",
                    remediation="Use max-age of at least 15552000 (180 days), ideally 31536000.",
                )
            )
        csp = h.get("content-security-policy", "")
        if csp and ("'unsafe-inline'" in csp or "'unsafe-eval'" in csp) and "script-src" in csp:
            out.append(
                finding(
                    "CSP allows unsafe-inline / unsafe-eval scripts",
                    "low",
                    category="Security headers",
                    check="headers",
                    host=host,
                    confidence="medium",
                    evidence=f"Content-Security-Policy: {csp[:500]}",
                    remediation="Replace inline scripts with nonces or hashes and remove unsafe-eval.",
                )
            )
        for hdr in ("server", "x-powered-by", "x-aspnet-version", "x-aspnetmvc-version"):
            if hdr in h and re.search(r"\d", h[hdr]):
                out.append(
                    finding(
                        f"Technology version disclosed in {hdr} header",
                        "low",
                        category="Information disclosure",
                        check="headers",
                        host=host,
                        attack="T1592.002",
                        evidence=f"{hdr}: {h[hdr]}",
                        description="Version numbers let attackers match known vulnerabilities quickly.",
                        remediation=f"Remove or genericise the {hdr} header in the server configuration.",
                    )
                )
        out += cookie_findings(host, resp)
        out += cors_check(ctx, client, final, host, in_scope)
        if not https and url.startswith("http://"):
            out += _https_redirect(host, resp)
        out += tech_fingerprint(host, resp)
    return out


def _https_redirect(host: str, resp: httpx.Response) -> list[dict]:
    if str(resp.url).startswith("http://"):
        return [
            finding(
                "Site served over plain HTTP without redirect to HTTPS",
                "medium",
                category="Transport",
                check="http",
                host=host,
                attack="T1557",
                evidence=f"Final URL {resp.url} returned {resp.status_code} over HTTP.",
                description="Credentials and session cookies travel unencrypted.",
                remediation="Redirect all HTTP requests to HTTPS (301) and enable HSTS.",
            )
        ]
    return []


def cookie_findings(host: str, resp: httpx.Response) -> list[dict]:
    out = []
    https = str(resp.url).startswith("https://")
    for raw in resp.headers.get_list("set-cookie"):
        name = raw.split("=", 1)[0].strip()
        low = raw.lower()
        problems = []
        if https and "secure" not in low:
            problems.append("Secure flag missing (cookie can be sent over HTTP)")
        if "httponly" not in low:
            problems.append("HttpOnly flag missing (readable by JavaScript / XSS)")
        if "samesite" not in low:
            problems.append("SameSite attribute missing (CSRF exposure)")
        elif "samesite=none" in low and "secure" not in low:
            problems.append("SameSite=None without Secure (rejected by modern browsers)")
        if problems:
            sensitive = re.search(r"sess|auth|token|jwt|sid|login", name, re.I)
            out.append(
                finding(
                    f"Cookie '{name}' lacks security attributes",
                    "medium" if sensitive else "low",
                    category="Cookies",
                    check="cookies",
                    host=host,
                    confidence="high" if sensitive else "medium",
                    description="; ".join(problems),
                    evidence=f"Set-Cookie: {_mask_cookie(raw)}",
                    remediation="Set Secure; HttpOnly; SameSite=Lax (or Strict) on session cookies.",
                )
            )
    return out


def _mask_cookie(raw: str) -> str:
    """Keep the cookie name and attributes as evidence, never the session value itself."""
    name, _, rest = raw.partition("=")
    value, sep, attrs = rest.partition(";")
    return f"{name}={value[:4]}…{sep}{attrs}"[:300]


def cors_check(ctx, client: httpx.Client, url: str, host: str, in_scope) -> list[dict]:
    probe_origin = "https://cors-probe.aamir-ai.invalid"
    try:
        resp = fetch(ctx, client, url, in_scope, headers={"Origin": probe_origin})
    except httpx.HTTPError:
        return []
    acao = resp.headers.get("access-control-allow-origin", "")
    creds = resp.headers.get("access-control-allow-credentials", "").lower() == "true"
    if acao == probe_origin:
        return [
            finding(
                "CORS reflects arbitrary origins" + (" with credentials" if creds else ""),
                "high" if creds else "medium",
                category="CORS",
                check="cors",
                host=host,
                description="Any website can read this endpoint's responses" + (" using the victim's cookies." if creds else "."),
                evidence=f"Request Origin: {probe_origin}\nAccess-Control-Allow-Origin: {acao}\n"
                f"Access-Control-Allow-Credentials: {resp.headers.get('access-control-allow-credentials', '—')}",
                remediation="Allow only an explicit list of trusted origins; never reflect the Origin header.",
                reproduce=f"curl -sI -H 'Origin: {probe_origin}' {url}",
                attack="T1539",
            )
        ]
    if acao == "*" and creds:
        return [
            finding(
                "CORS wildcard with credentials",
                "medium",
                category="CORS",
                check="cors",
                host=host,
                evidence="Access-Control-Allow-Origin: *; Allow-Credentials: true",
                remediation="Use an explicit origin allowlist.",
            )
        ]
    return []


def tech_fingerprint(host: str, resp: httpx.Response) -> list[dict]:
    seen = []
    h = resp.headers
    for hdr in ("server", "x-powered-by", "x-generator", "via"):
        if hdr in h:
            seen.append(f"{hdr}: {h[hdr]}")
    body = resp.text[:200000] if "text/html" in h.get("content-type", "") else ""
    m = re.search(r'<meta[^>]+name=["\']generator["\'][^>]+content=["\']([^"\']+)', body, re.I)
    if m:
        seen.append(f"meta generator: {m.group(1)}")
    for sig, name in (
        ("wp-content/", "WordPress"),
        ("/_next/", "Next.js"),
        ("ng-version", "Angular"),
        ("data-reactroot", "React"),
        ("__NUXT__", "Nuxt"),
        ("Drupal.settings", "Drupal"),
        ("csrfmiddlewaretoken", "Django"),
        ("laravel_session", "Laravel"),
    ):
        if sig in body or sig in h.get("set-cookie", ""):
            seen.append(f"signature: {name} ({sig})")
    if not seen:
        return []
    return [
        finding(
            f"Technology fingerprint of {host}",
            "info",
            category="Recon",
            check="tech",
            host=host,
            confidence="medium",
            attack="T1592.002",
            evidence="\n".join(seen),
            description="Technologies identified from response headers and page markup (WhatWeb-style).",
        )
    ]


# ------------------------------------------------------------------ exposure (sensitive files)
EXPOSURE = [
    (
        "/.git/HEAD",
        lambda r: r.text.startswith("ref: refs/"),
        "Git repository exposed",
        "critical",
        "The .git directory lets anyone download the full source code and history (often with secrets).",
    ),
    (
        "/.env",
        lambda r: bool(re.search(r"^[A-Z_][A-Z0-9_]{2,}=", r.text, re.M)) and "<html" not in r.text[:500].lower(),
        "Environment file (.env) exposed",
        "critical",
        "Environment files usually contain database passwords and API keys.",
    ),
    (
        "/.svn/entries",
        lambda r: r.text[:20].strip().isdigit() or "svn" in r.text[:200],
        "Subversion metadata exposed",
        "high",
        "SVN metadata allows source code download.",
    ),
    (
        "/.DS_Store",
        lambda r: r.content[:8] == b"\x00\x00\x00\x01Bud1",
        ".DS_Store file exposed",
        "low",
        "Leaks the names of files and folders in the web root.",
    ),
    (
        "/server-status",
        lambda r: "Apache Server Status" in r.text,
        "Apache server-status exposed",
        "medium",
        "Shows live requests, client IPs and internal URLs.",
    ),
    (
        "/phpinfo.php",
        lambda r: "phpinfo()" in r.text or "PHP Version" in r.text and "<table" in r.text,
        "phpinfo() page exposed",
        "medium",
        "Reveals PHP configuration, paths and environment variables.",
    ),
    (
        "/actuator/env",
        lambda r: "propertySources" in r.text,
        "Spring Boot actuator /env exposed",
        "high",
        "Exposes configuration properties, sometimes including credentials.",
    ),
    (
        "/backup.zip",
        lambda r: r.content[:2] == b"PK",
        "Backup archive downloadable",
        "high",
        "Backup archives often contain source code and database dumps.",
    ),
    (
        "/web.config",
        lambda r: "<configuration" in r.text,
        "web.config readable",
        "high",
        "IIS configuration can contain connection strings.",
    ),
    (
        "/.htpasswd",
        lambda r: bool(re.search(r"^[^:\s]+:(\$apr1\$|\$2[aby]\$|\{SHA\})", r.text, re.M)),
        ".htpasswd exposed",
        "high",
        "Password hashes can be cracked offline.",
    ),
    (
        "/crossdomain.xml",
        lambda r: 'domain="*"' in r.text,
        "Permissive crossdomain.xml",
        "low",
        "Allows any Flash/Silverlight origin to read responses.",
    ),
]
INFO_FILES = [("/robots.txt", "robots.txt"), ("/.well-known/security.txt", "security.txt")]


def exposure_check(ctx, base: str, in_scope) -> list[dict]:
    out = []
    host = urlparse(base).hostname or ""
    with http_client() as client:
        try:  # soft-404 baseline: a random path that must not exist
            baseline = fetch(ctx, client, urljoin(base, "/aamir-ai-404-probe-7f3c.txt"), in_scope)
            soft404 = baseline.status_code == 200
        except httpx.HTTPError:
            return out
        for i, (path, matcher, title, sev, why) in enumerate(EXPOSURE):
            ctx.sub_progress(i / len(EXPOSURE))
            url = urljoin(base, path)
            try:
                r = fetch(ctx, client, url, in_scope)
            except httpx.HTTPError:
                continue
            if r.status_code == 200 and matcher(r):
                sample = r.text[:160]
                if path == "/.env":  # never store the secrets themselves
                    sample = re.sub(r"=(.{0,2}).*", r"=\1•••", sample)
                ctx.log(f"EXPOSED: {url}", "warn")
                out.append(
                    finding(
                        title,
                        sev,
                        category="Sensitive exposure",
                        check="exposure",
                        host=host,
                        confidence="medium" if soft404 else "high",
                        attack="T1213,T1552.001",
                        description=why,
                        evidence=f"GET {url} -> 200 ({len(r.content)} bytes)\n{sample}",
                        remediation=f"Block access to {path} in the web server and remove it from the web root. "
                        "Rotate any credential it contained.",
                        reproduce=f"curl -s {url} | head",
                    )
                )
        missing = []
        for path, label in INFO_FILES:
            try:
                r = fetch(ctx, client, urljoin(base, path), in_scope)
                if r.status_code != 200 or (soft404 and len(r.content) == len(baseline.content)):
                    missing.append(label)
            except httpx.HTTPError:
                missing.append(label)
        if "security.txt" in missing:
            out.append(
                finding(
                    "No security.txt contact file",
                    "info",
                    category="Policy",
                    check="exposure",
                    host=host,
                    evidence=f"GET {urljoin(base, '/.well-known/security.txt')} did not return a file.",
                    remediation="Publish /.well-known/security.txt (RFC 9116) so researchers can report issues.",
                )
            )
    return out


# ------------------------------------------------------------------ injection detection (authorized targets only)
SQL_ERRORS = re.compile(
    r"(SQL syntax.*MySQL|Warning.*mysqli?_|PG::SyntaxError|PostgreSQL.*ERROR|unterminated quoted "
    r"string|ORA-\d{5}|Microsoft OLE DB Provider for SQL Server|Unclosed quotation mark|"
    r"SQLite3::|sqlite3\.OperationalError|SQLSTATE\[)",
    re.I,
)


def injection_probe(ctx, url: str, in_scope) -> list[dict]:
    """Detection-only probes: a unique marker for reflected XSS and a lone quote for SQL errors. Nothing is
    exploited, no data is extracted, only GET parameters already present in the URL are touched."""
    out = []
    host = urlparse(url).hostname or ""
    parts = urlparse(url)
    params = parse_qsl(parts.query, keep_blank_values=True)
    if not params:
        params = [("q", "test"), ("id", "1"), ("search", "test")]
        ctx.log("No query parameters in the URL; probing common names q, id, search.")
    marker = "aamirx7\"'<b>"
    with http_client() as client:
        for i, (name, value) in enumerate(params[:10]):
            ctx.sub_progress(i / max(1, len(params[:10])))
            for kind, payload in (("xss", marker), ("sqli", value + "'")):
                q = [(k, payload if k == name else v) for k, v in params]
                test = urlunparse(parts._replace(query=urlencode(q)))
                try:
                    r = fetch(ctx, client, test, in_scope)
                except httpx.HTTPError:
                    continue
                body = r.text[:300000]
                if kind == "xss" and marker in body:
                    idx = body.index(marker)
                    out.append(
                        finding(
                            f"Reflected input without encoding in parameter '{name}'",
                            "medium",
                            category="OWASP A03: Injection (XSS)",
                            check="xss",
                            host=host,
                            confidence="medium",
                            attack="T1059.007",
                            description="Characters < > \" ' are reflected unencoded; this is the precondition "
                            "for reflected cross-site scripting. Confirm manually in the lab.",
                            evidence=f"GET {test}\n…{body[max(0, idx - 60) : idx + 80]}…",
                            remediation="HTML-encode output by context and add a strict Content-Security-Policy.",
                            reproduce=f"Request {test} and look for the raw marker in the response.",
                        )
                    )
                if kind == "sqli":
                    m = SQL_ERRORS.search(body)
                    if m:
                        out.append(
                            finding(
                                f"Database error triggered by parameter '{name}'",
                                "high",
                                category="OWASP A03: Injection (SQL)",
                                check="sqli",
                                host=host,
                                confidence="medium",
                                attack="T1190",
                                description="A single quote produced a database error, which strongly suggests "
                                "the parameter is concatenated into a SQL query.",
                                evidence=f"GET {test} -> {r.status_code}\nError text: {m.group(0)}",
                                remediation="Use parameterised queries / prepared statements everywhere and "
                                "suppress detailed errors in production.",
                                reproduce=f"Request {test} and compare with the original response.",
                            )
                        )
    if not out:
        ctx.log("No reflection or SQL error signatures observed.")
    return out


# ------------------------------------------------------------------ API
SPEC_PATHS = ["/openapi.json", "/swagger.json", "/v3/api-docs", "/v2/api-docs", "/api/openapi.json", "/swagger/v1/swagger.json"]


def api_check(ctx, base: str, in_scope, token: str = "") -> list[dict]:
    out: list[dict] = []
    host = urlparse(base).hostname or ""
    with http_client() as client:
        spec, spec_url = None, ""
        for path in SPEC_PATHS:
            try:
                r = fetch(ctx, client, urljoin(base, path), in_scope)
                if r.status_code == 200 and r.headers.get("content-type", "").startswith("application/json"):
                    data = r.json()
                    if "paths" in data:
                        spec, spec_url = data, str(r.url)
                        break
            except (httpx.HTTPError, ValueError):
                continue
        if spec:
            ctx.log(f"API specification found at {spec_url} ({len(spec['paths'])} paths)")
            out.append(
                finding(
                    "API specification publicly readable",
                    "low",
                    category="API",
                    check="api",
                    host=host,
                    confidence="high",
                    evidence=f"GET {spec_url} -> 200, {len(spec['paths'])} paths",
                    description="A public OpenAPI document maps every endpoint for an attacker. Fine for public "
                    "APIs; restrict it for internal ones.",
                    remediation="Serve the spec only to authenticated developers if the API is not public.",
                )
            )
            gets = [p for p, ops in spec["paths"].items() if "get" in ops and "{" not in p][:20]
            open_eps = []
            for i, p in enumerate(gets):
                ctx.sub_progress(i / max(1, len(gets)))
                try:
                    r = fetch(ctx, client, urljoin(base, p), in_scope)
                except httpx.HTTPError:
                    continue
                if r.status_code == 200 and "json" in r.headers.get("content-type", "") and len(r.content) > 2:
                    secured = bool(spec["paths"][p]["get"].get("security") or spec.get("security"))
                    open_eps.append(f"GET {p} -> 200 ({len(r.content)} bytes){'  [spec says auth required]' if secured else ''}")
                    if secured:
                        out.append(
                            finding(
                                f"Endpoint {p} answers without authentication",
                                "high",
                                category="OWASP API2: Broken Authentication",
                                check="api",
                                host=host,
                                confidence="high",
                                attack="T1190",
                                description="The specification declares this endpoint secured, but it returned "
                                "data to an unauthenticated request.",
                                evidence=f"GET {urljoin(base, p)} (no credentials) -> 200, {len(r.content)} bytes",
                                remediation="Enforce authentication middleware on every route declared secured.",
                                reproduce=f"curl -s {urljoin(base, p)}",
                            )
                        )
            if open_eps:
                out.append(
                    finding(
                        f"{len(open_eps)} GET endpoint(s) return data anonymously",
                        "info",
                        category="API",
                        check="api",
                        host=host,
                        confidence="medium",
                        evidence="\n".join(open_eps),
                        description="Review whether each of these is meant to be public.",
                    )
                )
        else:
            ctx.log("No OpenAPI/Swagger document at the common paths.")
        try:  # verbose errors
            r = fetch(ctx, client, urljoin(base, "/aamir-ai-probe/%ff%fe'"), in_scope)
            if re.search(
                r"Traceback \(most recent call last\)|at [\w.$]+\([\w]+\.java:\d+\)|Exception in thread|"
                r"System\.\w+Exception|Stack trace:|Whoops, looks like",
                r.text,
            ):
                out.append(
                    finding(
                        "Verbose error page leaks a stack trace",
                        "medium",
                        category="OWASP API8: Security Misconfiguration",
                        check="api",
                        host=host,
                        evidence=f"GET {r.url} -> {r.status_code}\n{r.text[:400]}",
                        remediation="Disable debug mode and return generic error messages in production.",
                    )
                )
        except httpx.HTTPError:
            pass
        rl_hits = 0
        for _ in range(15):  # light rate-limit observation
            try:
                r = fetch(ctx, client, base, in_scope)
                rl_hits += r.status_code == 429 or "x-ratelimit-limit" in r.headers or "ratelimit-limit" in r.headers
            except httpx.HTTPError:
                break
        if not rl_hits:
            out.append(
                finding(
                    "No rate limiting observed",
                    "low",
                    category="OWASP API4: Resource Consumption",
                    check="api",
                    host=host,
                    confidence="low",
                    evidence="15 sequential requests returned no 429 and no RateLimit headers.",
                    remediation="Apply per-client rate limits and return RateLimit headers.",
                )
            )
    return out


# ------------------------------------------------------------------ nmap (only if installed)
def nmap_scan(ctx, nmap_path: str, ip: str, intensity: str) -> tuple[list[dict], str]:
    top = {"light": "20", "normal": "100", "deep": "1000"}[intensity]
    cmd = [nmap_path, "-sT", "-sV", "--version-light", "-T3", "-Pn", "--top-ports", top, "-oX", "-", ip]
    ctx.log("$ " + " ".join(cmd[1:]))
    try:
        proc = ctx.run_process(cmd, timeout=ctx.remaining())
    except subprocess.TimeoutExpired:
        return [], "nmap timed out"
    if proc.returncode != 0:
        return [], proc.stderr[-500:]
    rows, out = [], []
    try:
        root = ET.fromstring(proc.stdout)
    except ET.ParseError as exc:
        return [], f"nmap XML parse error: {exc}"
    for port in root.iter("port"):
        state = port.find("state")
        if state is None or state.get("state") != "open":
            continue
        svc = port.find("service")
        desc = " ".join(
            filter(
                None,
                [
                    svc.get("name") if svc is not None else "",
                    svc.get("product", "") if svc is not None else "",
                    svc.get("version", "") if svc is not None else "",
                ],
            )
        )
        rows.append(f"{port.get('portid')}/{port.get('protocol')} open  {desc}")
    if rows:
        out.append(
            finding(
                f"nmap service detection on {ip}",
                "info",
                category="Attack surface",
                check="nmap",
                host=ip,
                attack="T1046",
                evidence="\n".join(rows),
                description="Services and versions identified by nmap -sV.",
            )
        )
    return out, ""
