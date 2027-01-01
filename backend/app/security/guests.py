"""Using the app without signing in: a private, temporary account for each visitor (ALLOW_GUESTS).

A guest is a stranger, so what they may change is an allowlist: their own chats, notes, projects and the assistants.
Everything that leaves the app (mail, calls, publishing, bookings, scans, connections) or touches a computer needs an
account. Guests never count as the server's first user, who becomes its owner.
"""
import re
import secrets
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from ..config import settings
from ..models import RefreshToken, User
from .rate_limit import RateLimiter

ROLE = "guest"
PER_DAY = 200  # new guest accounts on the whole server
NEEDS_ACCOUNT = "Guests cannot do this. Sign in or create a free account to use it."

new_guests = RateLimiter(10, 3600)  # per address
changes = RateLimiter(40)  # per guest and minute
all_changes = RateLimiter(600, 3600)  # all guests together: they use the owner's AI key

_MAY_CHANGE = re.compile(
    r"/api/(?:chat|conversations|messages|runs|approvals|tasks|knowledge|memories|notes|home|notifications|jobs|command"
    r"|control/(?:settings|tasks)|altron|nexus|jiwa|ultron|visionx|study|life|ml|autopilot|workflows|nexora|me/profile"
    r"|skydive/(?:command|stop|resume)|cyber/(?:academy|assistant)|social/(?:generate|research|check)"
    r"|travel/(?:search|destinations|itineraries|comparisons|expenses)|fleet/(?:tasks|dispatch|preview|approvals)"
    r"|jarvis/(?:ask|startup|tts|vision|settings|traces|skills|digest|research|presentation)|auth/me(?:/data)?$)(?:/|$)")
_NEVER = re.compile(r"/share$|/autopilot/projects/[^/]+/exec$")


def is_guest(user: User) -> bool:
    return user.role == ROLE


def no_members_yet(db: Session) -> bool:
    return db.query(User).filter(User.role != ROLE).count() == 0


def no_owner_yet(db: Session) -> bool:
    """With a setup code, anybody may join before the owner does; without one, the first member is the owner."""
    if settings.owner_setup_code:
        return db.query(User).filter(User.role == "super_admin").count() == 0
    return no_members_yet(db)


def refusal(user: User, method: str, path: str) -> tuple[int, str] | None:
    """Why this guest's request is refused (status, message), or None."""
    if method in {"GET", "HEAD", "OPTIONS"}:
        return None
    if _NEVER.search(path) or not _MAY_CHANGE.match(path):
        return 403, NEEDS_ACCOUNT
    wait = changes.take(user.id) or all_changes.take("all")
    return (429, f"Guests are limited. Try again in {wait} seconds, or sign in.") if wait else None


def remove_finished(db: Session) -> int:
    """Delete guests whose session has ended: nobody can open those accounts again."""
    now = datetime.now(UTC)
    live = db.query(RefreshToken.user_id).filter(RefreshToken.revoked.is_(False), RefreshToken.expires_at > now)
    gone = [row.id for row in db.query(User.id).filter(
        User.role == ROLE, User.created_at < now - timedelta(hours=1), User.id.not_in(live)).limit(50)]
    if gone:
        db.query(User).filter(User.id.in_(gone)).delete(synchronize_session=False)
        db.commit()
    return len(gone)


def create(db: Session) -> User | None:
    """A new guest, or None when today's places are used up."""
    remove_finished(db)
    since = datetime.now(UTC) - timedelta(days=1)
    if db.query(User).filter(User.role == ROLE, User.created_at > since).count() >= PER_DAY:
        return None
    # "!" is never a valid password hash, and .invalid addresses cannot receive mail
    user = User(email=f"guest-{secrets.token_hex(8)}@guest.invalid", name="Guest", password_hash="!guest", role=ROLE)
    db.add(user)
    db.commit()
    return user
