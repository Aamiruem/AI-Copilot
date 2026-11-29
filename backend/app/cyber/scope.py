"""Authorization scope: which hosts a user may test, and the rules that keep every check inside that scope.

Three kinds of target:
- loopback: this machine (127.0.0.0/8, ::1, localhost). Auto-authorized while CYBER_ALLOW_LOCAL_TARGETS is on.
- private:  RFC 1918 / link-local / ULA networks. The user writes an authorization statement and an admin approves.
- public:   internet hosts. Ownership is proven by serving a token at /.well-known/aamir-ai-verify.txt.

At run time every host is re-resolved and each resolved address must still be inside the approved scope, so a
DNS change cannot redirect a scan at somebody else's machine (DNS rebinding / SSRF protection).
"""

import ipaddress
import re
import secrets
import socket
from datetime import UTC, datetime
from urllib.parse import urlparse

from ..config import settings

HOSTNAME_RE = re.compile(r"^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$")
VERIFY_PATH = "/.well-known/aamir-ai-verify.txt"
MAX_CIDR_HOSTS = 256  # a /24 at most: discovery stays small and polite


class ScopeError(ValueError):
    pass


def normalize_host(raw: str) -> str:
    """Accept a hostname, IP, CIDR or URL; return the bare lowercase host (or CIDR)."""
    value = (raw or "").strip().lower()
    if not value:
        raise ScopeError("Empty host.")
    if "://" in value:
        value = urlparse(value).hostname or ""
    value = value.strip("[]").rstrip(".")
    if "/" in value:
        try:
            net = ipaddress.ip_network(value, strict=False)
        except ValueError as exc:
            raise ScopeError(f"Not a valid network: {raw}") from exc
        if net.num_addresses > MAX_CIDR_HOSTS:
            raise ScopeError(f"{raw} is too large: at most {MAX_CIDR_HOSTS} addresses (a /24) per range.")
        return str(net)
    if ":" in value and value.count(":") == 1:  # host:port
        value = value.split(":")[0]
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        pass
    if not HOSTNAME_RE.match(value):
        raise ScopeError(f"Not a valid hostname, IP or CIDR: {raw}")
    return value


def _addr_kind(ip: ipaddress._BaseAddress) -> str:
    if ip.is_loopback:
        return "loopback"
    if ip.is_private or ip.is_link_local:
        return "private"
    if ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        raise ScopeError(f"{ip} is not a testable address.")
    return "public"


def classify(host: str) -> str:
    """loopback | private | public for a normalized host. Hostnames are resolved now to decide."""
    if host == "localhost":
        return "loopback"
    try:
        if "/" in host:
            net = ipaddress.ip_network(host)
            return _addr_kind(net.network_address)
        return _addr_kind(ipaddress.ip_address(host))
    except ValueError:
        pass
    kinds = {_addr_kind(ip) for ip in resolve(host)}
    if len(kinds) > 1:
        raise ScopeError(f"{host} resolves to a mix of private and public addresses; add the IPs instead.")
    return kinds.pop()


def resolve(host: str) -> list[ipaddress._BaseAddress]:
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError) as exc:
        raise ScopeError(f"Cannot resolve {host}.") from exc
    seen = []
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if ip not in seen:
            seen.append(ip)
    return seen


def target_kind(hosts: list[str]) -> str:
    kinds = {classify(h) for h in hosts}
    if len(kinds) > 1:
        raise ScopeError("A target's hosts must all be the same kind (this machine, private network, or internet).")
    kind = kinds.pop()
    if kind == "loopback" and not settings.cyber_allow_local_targets:
        raise ScopeError("Testing this server's own loopback addresses is disabled here (CYBER_ALLOW_LOCAL_TARGETS).")
    return kind


def new_token() -> str:
    return "aamir-ai-verify=" + secrets.token_hex(16)


def host_in_scope(host: str, scope_hosts: list[str]) -> bool:
    """True when `host` (name or IP) is one of the scope entries or inside one of its CIDRs."""
    host = normalize_host(host)
    if host in scope_hosts:
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    for entry in scope_hosts:
        if "/" in entry and ip in ipaddress.ip_network(entry):
            return True
    return False


def resolve_in_scope(host: str, scope_hosts: list[str], kind: str) -> list[str]:
    """Resolve `host` and refuse if any address falls outside the approved kind (rebinding protection)."""
    host = normalize_host(host)
    if not host_in_scope(host, scope_hosts):
        raise ScopeError(f"{host} is outside the approved scope.")
    if "/" in host:
        raise ScopeError("Pick a single host for this check, not a range.")
    if host == "localhost":
        addrs = [ipaddress.ip_address("127.0.0.1")]
    else:
        addrs = resolve(host)
    for ip in addrs:
        if _addr_kind(ip) != kind:
            raise ScopeError(f"{host} now resolves to {ip}, which is outside the approved {kind} scope. Scan refused.")
    return [str(a) for a in addrs]


def expand(entry: str) -> list[str]:
    """CIDR -> host IPs (bounded by MAX_CIDR_HOSTS); a single host -> [host]."""
    if "/" not in entry:
        return [entry]
    net = ipaddress.ip_network(entry)
    hosts = [str(h) for h in (net.hosts() if net.num_addresses > 2 else net)]
    return hosts[:MAX_CIDR_HOSTS]


def is_active(target) -> bool:
    if target.status != "approved":
        return False
    if target.expires_at is not None:
        exp = target.expires_at if target.expires_at.tzinfo else target.expires_at.replace(tzinfo=UTC)
        if exp < datetime.now(UTC):
            return False
    return True
