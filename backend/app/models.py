"""ORM models. Every user-owned row carries `user_id` for tenant isolation."""
import json
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def now_utc() -> datetime:
    return datetime.now(UTC)


def new_id() -> str:
    return str(uuid.uuid4())


def dumps(value: Any) -> str:
    return json.dumps(value, default=str, ensure_ascii=False)


def loads(value: str | None, default: Any = None) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except ValueError:
        return default


def iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:  # SQLite drops tzinfo
        value = value.replace(tzinfo=UTC)
    return value.isoformat()


def _owner() -> Mapped[str | None]:
    return mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=True)


# ----------------------------------------------------------------- identity
class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(20), default="user")  # see security/rbac.py ROLES
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    phone: Mapped[str | None] = mapped_column(String(20), unique=True, index=True, nullable=True)  # E.164
    phone_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    # Authenticator-app MFA (TOTP, RFC 6238). The secret is encrypted at rest; recovery codes are stored hashed.
    mfa_secret: Mapped[str] = mapped_column(Text, default="")
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    mfa_last_step: Mapped[int] = mapped_column(Integer, default=0)  # last accepted TOTP time step (replay guard)
    mfa_recovery: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of SHA-256 hashes, one use each
    # Google sign-in (OpenID Connect): the stable Google account id ("sub" claim)
    google_sub: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    @property
    def has_password(self) -> bool:
        return bool(self.password_hash) and not self.password_hash.startswith("!")


class LoginTicket(Base):
    """One-time, 60-second ticket that hands an OAuth sign-in from the API callback to the web app."""

    __tablename__ = "login_tickets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    ticket_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class RefreshToken(Base):
    """Opaque refresh tokens, stored hashed. Rotated on every use; reuse revokes the whole family."""

    __tablename__ = "refresh_tokens"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    family: Mapped[str] = mapped_column(String(36), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ---------------------------------------------------------------- copilot
class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(200), default="New conversation")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    # AI Chat projects: a free-text folder name the user files the conversation under ("" / None = no project)
    project: Mapped[str | None] = mapped_column(String(80), nullable=True, index=True)
    # Read-only share link: an unguessable token; None = not shared. Revoking clears it.
    share_token: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    shared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    messages: Mapped[list["Message"]] = relationship(
        back_populates="conversation", cascade="all, delete-orphan", order_by="Message.created_at"
    )


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    conversation_id: Mapped[str] = mapped_column(ForeignKey("conversations.id", ondelete="CASCADE"), index=True)
    run_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    role: Mapped[str] = mapped_column(String(20))  # user | assistant
    content: Mapped[str] = mapped_column(Text)
    agent: Mapped[str] = mapped_column(String(50), default="orchestrator")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    conversation: Mapped[Conversation] = relationship(back_populates="messages")


class Run(Base):
    """One orchestrated execution: understand -> plan -> delegate -> execute -> verify."""

    __tablename__ = "runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    conversation_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    request: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default="running")  # running|completed|failed
    plan: Mapped[str] = mapped_column(Text, default="[]")
    agents: Mapped[str] = mapped_column(String(300), default="")
    tool_calls: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[float] = mapped_column(Float, default=0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0)
    est_cost: Mapped[float] = mapped_column(Float, default=0)
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RunEvent(Base):
    __tablename__ = "run_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(String(36), index=True)
    user_id: Mapped[str | None] = _owner()
    type: Mapped[str] = mapped_column(String(40))
    data: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class Job(Base):
    """A queued unit of work executed concurrently by the job manager."""

    __tablename__ = "jobs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(200))
    prompt: Mapped[str] = mapped_column(Text)
    agent: Mapped[str] = mapped_column(String(50), default="auto")
    priority: Mapped[int] = mapped_column(Integer, default=5, index=True)  # 1 (highest) .. 9 (lowest)
    # queued | paused | running | completed | failed | cancelled
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    depends_on: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of job ids
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, default=2)
    conversation_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    run_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    result: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    # set when the job is a step of an automation workflow run
    workflow_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    workflow_run: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(30))  # job.completed | job.failed | approval.required | system
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(String(100), default="")  # frontend view id
    read: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class Approval(Base):
    __tablename__ = "approvals"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    run_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    conversation_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    agent: Mapped[str] = mapped_column(String(50), default="")
    tool: Mapped[str] = mapped_column(String(100))
    arguments: Mapped[str] = mapped_column(Text, default="{}")
    reason: Mapped[str] = mapped_column(Text, default="")
    # pending -> approved/rejected -> executed/failed
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    result: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)  # kept after user deletion
    event: Mapped[str] = mapped_column(String(100), index=True)
    actor: Mapped[str] = mapped_column(String(100), default="system")
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(300))
    notes: Mapped[str] = mapped_column(Text, default="")
    due: Mapped[str] = mapped_column(String(40), default="")  # ISO date/time as provided
    priority: Mapped[str] = mapped_column(String(10), default="normal")
    status: Mapped[str] = mapped_column(String(20), default="open")  # open | done
    created_by: Mapped[str] = mapped_column(String(50), default="user")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    # Life OS (My Day): what kind of work, how long it takes, when it was finished, which goal it moves
    category: Mapped[str] = mapped_column(String(20), default="personal")
    estimate_min: Mapped[int] = mapped_column(Integer, default=0)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    goal_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    start_day: Mapped[str] = mapped_column(String(10), default="")  # first day (YYYY-MM-DD) of work that takes several
    reminded_for: Mapped[str] = mapped_column(String(40), default="")  # the due time its alarm already rang for


class EmailDraft(Base):
    __tablename__ = "email_drafts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    to: Mapped[str] = mapped_column(String(300))
    subject: Mapped[str] = mapped_column(String(300))
    body: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="draft")  # draft | sent
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class KnowledgeDoc(Base):
    __tablename__ = "knowledge_docs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(300))
    source: Mapped[str] = mapped_column(String(300), default="manual")
    content: Mapped[str] = mapped_column(Text)
    filename: Mapped[str] = mapped_column(String(300), default="")
    mime: Mapped[str] = mapped_column(String(100), default="text/plain")
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    embed_model: Mapped[str] = mapped_column(String(120), default="")  # "" = keyword index only
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    chunks: Mapped[list["KnowledgeChunk"]] = relationship(cascade="all, delete-orphan", order_by="KnowledgeChunk.idx")


class KnowledgeChunk(Base):
    __tablename__ = "knowledge_chunks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    doc_id: Mapped[str] = mapped_column(ForeignKey("knowledge_docs.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str | None] = _owner()
    idx: Mapped[int] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
    embedding: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON float list; pgvector in production


class Memory(Base):
    """Long-term memory the user explicitly saved (preferences, standing instructions, facts)."""

    __tablename__ = "memories"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(20), default="preference")  # preference | instruction | fact
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class AgentConfig(Base):
    """Admin overrides for an agent: enable/disable and model selection."""

    __tablename__ = "agent_configs"
    agent_id: Mapped[str] = mapped_column(String(50), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    model: Mapped[str] = mapped_column(String(120), default="")  # "" = default model
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class AgentMessage(Base):
    """Structured agent-to-agent communication (delegation, results, reviews, synthesis)."""

    __tablename__ = "agent_messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    run_id: Mapped[str] = mapped_column(String(36), index=True)
    task_id: Mapped[str] = mapped_column(String(80))
    parent_task_id: Mapped[str] = mapped_column(String(80))
    source: Mapped[str] = mapped_column(String(50))
    target: Mapped[str] = mapped_column(String(50))
    type: Mapped[str] = mapped_column(String(20))  # delegate | result | review | synthesis
    content: Mapped[str] = mapped_column(Text, default="")
    payload: Mapped[str] = mapped_column(Text, default="{}")
    priority: Mapped[int] = mapped_column(Integer, default=5)
    status: Mapped[str] = mapped_column(String(20), default="sent")  # sent | completed | failed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ---------------------------------------------------------------------- MCP
class McpServer(Base):
    """An external MCP server the platform connects to as a client (admin-managed, shared)."""

    __tablename__ = "mcp_servers"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    transport: Mapped[str] = mapped_column(String(10))  # stdio | http
    command: Mapped[str] = mapped_column(String(300), default="")
    args: Mapped[str] = mapped_column(Text, default="[]")  # JSON list
    url: Mapped[str] = mapped_column(String(500), default="")
    env_enc: Mapped[str] = mapped_column(Text, default="")  # encrypted JSON map
    headers_enc: Mapped[str] = mapped_column(Text, default="")  # encrypted JSON map
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    visibility: Mapped[str] = mapped_column(String(10), default="all")  # all | admin
    timeout_seconds: Mapped[int] = mapped_column(Integer, default=30)
    max_retries: Mapped[int] = mapped_column(Integer, default=1)
    rate_limit_per_minute: Mapped[int] = mapped_column(Integer, default=60)
    status: Mapped[str] = mapped_column(String(20), default="unknown")  # unknown | online | offline | error
    last_error: Mapped[str] = mapped_column(Text, default="")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    server_info: Mapped[str] = mapped_column(Text, default="{}")  # name, version, capabilities, instructions
    resources: Mapped[str] = mapped_column(Text, default="[]")  # discovered resources (JSON)
    prompts: Mapped[str] = mapped_column(Text, default="[]")  # discovered prompt templates (JSON)
    created_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    tools: Mapped[list["McpTool"]] = relationship(cascade="all, delete-orphan", order_by="McpTool.name")


class McpTool(Base):
    """A tool discovered on an MCP server. New tools default to approval-required (annotations are untrusted)."""

    __tablename__ = "mcp_tools"
    __table_args__ = (UniqueConstraint("server_id", "name", name="uq_mcp_tool_server_name"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    server_id: Mapped[str] = mapped_column(ForeignKey("mcp_servers.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    title: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    input_schema: Mapped[str] = mapped_column(Text, default="{}")
    annotations: Mapped[str] = mapped_column(Text, default="{}")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=True)
    discovered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class McpCallLog(Base):
    """Every MCP operation (tool call, resource read, prompt fetch) with outcome and timing."""

    __tablename__ = "mcp_call_logs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    server_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    server_name: Mapped[str] = mapped_column(String(80), default="")
    operation: Mapped[str] = mapped_column(String(20), default="tool")  # tool | resource | prompt | ping | discover
    target: Mapped[str] = mapped_column(String(300), default="")  # tool name / resource uri / prompt name
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    actor: Mapped[str] = mapped_column(String(50), default="user")  # user | <agent id> | system
    arguments: Mapped[str] = mapped_column(Text, default="")  # truncated preview
    # ok | error | denied | timeout | rate_limited | unreachable
    status: Mapped[str] = mapped_column(String(20), index=True)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    output: Mapped[str] = mapped_column(Text, default="")  # truncated preview
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class NotificationPref(Base):
    """Per-user notification preferences: muted kinds, email-alert kinds, browser alerts."""

    __tablename__ = "notification_prefs"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    muted: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of kind prefixes
    email: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of kind prefixes
    browser: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class OtpChallenge(Base):
    """One-time-code challenge. Only an HMAC of the code is stored; codes expire and lock after N attempts."""

    __tablename__ = "otp_challenges"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True,
                                                nullable=True)  # None = unknown account (sent nothing)
    purpose: Mapped[str] = mapped_column(String(20))  # verify_email | login | reset_password | verify_phone
    channel: Mapped[str] = mapped_column(String(10))  # email | sms | whatsapp
    destination: Mapped[str] = mapped_column(String(320), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    sends: Mapped[int] = mapped_column(Integer, default=1)
    last_sent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # queued | sent | delivered | read | failed | suppressed (unknown account: nothing sent) | console (dev)
    delivery_status: Mapped[str] = mapped_column(String(20), default="queued")
    provider: Mapped[str] = mapped_column(String(30), default="")
    provider_message_id: Mapped[str] = mapped_column(String(120), default="", index=True)
    provider_error: Mapped[str] = mapped_column(Text, default="")
    ip: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class MessageFeedback(Base):
    """Thumbs up/down (+ optional comment) on an assistant answer. Fed back into the user's future runs."""

    __tablename__ = "message_feedback"
    __table_args__ = (UniqueConstraint("user_id", "message_id", name="uq_feedback_user_message"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    message_id: Mapped[str] = mapped_column(String(36), ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    run_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    agent: Mapped[str] = mapped_column(String(50), default="")
    rating: Mapped[int] = mapped_column(Integer)  # 1 = helpful, -1 = not helpful
    comment: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SavedResponse(Base):
    """An AI Chat answer the user saved. A copy of the text, so it survives deleting the conversation."""

    __tablename__ = "saved_responses"
    __table_args__ = (UniqueConstraint("user_id", "message_id", name="uq_saved_user_message"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    message_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    conversation_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    content: Mapped[str] = mapped_column(Text)
    agent: Mapped[str] = mapped_column(String(50), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class Workflow(Base):
    """An automation: a trigger (manual / every N minutes / daily at a local time) and agent steps.
    Each run becomes a chain of jobs; approval checkpoints are jobs that start paused until a person resumes them."""

    __tablename__ = "workflows"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text, default="")
    trigger: Mapped[str] = mapped_column(String(10), default="manual")  # manual | interval | daily
    interval_minutes: Mapped[int] = mapped_column(Integer, default=1440)
    daily_time: Mapped[str] = mapped_column(String(5), default="09:00")  # HH:MM in the user's local time
    utc_offset_minutes: Mapped[int] = mapped_column(Integer, default=0)  # local time = UTC + offset
    steps: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{title, prompt, agent, checkpoint, parallel}]
    notify: Mapped[bool] = mapped_column(Boolean, default=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_run_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    last_status: Mapped[str] = mapped_column(String(20), default="")
    runs_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ============================================================ customer support (voice resolution system)
class SupportCustomer(Base):
    """A customer of the business that owns this workspace (user_id), with consent and contact preferences."""

    __tablename__ = "support_customers"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    external_id: Mapped[str] = mapped_column(String(120), default="", index=True)  # id in the CRM / shop
    name: Mapped[str] = mapped_column(String(160), default="")
    phone: Mapped[str] = mapped_column(String(20), default="", index=True)  # E.164
    email: Mapped[str] = mapped_column(String(320), default="")
    language: Mapped[str] = mapped_column(String(10), default="en")  # en | hi
    notes: Mapped[str] = mapped_column(Text, default="")
    # consent and preferences (DPDP / TRAI: lawful basis, channels, withdrawal, suppression)
    consent_source: Mapped[str] = mapped_column(String(200), default="")
    consent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    channels: Mapped[str] = mapped_column(Text, default="[]")  # JSON: voice | sms | whatsapp | email
    recording_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    dnd: Mapped[bool] = mapped_column(Boolean, default=False)  # number registered on DND / NCPR
    opted_out_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    opt_out_reason: Mapped[str] = mapped_column(String(300), default="")
    # CRM profile
    company: Mapped[str] = mapped_column(String(160), default="")
    location: Mapped[str] = mapped_column(String(160), default="")
    category: Mapped[str] = mapped_column(String(60), default="")
    tags: Mapped[str] = mapped_column(Text, default="[]")  # JSON list
    owner: Mapped[str] = mapped_column(String(160), default="")  # assigned sales representative
    lifecycle: Mapped[str] = mapped_column(String(12), default="lead")  # lead | prospect | customer | inactive
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SupportIssue(Base):
    """A detected customer problem (support case) with a traceable lifecycle (see SupportEvent)."""

    __tablename__ = "support_issues"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("support_customers.id", ondelete="SET NULL"),
                                                    index=True, nullable=True)
    number: Mapped[int] = mapped_column(Integer, default=0)  # human-friendly case number per workspace
    category: Mapped[str] = mapped_column(String(40), default="general")
    title: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(40), default="manual")  # message | email | whatsapp | event | ...
    priority: Mapped[str] = mapped_column(String(10), default="medium", index=True)  # critical|high|medium|low
    urgency: Mapped[str] = mapped_column(String(10), default="normal")
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    sentiment: Mapped[float] = mapped_column(Float, default=0.0)  # -1 (very negative) .. 1
    sentiment_label: Mapped[str] = mapped_column(String(20), default="neutral")
    root_cause: Mapped[str] = mapped_column(Text, default="")
    suggested_solution: Mapped[str] = mapped_column(Text, default="")
    evidence: Mapped[str] = mapped_column(Text, default="[]")  # JSON: facts from connected systems
    assigned_agent: Mapped[str] = mapped_column(String(60), default="detection")
    assignee: Mapped[str] = mapped_column(String(160), default="")  # human representative
    # new | investigating | contacting | awaiting_customer | resolved | escalated | closed | reopened | dismissed
    status: Mapped[str] = mapped_column(String(20), default="new", index=True)
    resolution: Mapped[str] = mapped_column(Text, default="")
    csat: Mapped[int | None] = mapped_column(Integer, nullable=True)
    follow_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    handover: Mapped[str] = mapped_column(Text, default="")  # JSON package for the human representative
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    first_response_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sla_breached: Mapped[bool] = mapped_column(Boolean, default=False)
    investigation_job_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SupportEvent(Base):
    """One step in an issue's lifecycle: who (which agent or person) did what, with which evidence."""

    __tablename__ = "support_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    issue_id: Mapped[str] = mapped_column(String(36), ForeignKey("support_issues.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(40))
    actor: Mapped[str] = mapped_column(String(80), default="system")
    detail: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class SupportCall(Base):
    """A voice call (Twilio phone call or in-browser test call) with its live state and transcript."""

    __tablename__ = "support_calls"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    issue_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    direction: Mapped[str] = mapped_column(String(10), default="outbound")
    mode: Mapped[str] = mapped_column(String(12), default="phone")  # phone | browser (test call)
    # waiting|scheduled|initiating|ringing|connected|in_conversation|on_hold|transferred|completed|failed|cancelled
    status: Mapped[str] = mapped_column(String(20), default="waiting", index=True)
    provider: Mapped[str] = mapped_column(String(20), default="")
    provider_sid: Mapped[str] = mapped_column(String(64), default="", index=True)
    language: Mapped[str] = mapped_column(String(10), default="en")
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempt: Mapped[int] = mapped_column(Integer, default=1)
    transcript: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{role, text, ts}]
    state: Mapped[str] = mapped_column(Text, default="{}")  # conversation state machine
    summary: Mapped[str] = mapped_column(Text, default="")
    # resolved | unresolved | callback | opted_out | human | no_answer | failed | busy | ended
    outcome: Mapped[str] = mapped_column(String(20), default="")
    error: Mapped[str] = mapped_column(Text, default="")
    # why the call happens (playbooks.PURPOSES): support | sales | booking | follow_up | reminder | survey
    purpose: Mapped[str] = mapped_column(String(12), default="support")
    lead_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    # call screening (assistant.classify): important | business | personal | sales | promotional | delivery |
    # support | unknown | potential_spam, plus what the rules did with it
    category: Mapped[str] = mapped_column(String(20), default="", index=True)
    urgency: Mapped[str] = mapped_column(String(10), default="normal")
    intent: Mapped[str] = mapped_column(String(160), default="")
    sentiment: Mapped[str] = mapped_column(String(12), default="")  # positive | neutral | negative
    routing: Mapped[str] = mapped_column(String(20), default="")  # ai | human | forward | voicemail | reject | ...
    summary_data: Mapped[str] = mapped_column(Text, default="")  # JSON structured summary + extracted entities
    # recording (only with the caller told and the workspace's recording switch on)
    recording_sid: Mapped[str] = mapped_column(String(64), default="")
    recording_status: Mapped[str] = mapped_column(String(16), default="")  # recording | completed | deleted | ...
    recording_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    recording_url: Mapped[str] = mapped_column(String(400), default="")  # provider URL; served only via the API
    voicemail: Mapped[bool] = mapped_column(Boolean, default=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CallAssistantConfig(Base):
    """"Tell your AI how to handle calls": identity, instructions, screening rules, hours, recording, approvals."""
    __tablename__ = "call_assistant_config"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)  # AI answers inbound calls
    assistant_name: Mapped[str] = mapped_column(String(60), default="Autopilot")
    greeting: Mapped[str] = mapped_column(Text, default="")  # custom inbound greeting ("" = built-in)
    personality: Mapped[str] = mapped_column(String(30), default="professional")  # professional|friendly|concise
    speaking_style: Mapped[str] = mapped_column(String(200), default="")
    voice_gender: Mapped[str] = mapped_column(String(8), default="female")  # female | male
    speaking_rate: Mapped[int] = mapped_column(Integer, default=100)  # percent, 80-125 (SSML prosody)
    business_info: Mapped[str] = mapped_column(Text, default="")
    faqs: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{q, a}]
    instructions: Mapped[str] = mapped_column(Text, default="")  # free-text rules from the owner
    restricted_topics: Mapped[str] = mapped_column(Text, default="[]")  # JSON [str]
    working_days: Mapped[str] = mapped_column(String(40), default="[0,1,2,3,4,5]")  # Mon=0
    hours_start: Mapped[str] = mapped_column(String(5), default="00:00")
    hours_end: Mapped[str] = mapped_column(String(5), default="23:59")
    after_hours: Mapped[str] = mapped_column(String(12), default="ai")  # ai | voicemail | forward
    forward_number: Mapped[str] = mapped_column(String(20), default="")
    screening_rules: Mapped[str] = mapped_column(Text, default="{}")  # JSON {category: action}
    blocked_numbers: Mapped[str] = mapped_column(Text, default="[]")  # JSON [E.164] marked spam by a person
    vip_numbers: Mapped[str] = mapped_column(Text, default="[]")  # JSON [E.164] always "important"
    recording_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    recording_retention_days: Mapped[int] = mapped_column(Integer, default=30)
    transcript_retention_days: Mapped[int] = mapped_column(Integer, default=0)  # 0 = keep
    auto_ticket: Mapped[bool] = mapped_column(Boolean, default=True)  # inbound call with no case -> ticket
    approve_external: Mapped[bool] = mapped_column(Boolean, default=True)  # SMS/email follow-ups need a person
    closing_line: Mapped[str] = mapped_column(String(300), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SupportAgent(Base):
    """A human representative calls can be transferred to (department, languages, priority, availability)."""
    __tablename__ = "support_agents"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120))
    phone: Mapped[str] = mapped_column(String(20), default="")
    email: Mapped[str] = mapped_column(String(320), default="")
    department: Mapped[str] = mapped_column(String(30), default="support")  # support|billing|sales|technical|delivery
    languages: Mapped[str] = mapped_column(String(120), default='["en", "hi"]')
    priority: Mapped[int] = mapped_column(Integer, default=5)  # lower rings first
    status: Mapped[str] = mapped_column(String(10), default="available", index=True)  # available | busy | offline
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CallFollowUp(Base):
    """A post-call action the assistant proposed. Internal ones run at once; external ones (SMS, email) wait for a
    person when the workspace requires approval. `result` records what really happened."""
    __tablename__ = "call_followups"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    call_id: Mapped[str] = mapped_column(String(36), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # ticket | callback | notify | sms | email | escalate | crm
    title: Mapped[str] = mapped_column(String(200), default="")
    payload: Mapped[str] = mapped_column(Text, default="{}")
    # proposed | approved | done | failed | dismissed
    status: Mapped[str] = mapped_column(String(12), default="proposed", index=True)
    needs_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    result: Mapped[str] = mapped_column(Text, default="")
    decided_by: Mapped[str] = mapped_column(String(320), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CallCatalogItem(Base):
    """What the voice agent may quote: projects, properties, services, courses, models ... with live price and
    availability. The agent answers pricing/availability ONLY from these rows."""
    __tablename__ = "call_catalog_items"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(160))
    category: Mapped[str] = mapped_column(String(60), default="")  # e.g. 2BHK flat, villa, cardiology, SUV
    location: Mapped[str] = mapped_column(String(160), default="")
    price_min: Mapped[float | None] = mapped_column(Float, nullable=True)
    price_max: Mapped[float | None] = mapped_column(Float, nullable=True)
    currency: Mapped[str] = mapped_column(String(8), default="INR")
    price_note: Mapped[str] = mapped_column(String(160), default="")  # "onwards", "per night", "+ GST"
    availability: Mapped[str] = mapped_column(String(12), default="available")  # available | limited | sold_out
    units_left: Mapped[int | None] = mapped_column(Integer, nullable=True)
    details: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(String(500), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CallLead(Base):
    """A lead captured and qualified by the voice agent (or added by hand)."""
    __tablename__ = "call_leads"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    call_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    name: Mapped[str] = mapped_column(String(160), default="")
    phone: Mapped[str] = mapped_column(String(20), default="")
    email: Mapped[str] = mapped_column(String(320), default="")
    industry: Mapped[str] = mapped_column(String(30), default="general")
    requirements: Mapped[str] = mapped_column(Text, default="{}")  # JSON {field: answer}
    interests: Mapped[str] = mapped_column(Text, default="[]")  # JSON [catalog item names]
    score: Mapped[int] = mapped_column(Integer, default=0)
    temperature: Mapped[str] = mapped_column(String(8), default="cold")  # hot | warm | cold
    # new | qualified | visit_booked | follow_up | won | lost | not_interested
    status: Mapped[str] = mapped_column(String(16), default="new", index=True)
    next_follow_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    details_sent: Mapped[str] = mapped_column(String(60), default="")  # "sms,email" once shared
    crm_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    crm_error: Mapped[str] = mapped_column(String(300), default="")
    source: Mapped[str] = mapped_column(String(20), default="call")  # call | whatsapp | manual | web | import
    owner: Mapped[str] = mapped_column(String(160), default="")  # assigned salesperson
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CallAppointment(Base):
    """A site visit / appointment / test drive booked on a call."""
    __tablename__ = "call_appointments"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    lead_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    customer_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    call_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    kind: Mapped[str] = mapped_column(String(40), default="appointment")  # site visit | test drive | ...
    item: Mapped[str] = mapped_column(String(160), default="")  # catalog item name
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    status: Mapped[str] = mapped_column(String(12), default="booked")  # booked | confirmed | cancelled | done | no_show
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SupportSettings(Base):
    """Per-workspace support configuration (company identity, calling rules, escalation, ingestion key)."""

    __tablename__ = "support_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    company_name: Mapped[str] = mapped_column(String(120), default="our company")
    call_window_start: Mapped[str] = mapped_column(String(5), default="10:00")  # customer's local time
    call_window_end: Mapped[str] = mapped_column(String(5), default="19:00")
    utc_offset_minutes: Mapped[int] = mapped_column(Integer, default=330)  # India by default
    max_attempts: Mapped[int] = mapped_column(Integer, default=3)
    retry_minutes: Mapped[int] = mapped_column(Integer, default=60)
    max_calls_per_customer_day: Mapped[int] = mapped_column(Integer, default=2)
    auto_call: Mapped[bool] = mapped_column(Boolean, default=False)  # call eligible high/critical issues itself
    human_transfer_number: Mapped[str] = mapped_column(String(20), default="")
    inbound_number: Mapped[str] = mapped_column(String(20), default="", index=True)
    ingest_key_hash: Mapped[str] = mapped_column(String(64), default="", index=True)
    priority_rules: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{keyword, category, priority}]
    # call playbooks (support/playbooks.py): industry preset, the purpose inbound calls get, languages offered
    industry: Mapped[str] = mapped_column(String(30), default="general")
    inbound_purpose: Mapped[str] = mapped_column(String(12), default="support")
    languages: Mapped[str] = mapped_column(Text, default='["en", "hi"]')
    follow_up_days: Mapped[int] = mapped_column(Integer, default=2)  # auto follow-up call for warm leads (0 = off)
    # CRM: every new/updated lead and booking is POSTed here, signed with HMAC-SHA256 (X-Autopilot-Signature)
    crm_webhook_url: Mapped[str] = mapped_column(String(500), default="")
    crm_webhook_secret: Mapped[str] = mapped_column(Text, default="")  # encrypted at rest
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ============================================================ public website content
class BlogPost(Base):
    """A blog article written by an admin. Only published posts are visible to the public."""

    __tablename__ = "blog_posts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    slug: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(String(400), default="")
    body: Mapped[str] = mapped_column(Text, default="")  # Markdown
    tags: Mapped[str] = mapped_column(String(300), default="")  # comma-separated
    status: Mapped[str] = mapped_column(String(12), default="draft", index=True)  # draft | published
    author_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id", ondelete="SET NULL"),
                                                  nullable=True)
    author_name: Mapped[str] = mapped_column(String(120), default="")
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class ContactMessage(Base):
    """A message sent through the public contact form (read by admins in the inbox)."""

    __tablename__ = "contact_messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(320), index=True)
    company: Mapped[str] = mapped_column(String(160), default="")
    topic: Mapped[str] = mapped_column(String(40), default="general")  # general | sales | support | partnership
    message: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(12), default="new", index=True)  # new | read | replied | archived
    ip_hash: Mapped[str] = mapped_column(String(64), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ============================================================ machine learning studio
class MlModel(Base):
    """One trained model version: dataset, algorithm, honest evaluation metrics and the saved artifact."""

    __tablename__ = "ml_models"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120))
    version: Mapped[int] = mapped_column(Integer, default=1)
    dataset: Mapped[str] = mapped_column(String(200))  # builtin:<id> or upload:<file>
    task: Mapped[str] = mapped_column(String(16))  # classification | regression
    algorithm: Mapped[str] = mapped_column(String(40))
    target: Mapped[str] = mapped_column(String(120))
    features: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{name, type, stats}]
    params: Mapped[str] = mapped_column(Text, default="{}")
    metrics: Mapped[str] = mapped_column(Text, default="{}")  # measured on a held-out test split
    eda: Mapped[str] = mapped_column(Text, default="{}")  # exploratory data summary
    artifact: Mapped[str] = mapped_column(String(300), default="")  # path to the joblib file
    status: Mapped[str] = mapped_column(String(12), default="training", index=True)  # training | ready | failed
    error: Mapped[str] = mapped_column(Text, default="")
    rows: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class MlPrediction(Base):
    """A prediction made with a model version, with the inputs and the explanation shown to the user."""

    __tablename__ = "ml_predictions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    model_id: Mapped[str] = mapped_column(String(36), ForeignKey("ml_models.id", ondelete="CASCADE"), index=True)
    inputs: Mapped[str] = mapped_column(Text, default="{}")
    output: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ============================================================ social media studio
class SocialBrand(Base):
    """Brand context every generated post is written from (one per workspace). Nothing here is invented:
    the AI may only use facts the owner entered."""

    __tablename__ = "social_brand"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    person_name: Mapped[str] = mapped_column(String(120), default="")
    company: Mapped[str] = mapped_column(String(120), default="")
    tagline: Mapped[str] = mapped_column(String(200), default="")
    roles: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of professional identities
    website: Mapped[str] = mapped_column(String(300), default="")
    links: Mapped[str] = mapped_column(Text, default="{}")  # JSON {label: url}
    voice: Mapped[str] = mapped_column(String(300), default="")
    audience: Mapped[str] = mapped_column(String(400), default="")
    goals: Mapped[str] = mapped_column(Text, default="[]")  # JSON list
    pillars: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of content topics
    services: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of services actually offered
    facts: Mapped[str] = mapped_column(Text, default="")  # verified achievements/projects the AI may mention
    avoid: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of topics never to post about
    hashtags: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of brand hashtags
    cta: Mapped[str] = mapped_column(String(300), default="")
    colors: Mapped[str] = mapped_column(Text, default="{}")  # JSON {primary, secondary, accent, background, text}
    logo_text: Mapped[str] = mapped_column(String(40), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SocialSettings(Base):
    """Automation rules: approval mode, posting targets and times, autopilot schedule."""

    __tablename__ = "social_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    mode: Mapped[str] = mapped_column(String(12), default="approval")  # approval | semi | autopilot
    auto_categories: Mapped[str] = mapped_column(Text, default='["educational", "engagement"]')
    frequency: Mapped[str] = mapped_column(Text, default="{}")  # JSON {platform: posts per week}
    posting_times: Mapped[str] = mapped_column(Text, default="{}")  # JSON {platform: ["09:30", ...]} local time
    utc_offset_minutes: Mapped[int] = mapped_column(Integer, default=330)
    min_gap_minutes: Mapped[int] = mapped_column(Integer, default=180)  # between two posts on one account
    utm_tracking: Mapped[bool] = mapped_column(Boolean, default=True)
    autopilot_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    autopilot_time: Mapped[str] = mapped_column(String(5), default="08:00")
    autopilot_ideas: Mapped[int] = mapped_column(Integer, default=1)  # content ideas per daily run
    last_autopilot_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    video_plan: Mapped[str] = mapped_column(Text, default="{}")  # JSON daily video plan, see service.video_plan
    last_video_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # "Stop all publishing": nothing is sent to any platform (scheduled, retried or manual) until resumed
    publishing_paused: Mapped[bool] = mapped_column(Boolean, default=False)
    paused_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    paused_by: Mapped[str] = mapped_column(String(200), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SocialAccount(Base):
    """A connected account on one platform. Tokens are encrypted at rest and never sent to the browser."""

    __tablename__ = "social_accounts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    platform: Mapped[str] = mapped_column(String(20), index=True)
    label: Mapped[str] = mapped_column(String(120), default="")
    handle: Mapped[str] = mapped_column(String(160), default="")
    external_id: Mapped[str] = mapped_column(String(200), default="")  # page / user / board id on the platform
    profile_url: Mapped[str] = mapped_column(String(400), default="")
    status: Mapped[str] = mapped_column(String(16), default="connected", index=True)  # connected|expired|error|disconnected
    credentials: Mapped[str] = mapped_column(Text, default="")  # encrypted JSON
    token_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SocialMedia(Base):
    """A generated (or uploaded) graphic: one image, or a carousel of slides plus a PDF for LinkedIn."""

    __tablename__ = "social_media"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(12), default="image")  # image | carousel | upload | video
    title: Mapped[str] = mapped_column(String(200), default="")
    template: Mapped[str] = mapped_column(String(30), default="")
    size: Mapped[str] = mapped_column(String(30), default="square")
    width: Mapped[int] = mapped_column(Integer, default=1080)
    height: Mapped[int] = mapped_column(Integer, default=1080)
    files: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of file names (PNG slides, optional PDF)
    alt_text: Mapped[str] = mapped_column(Text, default="")
    spec: Mapped[str] = mapped_column(Text, default="{}")  # JSON design input, so it can be re-rendered
    public_token: Mapped[str] = mapped_column(String(64), unique=True, index=True)  # unguessable public URL
    bytes: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class SocialPost(Base):
    """One post for one platform. Posts made from the same idea share a `group_id` (the content ID)."""

    __tablename__ = "social_posts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    group_id: Mapped[str] = mapped_column(String(36), index=True, default=new_id)
    title: Mapped[str] = mapped_column(String(200), default="")
    platform: Mapped[str] = mapped_column(String(20), index=True)
    account_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("social_accounts.id", ondelete="SET NULL"), index=True, nullable=True)
    category: Mapped[str] = mapped_column(String(20), default="educational", index=True)
    caption: Mapped[str] = mapped_column(Text, default="")
    hashtags: Mapped[str] = mapped_column(Text, default="[]")
    link: Mapped[str] = mapped_column(String(500), default="")
    alt_text: Mapped[str] = mapped_column(Text, default="")
    extra: Mapped[str] = mapped_column(Text, default="{}")  # platform extras: YouTube title/tags, Pinterest title
    media_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("social_media.id", ondelete="SET NULL"), nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True)
    risk_flags: Mapped[str] = mapped_column(Text, default="[]")
    checks: Mapped[str] = mapped_column(Text, default="{}")  # last validation result
    sources: Mapped[str] = mapped_column(Text, default="[]")  # research sources [{title, url}]
    origin: Mapped[str] = mapped_column(String(12), default="manual")  # manual | ai | autopilot
    scheduled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    platform_post_id: Mapped[str] = mapped_column(String(200), default="", index=True)
    post_url: Mapped[str] = mapped_column(String(500), default="")
    verification: Mapped[str] = mapped_column(Text, default="{}")
    error: Mapped[str] = mapped_column(Text, default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    verify_attempts: Mapped[int] = mapped_column(Integer, default=0)
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    publish_key: Mapped[str] = mapped_column(String(64), unique=True, index=True, default=lambda: uuid.uuid4().hex)
    approved_by: Mapped[str] = mapped_column(String(120), default="")
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    metrics: Mapped[str] = mapped_column(Text, default="{}")
    metrics_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SocialMetric(Base):
    """A snapshot of a published post's numbers, exactly as the platform reported them."""

    __tablename__ = "social_metrics"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    post_id: Mapped[str] = mapped_column(String(36), ForeignKey("social_posts.id", ondelete="CASCADE"), index=True)
    values: Mapped[str] = mapped_column(Text, default="{}")
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class SocialLead(Base):
    """A business enquiry that came from social media (entered by you, or saved from a comment/message)."""

    __tablename__ = "social_leads"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(160), default="")
    contact: Mapped[str] = mapped_column(String(320), default="")
    company: Mapped[str] = mapped_column(String(160), default="")
    platform: Mapped[str] = mapped_column(String(20), default="")
    source_post_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("social_posts.id", ondelete="SET NULL"), nullable=True, index=True)
    message: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="new", index=True)  # new|contacted|qualified|won|lost|archived
    sensitive: Mapped[bool] = mapped_column(Boolean, default=False)  # needs a human (pricing, complaints, legal)
    notes: Mapped[str] = mapped_column(Text, default="")
    reply_draft: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class SocialActivity(Base):
    """Activity log of the social studio: generation, approvals, publishing attempts, verification, errors."""

    __tablename__ = "social_activity"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    post_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    account_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    level: Mapped[str] = mapped_column(String(8), default="info")  # info | warn | error
    event: Mapped[str] = mapped_column(String(60))
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class SocialSandboxPost(Base):
    """Posts sent to the Sandbox test platform. Nothing leaves the app; it exercises the full pipeline."""

    __tablename__ = "social_sandbox_posts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    account_id: Mapped[str] = mapped_column(String(36), index=True)
    text: Mapped[str] = mapped_column(Text, default="")
    media_count: Mapped[int] = mapped_column(Integer, default=0)
    likes: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ============================================================ travel & bookings
class TravelSettings(Base):
    """Booking permission level, spending limits and travel preferences (one row per workspace)."""

    __tablename__ = "travel_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    permission: Mapped[str] = mapped_column(String(16), default="confirm")  # search_only | confirm | preauthorized
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    per_booking_limit: Mapped[float] = mapped_column(Float, default=0)  # 0 = no preauthorized purchases
    monthly_limit: Mapped[float] = mapped_column(Float, default=0)
    preauthorized_providers: Mapped[str] = mapped_column(Text, default="[]")
    preauthorized_categories: Mapped[str] = mapped_column(Text, default="[]")
    preferences: Mapped[str] = mapped_column(Text, default="{}")  # home city, class, diet, hotel needs...
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class TravelTraveler(Base):
    """A traveller profile entered by the user. Identity details are encrypted at rest; never invented."""

    __tablename__ = "travel_travelers"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    label: Mapped[str] = mapped_column(String(120), default="")  # e.g. "Me", "Mother" (shown in lists)
    details: Mapped[str] = mapped_column(Text, default="")  # encrypted JSON: names, birth date, gender, email, phone
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class TravelSearch(Base):
    """A search and its results exactly as the providers returned them (with source and time)."""

    __tablename__ = "travel_searches"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    category: Mapped[str] = mapped_column(String(16), index=True)
    query: Mapped[str] = mapped_column(Text, default="{}")
    results: Mapped[str] = mapped_column(Text, default="[]")
    raw_ref: Mapped[str] = mapped_column(Text, default="{}")  # provider ids needed to book (offer request, passengers)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class TravelBooking(Base):
    """A booking, order or reservation: made through an API, or recorded by the user after booking elsewhere."""

    __tablename__ = "travel_bookings"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    category: Mapped[str] = mapped_column(String(16), index=True)
    provider: Mapped[str] = mapped_column(String(40), index=True)
    source: Mapped[str] = mapped_column(String(8), default="api")  # api | manual
    title: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True)
    reference: Mapped[str] = mapped_column(String(120), default="", index=True)  # PNR / order id shown to people
    provider_booking_id: Mapped[str] = mapped_column(String(120), default="", index=True)
    offer_id: Mapped[str] = mapped_column(String(120), default="")
    search_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(64), unique=True, index=True,
                                                 default=lambda: uuid.uuid4().hex)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    amount: Mapped[float] = mapped_column(Float, default=0)
    breakdown: Mapped[str] = mapped_column(Text, default="{}")
    details: Mapped[str] = mapped_column(Text, default="{}")  # route, dates, items, berth status, policies
    traveler_ids: Mapped[str] = mapped_column(Text, default="[]")
    start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payment_status: Mapped[str] = mapped_column(String(20), default="not_paid")  # not_paid|paid|failed|unknown
    refund_status: Mapped[str] = mapped_column(String(20), default="")  # "" | pending | refunded
    refund_amount: Mapped[float] = mapped_column(Float, default=0)
    verification: Mapped[str] = mapped_column(Text, default="{}")
    approved_by: Mapped[str] = mapped_column(String(120), default="")
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class TravelComparison(Base):
    """A saved price comparison: options with every charge, ranked by final payable cost and value."""

    __tablename__ = "travel_comparisons"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(200), default="")
    category: Mapped[str] = mapped_column(String(16), default="other")
    options: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class TravelExpense(Base):
    """An expense: added automatically from a confirmed booking, or entered by hand."""

    __tablename__ = "travel_expenses"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    booking_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    category: Mapped[str] = mapped_column(String(16), default="other")
    description: Mapped[str] = mapped_column(String(200), default="")
    amount: Mapped[float] = mapped_column(Float, default=0)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    spent_on: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class TravelItinerary(Base):
    """A trip plan with day-by-day schedule and budget / standard / premium cost estimates."""

    __tablename__ = "travel_itineraries"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(200), default="")
    origin: Mapped[str] = mapped_column(String(120), default="")
    destination: Mapped[str] = mapped_column(String(120), default="")
    start_date: Mapped[str] = mapped_column(String(10), default="")
    end_date: Mapped[str] = mapped_column(String(10), default="")
    travelers: Mapped[int] = mapped_column(Integer, default=1)
    plan: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class TravelEvent(Base):
    """Activity log: searches, approvals, booking attempts, verification, cancellations, refunds, errors."""

    __tablename__ = "travel_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    booking_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    level: Mapped[str] = mapped_column(String(8), default="info")
    event: Mapped[str] = mapped_column(String(60))
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ============================================================ command & control center
class SystemState(Base):
    """Small persistent key/value state for the whole installation (e.g. the emergency stop switch)."""

    __tablename__ = "system_state"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[str] = mapped_column(Text, default="")
    updated_by: Mapped[str] = mapped_column(String(320), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class ControlSettings(Base):
    """Per-user operational limits and voice preferences for the command center."""

    __tablename__ = "control_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    max_active_jobs: Mapped[int] = mapped_column(Integer, default=20)  # queued + paused + running
    daily_job_limit: Mapped[int] = mapped_column(Integer, default=100)
    wake_word: Mapped[str] = mapped_column(String(40), default="jarvis")
    voice_lang: Mapped[str] = mapped_column(String(10), default="en-IN")
    speak_replies: Mapped[bool] = mapped_column(Boolean, default=True)
    hands_free: Mapped[bool] = mapped_column(Boolean, default=False)
    speech_rate: Mapped[float] = mapped_column(Float, default=1.0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CustomAgent(Base):
    """An agent created in the Control Center: a role prompt plus a subset of existing tools.
    It runs inside the same orchestrator, safety rules and approval gates as the built-in agents."""

    __tablename__ = "custom_agents"
    id: Mapped[str] = mapped_column(String(50), primary_key=True)  # custom-<slug>
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(200), default="")
    prompt: Mapped[str] = mapped_column(Text, default="")
    tools: Mapped[str] = mapped_column(Text, default="[]")
    keywords: Mapped[str] = mapped_column(Text, default="[]")
    created_by: Mapped[str] = mapped_column(String(320), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ============================================================ cyber command (authorized security testing)
class CyberTarget(Base):
    """An authorized scope: the hosts a user may test. Nothing outside `hosts` is ever contacted.
    status: pending_verification | pending_approval | approved | revoked."""

    __tablename__ = "cyber_targets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120))
    owner: Mapped[str] = mapped_column(String(160), default="")  # the person / organisation that owns the target
    kind: Mapped[str] = mapped_column(String(12), default="public")  # loopback | private | public
    hosts: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of hostnames / IPs / CIDRs
    status: Mapped[str] = mapped_column(String(24), default="pending_verification", index=True)
    verify_token: Mapped[str] = mapped_column(String(64), default="")
    verified_by: Mapped[str] = mapped_column(String(40), default="")  # loopback | http_file | admin_approval
    attestation: Mapped[str] = mapped_column(Text, default="")  # the user's written statement of authorization
    approved_by: Mapped[str] = mapped_column(String(320), default="")
    max_intensity: Mapped[str] = mapped_column(String(10), default="normal")  # light | normal | deep
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CyberAssessment(Base):
    """One run of an assessment against an approved target (or a local analysis with no target).
    status: queued | running | paused | completed | failed | cancelled | stopped."""

    __tablename__ = "cyber_assessments"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    target_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    kind: Mapped[str] = mapped_column(String(30))
    title: Mapped[str] = mapped_column(String(200), default="")
    host: Mapped[str] = mapped_column(String(255), default="")
    params: Mapped[str] = mapped_column(Text, default="{}")
    intensity: Mapped[str] = mapped_column(String(10), default="normal")
    time_limit: Mapped[int] = mapped_column(Integer, default=300)  # seconds
    status: Mapped[str] = mapped_column(String(12), default="queued", index=True)
    progress: Mapped[float] = mapped_column(Float, default=0.0)
    step: Mapped[str] = mapped_column(String(200), default="")
    steps: Mapped[str] = mapped_column(Text, default="[]")  # [{name, status, detail}]
    log: Mapped[str] = mapped_column(Text, default="[]")  # [{t, level, msg}]
    tools_used: Mapped[str] = mapped_column(Text, default="[]")
    risk_score: Mapped[float] = mapped_column(Float, default=0.0)
    error: Mapped[str] = mapped_column(Text, default="")
    retest_of: Mapped[str | None] = mapped_column(String(36), nullable=True)
    agent: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CyberFinding(Base):
    """A finding with the evidence that produced it and a confidence level. severity: critical|high|medium|low|info."""

    __tablename__ = "cyber_findings"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    assessment_id: Mapped[str] = mapped_column(String(36), index=True)
    host: Mapped[str] = mapped_column(String(255), default="")
    check: Mapped[str] = mapped_column(String(60))
    title: Mapped[str] = mapped_column(String(240))
    severity: Mapped[str] = mapped_column(String(10), index=True)
    confidence: Mapped[str] = mapped_column(String(10), default="high")  # high | medium | low
    category: Mapped[str] = mapped_column(String(40), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    evidence: Mapped[str] = mapped_column(Text, default="")
    impact: Mapped[str] = mapped_column(Text, default="")
    remediation: Mapped[str] = mapped_column(Text, default="")
    reproduce: Mapped[str] = mapped_column(Text, default="")
    attack: Mapped[str] = mapped_column(String(120), default="")  # MITRE ATT&CK technique ids, comma separated
    cves: Mapped[str] = mapped_column(String(400), default="")  # linked CVE ids, comma separated
    status: Mapped[str] = mapped_column(String(14), default="open")  # open | accepted | fixed | false_positive
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CyberEvent(Base):
    """Security activity timeline: scope changes, scans, findings, emergency stops, monitor alerts."""

    __tablename__ = "cyber_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    level: Mapped[str] = mapped_column(String(10), default="info")  # critical|high|medium|low|info
    event: Mapped[str] = mapped_column(String(60))
    detail: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CyberProgress(Base):
    """Academy progress: completed lessons and solved CTF challenges."""

    __tablename__ = "cyber_progress"
    __table_args__ = (UniqueConstraint("user_id", "item"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    item: Mapped[str] = mapped_column(String(60))  # lesson:<id> | ctf:<id>
    points: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CyberDevice(Base):
    """An enrolled device. Enrollment needs the owner to run the visible Autopilot agent with a one-time token
    (or, for the API server itself, an explicit "enroll this server"). The agent only REPORTS inventory and
    health; the server never sends it commands."""

    __tablename__ = "cyber_devices"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(20), default="computer")  # computer|server|vm|network|iot|mobile
    owner: Mapped[str] = mapped_column(String(160), default="")
    consent: Mapped[str] = mapped_column(Text, default="")  # who consented, when, to what
    status: Mapped[str] = mapped_column(String(12), default="pending", index=True)  # pending|enrolled|revoked
    token_hash: Mapped[str] = mapped_column(String(64), default="", index=True)
    source: Mapped[str] = mapped_column(String(12), default="agent")  # agent | server
    hostname: Mapped[str] = mapped_column(String(255), default="")
    os: Mapped[str] = mapped_column(String(120), default="")
    ip: Mapped[str] = mapped_column(String(64), default="")
    mac: Mapped[str] = mapped_column(String(40), default="")
    agent_version: Mapped[str] = mapped_column(String(20), default="")
    interval: Mapped[int] = mapped_column(Integer, default=60)
    telemetry: Mapped[str] = mapped_column(Text, default="{}")  # latest report
    history: Mapped[str] = mapped_column(Text, default="[]")  # [{t, cpu, mem, disk}] last 120 samples
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CyberIncident(Base):
    """Incident lifecycle: detect -> analyse -> contain -> respond -> recover -> closed."""

    __tablename__ = "cyber_incidents"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(200))
    severity: Mapped[str] = mapped_column(String(10), default="medium")
    stage: Mapped[str] = mapped_column(String(10), default="detect", index=True)
    playbook: Mapped[str] = mapped_column(String(30), default="generic")
    checklist: Mapped[str] = mapped_column(Text, default="[]")  # [{stage, text, done}]
    timeline: Mapped[str] = mapped_column(Text, default="[]")  # [{t, actor, kind, text}]
    finding_ids: Mapped[str] = mapped_column(Text, default="[]")
    assignee: Mapped[str] = mapped_column(String(160), default="")
    summary: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CyberCve(Base):
    """Cache of CVE records fetched from the NVD API (refreshed after a week)."""

    __tablename__ = "cyber_cves"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)  # CVE-YYYY-NNNN
    data: Mapped[str] = mapped_column(Text, default="{}")
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ============================================================ JARVIS (local-first assistant)
class JarvisSettings(Base):
    """Per-user JARVIS preferences: persona, engine routing policy, voice and the daily briefing."""

    __tablename__ = "jarvis_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    persona: Mapped[str] = mapped_column(String(40), default="JARVIS")
    # cloud_first (default: fastest, best answers; local engine as backup) | local_first | local_only | cloud_only
    # | redacted (cloud first, passwords and keys removed before a message leaves this computer)
    policy: Mapped[str] = mapped_column(String(16), default="cloud_first")
    local_model: Mapped[str] = mapped_column(String(120), default="")  # "" = first installed Ollama model
    learn_routing: Mapped[bool] = mapped_column(Boolean, default=True)
    location: Mapped[str] = mapped_column(String(120), default="")  # for weather in the briefing
    news_topic: Mapped[str] = mapped_column(String(120), default="")
    digest_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    digest_time: Mapped[str] = mapped_column(String(5), default="08:00")  # HH:MM in the user's timezone
    tz_offset_min: Mapped[int] = mapped_column(Integer, default=330)  # minutes east of UTC (IST default)
    last_digest: Mapped[str] = mapped_column(String(10), default="")  # date the scheduled digest last ran
    smart_routing: Mapped[bool] = mapped_column(Boolean, default=True)  # complex questions -> stronger cloud model
    voice_prefs: Mapped[str] = mapped_column(Text, default="{}")  # JSON: persona, language, volume, boost, ...
    vision_prefs: Mapped[str] = mapped_column(Text, default="{}")  # JSON: JARVIS EYES detectors, gestures, alerts
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class JarvisSkill(Base):
    """An agentskills.io-style skill (SKILL.md): instructions JARVIS applies when relevant. Never executes code."""

    __tablename__ = "jarvis_skills"
    __table_args__ = (UniqueConstraint("user_id", "name"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(500), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(500), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    uses: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class JarvisTrace(Base):
    """One JARVIS interaction with routing telemetry and the user's feedback (the learning loop's data)."""

    __tablename__ = "jarvis_traces"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    query: Mapped[str] = mapped_column(Text, default="")
    reply: Mapped[str] = mapped_column(Text, default="")
    intent: Mapped[str] = mapped_column(String(30), default="chat")
    category: Mapped[str] = mapped_column(String(30), default="general")
    engine: Mapped[str] = mapped_column(String(10), default="none")  # local | cloud | builtin | none
    model: Mapped[str] = mapped_column(String(120), default="")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    skills: Mapped[str] = mapped_column(String(300), default="")
    routed_by: Mapped[str] = mapped_column(String(60), default="")  # why this engine was chosen
    feedback: Mapped[int] = mapped_column(Integer, default=0)  # -1 | 0 | 1
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class JarvisReport(Base):
    """A finished deep-research report, kept so it can be opened again."""

    __tablename__ = "jarvis_reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    question: Mapped[str] = mapped_column(String(500), default="")
    depth: Mapped[str] = mapped_column(String(10), default="standard")  # quick | standard | deep
    data: Mapped[str] = mapped_column(Text, default="{}")  # what research.run() returned
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AltronSettings(Base):
    """ALTRON's own voice and switches (JARVIS keeps its own in JarvisSettings)."""

    __tablename__ = "altron_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    voice_prefs: Mapped[str] = mapped_column(Text, default="{}")
    paused: Mapped[bool] = mapped_column(Boolean, default=False)  # switched off: it answers and does nothing
    keep_history: Mapped[bool] = mapped_column(Boolean, default=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class AltronChat(Base):
    __tablename__ = "altron_chats"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AltronTurn(Base):
    """One question and its answer in an ALTRON conversation."""

    __tablename__ = "altron_turns"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    chat_id: Mapped[str] = mapped_column(String(36), ForeignKey("altron_chats.id", ondelete="CASCADE"), index=True)
    question: Mapped[str] = mapped_column(Text, default="")
    reply: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AltronMemory(Base):
    """What ALTRON was asked to remember. Same shape as Memory, kept apart from it."""

    __tablename__ = "altron_memories"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(20), default="fact")  # preference | instruction | fact
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AltronLog(Base):
    """ALTRON's execution log: what it answered, did, asked and refused."""

    __tablename__ = "altron_log"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(12), default="answer")
    title: Mapped[str] = mapped_column(String(300), default="")
    detail: Mapped[str] = mapped_column(Text, default="")
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class JarvisMonitor(Base):
    """A watcher (OpenJarvis 'monitor operative'): checks a public URL on a schedule and remembers its state."""

    __tablename__ = "jarvis_monitors"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120))
    url: Mapped[str] = mapped_column(String(1000))
    kind: Mapped[str] = mapped_column(String(10), default="change")  # change | keyword | uptime
    keyword: Mapped[str] = mapped_column(String(200), default="")
    interval_min: Mapped[int] = mapped_column(Integer, default=60)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_hash: Mapped[str] = mapped_column(String(64), default="")
    last_status: Mapped[str] = mapped_column(String(200), default="")
    last_checked: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_changed: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    history: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ----------------------------------------------------------- multi-agent control center
class FleetAgentState(Base):
    """Operator settings for one of the 27 control-center agents (shared, admin-managed).

    state: active | paused | stopped. level: standard | restricted (every non-read tool needs approval) |
    read_only (only read tools). cleared_at: failures before this moment no longer mark the agent as failed."""

    __tablename__ = "fleet_agents"
    agent_id: Mapped[str] = mapped_column(String(40), primary_key=True)
    state: Mapped[str] = mapped_column(String(12), default="active")
    level: Mapped[str] = mapped_column(String(12), default="standard")
    model: Mapped[str] = mapped_column(String(120), default="")  # "" = server default model
    note: Mapped[str] = mapped_column(String(300), default="")
    cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by: Mapped[str] = mapped_column(String(120), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class FleetPermission(Base):
    """A per-tool permission override for a control-center agent.

    access: grant (adds a tool outside the role, always temporary) | approval (every call needs approval) |
    deny (tool revoked) | preapproved (approval skipped until expiry; never for locked tools)."""

    __tablename__ = "fleet_permissions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    agent_id: Mapped[str] = mapped_column(String(40), index=True)
    tool: Mapped[str] = mapped_column(String(100))
    access: Mapped[str] = mapped_column(String(12))
    reason: Mapped[str] = mapped_column(String(300), default="")
    granted_by: Mapped[str] = mapped_column(String(120), default="")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_by: Mapped[str] = mapped_column(String(120), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class Note(Base):
    """A personal note written on the home page (Productivity widgets)."""

    __tablename__ = "notes"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    text: Mapped[str] = mapped_column(Text, default="")
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ----------------------------------------------------------------- AI Autopilot (project builder)
class AutopilotProject(Base):
    """A software project the Autopilot plans, writes, tests and fixes. Files live in the owner's workspace under
    projects/<folder>; plan, questions and settings are JSON."""

    __tablename__ = "ap_projects"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    requirement: Mapped[str] = mapped_column(Text, default="")
    category: Mapped[str] = mapped_column(String(40), default="")
    stack: Mapped[str] = mapped_column(String(40), default="")
    folder: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(24), default="draft", index=True)
    phase: Mapped[str] = mapped_column(String(24), default="")
    progress: Mapped[int] = mapped_column(Integer, default=0)
    current_agent: Mapped[str] = mapped_column(String(60), default="")
    current_task: Mapped[str] = mapped_column(String(300), default="")
    verified: Mapped[str] = mapped_column(String(300), default="")
    questions: Mapped[str] = mapped_column(Text, default="[]")
    plan: Mapped[str] = mapped_column(Text, default="{}")
    settings: Mapped[str] = mapped_column(Text, default="{}")
    archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    cost: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AutopilotRun(Base):
    """One build / test / command / AI edit on a project, with its captured log and outcome."""

    __tablename__ = "ap_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("ap_projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(20), default="autopilot")
    status: Mapped[str] = mapped_column(String(20), default="running")
    title: Mapped[str] = mapped_column(String(300), default="")
    log: Mapped[str] = mapped_column(Text, default="")
    result: Mapped[str] = mapped_column(Text, default="{}")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AutopilotEvent(Base):
    """Timeline entry: which agent did what (step, file written, test result, error, model call)."""

    __tablename__ = "ap_events"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("ap_projects.id", ondelete="CASCADE"), index=True)
    agent: Mapped[str] = mapped_column(String(60), default="")
    kind: Mapped[str] = mapped_column(String(20), default="info")
    message: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AutopilotCheckpoint(Base):
    """A restorable snapshot (ZIP outside the user's workspace) of a project's files."""

    __tablename__ = "ap_checkpoints"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("ap_projects.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(200), default="")
    file_count: Mapped[int] = mapped_column(Integer, default=0)
    size: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class AutopilotModelCall(Base):
    """Telemetry for the model router: which model served which task, latency, tokens, cost, errors."""

    __tablename__ = "ap_model_calls"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    project_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    task: Mapped[str] = mapped_column(String(30), default="")
    model: Mapped[str] = mapped_column(String(200), default="")
    ok: Mapped[bool] = mapped_column(Boolean, default=True)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    cost: Mapped[float] = mapped_column(Float, default=0.0)
    error: Mapped[str] = mapped_column(String(500), default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class AutopilotPrefs(Base):
    """Per-user model routing overrides: {task: model id} ("" = automatic)."""

    __tablename__ = "ap_prefs"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    routes: Mapped[str] = mapped_column(Text, default="{}")


# ----------------------------------------------------------------- my public profile (portfolio + social sync)
class OwnerProfile(Base):
    """The user's own public profile, gathered from their portfolio site, GitHub and LeetCode and refreshed daily.

    `data` is the latest snapshot ({site, github, leetcode, socials, ...}); `changes` is a JSON list of what changed
    between refreshes (newest first). LinkedIn / Instagram are links only: they cannot be read without signing in."""

    __tablename__ = "owner_profiles"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    site_url: Mapped[str] = mapped_column(String(500), default="")
    github_user: Mapped[str] = mapped_column(String(80), default="")  # "" = detect from the site's links
    leetcode_user: Mapped[str] = mapped_column(String(80), default="")
    daily: Mapped[bool] = mapped_column(Boolean, default=True)
    share_with_jarvis: Mapped[bool] = mapped_column(Boolean, default=True)
    data: Mapped[str] = mapped_column(Text, default="{}")
    changes: Mapped[str] = mapped_column(Text, default="[]")
    status: Mapped[str] = mapped_column(String(500), default="")  # per-source result of the last refresh
    last_synced: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ----------------------------------------------------------------- JARVIS PC Intelligence history
class PcSample(Base):
    """One measurement of this PC (taken every minute by jarvis.pcinfo.Sampler, kept 7 days) for the trend charts.
    Only recorded when the backend runs on the user's own computer, never on a hosted server."""

    __tablename__ = "pc_samples"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    cpu: Mapped[float] = mapped_column(Float, default=0)
    mem: Mapped[float] = mapped_column(Float, default=0)
    disk: Mapped[float | None] = mapped_column(Float, nullable=True)
    gpu: Mapped[float | None] = mapped_column(Float, nullable=True)
    rx_kbps: Mapped[float | None] = mapped_column(Float, nullable=True)
    tx_kbps: Mapped[float | None] = mapped_column(Float, nullable=True)
    battery: Mapped[float | None] = mapped_column(Float, nullable=True)
    top_app: Mapped[str] = mapped_column(String(120), default="")


# ----------------------------------------------------------------- Creator Studio (YouTube / Instagram)
class CreatorProfile(Base):
    """What the user's channel is about, used to find and score content opportunities (one row per user)."""

    __tablename__ = "creator_profiles"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    niche: Mapped[str] = mapped_column(String(200), default="")
    audience: Mapped[str] = mapped_column(String(500), default="")
    pillars: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of content pillars
    channel_url: Mapped[str] = mapped_column(String(300), default="")
    language: Mapped[str] = mapped_column(String(10), default="en")
    region: Mapped[str] = mapped_column(String(4), default="IN")
    tone: Mapped[str] = mapped_column(String(200), default="")
    address_as: Mapped[str] = mapped_column(String(40), default="Sir")
    voice: Mapped[str] = mapped_column(String(30), default="professional")
    instagram_niche: Mapped[str] = mapped_column(String(300), default="")
    brand_style: Mapped[str] = mapped_column(String(300), default="")
    daily: Mapped[bool] = mapped_column(Boolean, default=True)
    last_report_day: Mapped[str] = mapped_column(String(10), default="")
    # guided setup (creator/policy.py): the agency brief and the publishing policy
    brand_name: Mapped[str] = mapped_column(String(120), default="")
    platforms: Mapped[str] = mapped_column(Text, default="[]")  # JSON list: youtube, instagram, facebook, ...
    content_types: Mapped[str] = mapped_column(Text, default="[]")  # JSON list: long, shorts, reels, ...
    visual_style: Mapped[str] = mapped_column(String(20), default="both")  # generated | footage | both
    cadence: Mapped[int] = mapped_column(Integer, default=3)  # pieces of content per week
    budget: Mapped[str] = mapped_column(String(40), default="")
    publish_mode: Mapped[str] = mapped_column(String(16), default="approve_each")  # approve_each | policy
    policy: Mapped[str] = mapped_column(Text, default="{}")  # JSON limits, set and confirmed by the owner
    setup_done: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CreatorReport(Base):
    """One opportunity scan: the ranked topics with every criterion, and the spoken-style report text."""

    __tablename__ = "creator_reports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    niche: Mapped[str] = mapped_column(String(200), default="")
    opportunities: Mapped[str] = mapped_column(Text, default="[]")
    text: Mapped[str] = mapped_column(Text, default="")
    notes: Mapped[str] = mapped_column(Text, default="[]")
    signals: Mapped[str] = mapped_column(Text, default="{}")  # which sources answered
    origin: Mapped[str] = mapped_column(String(12), default="manual")  # manual | daily
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CreatorPackage(Base):
    """A complete content package for one topic. Approving it creates social drafts; it never publishes."""

    __tablename__ = "creator_packages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    topic: Mapped[str] = mapped_column(String(200), default="")
    opportunity: Mapped[str] = mapped_column(Text, default="{}")
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)  # draft | approved
    content: Mapped[str] = mapped_column(Text, default="{}")
    sources: Mapped[str] = mapped_column(Text, default="[]")
    checks: Mapped[str] = mapped_column(Text, default="{}")
    model: Mapped[str] = mapped_column(String(120), default="")
    voice_file: Mapped[str] = mapped_column(String(120), default="")
    subtitles: Mapped[str] = mapped_column(Text, default="")
    voice_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    thumbnail_media_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("social_media.id", ondelete="SET NULL"), nullable=True)
    post_ids: Mapped[str] = mapped_column(Text, default="[]")
    # orchestrated pipeline (creator/pipeline.py): understanding -> researching -> planning -> generating ->
    # editing -> producing -> validating -> waiting_for_approval | needs_revision -> approved | rejected
    language: Mapped[str] = mapped_column(String(10), default="en")  # en | hi | hinglish
    full: Mapped[bool] = mapped_column(Boolean, default=False)  # also produce voice, thumbnail and videos
    instructions: Mapped[str] = mapped_column(Text, default="")
    stage: Mapped[str] = mapped_column(String(24), default="waiting_for_approval", index=True)
    stage_log: Mapped[str] = mapped_column(Text, default="[]")
    error: Mapped[str] = mapped_column(Text, default="")
    resume_from: Mapped[str] = mapped_column(String(24), default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    quality: Mapped[str] = mapped_column(Text, default="{}")
    videos: Mapped[str] = mapped_column(Text, default="{}")  # {"long": {...}, "short": {...}}
    short_voice_file: Mapped[str] = mapped_column(String(120), default="")
    short_subtitles: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CreatorApproval(Base):
    """One approval decision, tied to an exact content version (hash) and its platforms. Editing approved content
    supersedes the approval, so changed content always needs a new one."""

    __tablename__ = "creator_approvals"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    package_id: Mapped[str] = mapped_column(String(36), ForeignKey("creator_packages.id", ondelete="CASCADE"),
                                            index=True)
    user_id: Mapped[str | None] = _owner()
    version: Mapped[int] = mapped_column(Integer, default=1)
    content_hash: Mapped[str] = mapped_column(String(64), default="")
    platforms: Mapped[str] = mapped_column(Text, default="[]")
    decision: Mapped[str] = mapped_column(String(12), default="approved")  # approved | rejected | superseded
    reason: Mapped[str] = mapped_column(Text, default="")
    post_ids: Mapped[str] = mapped_column(Text, default="[]")
    actor: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ----------------------------------------------------------------- NEXORA AI video editor
class NexoraProject(Base):
    """A user's NEXORA creative project and versioned editable timeline."""

    __tablename__ = "nexora_projects"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(120), default="Untitled project")
    aspect_ratio: Mapped[str] = mapped_column(String(8), default="16:9")
    timeline: Mapped[str] = mapped_column(Text, default='{"version":1,"fps":30,"tracks":[]}')
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class NexoraAsset(Base):
    """An uploaded, probed source file owned by one project and one user."""

    __tablename__ = "nexora_assets"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("nexora_projects.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    original_name: Mapped[str] = mapped_column(String(255), default="")
    storage_name: Mapped[str] = mapped_column(String(80), unique=True)
    mime_type: Mapped[str] = mapped_column(String(120), default="application/octet-stream")
    kind: Mapped[str] = mapped_column(String(10), default="video")  # video | audio
    size_bytes: Mapped[int] = mapped_column(Integer)
    duration_seconds: Mapped[float] = mapped_column(Float, default=0)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ----------------------------------------------------------------- CRM (WhatsApp inbox, deals, tasks, recommendations)
class CrmSettings(Base):
    """Per-workspace CRM automation rules: how the AI may answer WhatsApp, business hours, SLAs, follow-ups."""

    __tablename__ = "crm_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    auto_reply: Mapped[str] = mapped_column(String(10), default="draft")  # off | draft | auto
    min_confidence: Mapped[float] = mapped_column(Float, default=0.75)
    greeting: Mapped[str] = mapped_column(Text, default="")
    away_message: Mapped[str] = mapped_column(Text, default="")
    business_hours: Mapped[str] = mapped_column(Text, default="{}")  # {"days": [0..6], "start": "09:30", "end": ...}
    utc_offset_minutes: Mapped[int] = mapped_column(Integer, default=330)
    sla_hours: Mapped[str] = mapped_column(Text, default="{}")  # {"critical": 1, "high": 4, ...}
    follow_up_hours: Mapped[int] = mapped_column(Integer, default=24)  # no reply from a lead -> follow-up task
    wa_phone_number_id: Mapped[str] = mapped_column(String(40), default="", index=True)  # inbound routing claim
    last_summary_day: Mapped[str] = mapped_column(String(10), default="")
    automation_paused: Mapped[bool] = mapped_column(Boolean, default=False)  # "stop automatic replies"
    paused_by: Mapped[str] = mapped_column(String(160), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CrmConversation(Base):
    """One customer thread on one channel. `mode` says whether the AI or a person is handling it."""

    __tablename__ = "crm_conversations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("support_customers.id",
                                                                           ondelete="SET NULL"), index=True,
                                                    nullable=True)
    channel: Mapped[str] = mapped_column(String(12), default="whatsapp")  # whatsapp | sandbox
    contact: Mapped[str] = mapped_column(String(32), default="", index=True)  # E.164 phone
    status: Mapped[str] = mapped_column(String(10), default="open", index=True)  # open | pending | closed
    mode: Mapped[str] = mapped_column(String(8), default="ai")  # ai | human
    assignee: Mapped[str] = mapped_column(String(160), default="")
    intent: Mapped[str] = mapped_column(String(30), default="")
    sentiment: Mapped[str] = mapped_column(String(12), default="neutral")
    priority: Mapped[str] = mapped_column(String(10), default="medium")
    unread: Mapped[int] = mapped_column(Integer, default=0)
    last_inbound_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_message_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    away_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CrmMessage(Base):
    """A message in a conversation. AI suggestions wait as drafts until approved (or auto-sent under the rules)."""

    __tablename__ = "crm_messages"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    conversation_id: Mapped[str] = mapped_column(String(36), ForeignKey("crm_conversations.id", ondelete="CASCADE"),
                                                 index=True)
    user_id: Mapped[str | None] = _owner()
    direction: Mapped[str] = mapped_column(String(4), default="in")  # in | out | note
    kind: Mapped[str] = mapped_column(String(12), default="text")  # text | image | document | audio | template
    body: Mapped[str] = mapped_column(Text, default="")
    media: Mapped[str] = mapped_column(Text, default="{}")
    # received | draft | sending | sent | delivered | read | failed | sandbox | discarded
    status: Mapped[str] = mapped_column(String(12), default="received", index=True)
    provider_message_id: Mapped[str] = mapped_column(String(160), default="", index=True)
    author: Mapped[str] = mapped_column(String(160), default="customer")  # customer | ai | person's name
    ai: Mapped[str] = mapped_column(Text, default="{}")  # {"intent", "confidence", "sources", "reasons"}
    error: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CrmDeal(Base):
    """A sales opportunity on the Kanban pipeline. Forecasts use only the values entered here."""

    __tablename__ = "crm_deals"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    lead_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    title: Mapped[str] = mapped_column(String(200), default="")
    value: Mapped[float] = mapped_column(Float, default=0.0)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    stage: Mapped[str] = mapped_column(String(14), default="new", index=True)
    probability: Mapped[int | None] = mapped_column(Integer, nullable=True)  # override of the stage default
    expected_close: Mapped[str] = mapped_column(String(10), default="")  # YYYY-MM-DD
    owner: Mapped[str] = mapped_column(String(160), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    lost_reason: Mapped[str] = mapped_column(String(300), default="")
    position: Mapped[int] = mapped_column(Integer, default=0)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CrmTask(Base):
    """A follow-up, callback or to-do linked to a customer, lead, deal or ticket."""

    __tablename__ = "crm_tasks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(300), default="")
    kind: Mapped[str] = mapped_column(String(12), default="task")  # task | follow_up | callback | meeting
    due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True, nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="open", index=True)  # open | done | cancelled
    priority: Mapped[str] = mapped_column(String(10), default="medium")
    customer_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    lead_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    deal_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    issue_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    assignee: Mapped[str] = mapped_column(String(160), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    origin: Mapped[str] = mapped_column(String(20), default="manual")  # manual | automation | voice | ai
    dedupe_key: Mapped[str] = mapped_column(String(120), default="", index=True)
    reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CrmRecommendation(Base):
    """A recommendation shown to the team, with its reason and the person's verdict (used to measure precision)."""

    __tablename__ = "crm_recommendations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    kind: Mapped[str] = mapped_column(String(14), default="product")  # product | action | timing
    item: Mapped[str] = mapped_column(String(200), default="")
    reason: Mapped[str] = mapped_column(Text, default="")
    strength: Mapped[float] = mapped_column(Float, default=0.0)  # match strength 0..1, not a probability
    status: Mapped[str] = mapped_column(String(10), default="open", index=True)  # open | accepted | dismissed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CrmCommandLog(Base):
    """Every voice / text CRM command: what was asked, what happened, and how to undo it (when possible)."""

    __tablename__ = "crm_command_logs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    text: Mapped[str] = mapped_column(String(500), default="")
    intent: Mapped[str] = mapped_column(String(40), default="")
    reply: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(12), default="done")  # done | preview | failed | undone | info
    undo: Mapped[str] = mapped_column(Text, default="{}")  # {"kind": ..., "id": ...} when reversible
    context: Mapped[str] = mapped_column(Text, default="{}")  # {"customer_id": ...} for "the customer"
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CrmAutomation(Base):
    """A no-code rule: when <trigger> and every <condition> holds, run <actions>. Versioned."""

    __tablename__ = "crm_automations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120), default="")
    trigger: Mapped[str] = mapped_column(String(30), default="message_received", index=True)
    conditions: Mapped[str] = mapped_column(Text, default="[]")  # [{"field", "op", "value"}]
    actions: Mapped[str] = mapped_column(Text, default="[]")  # [{"type", ...params}]
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    version: Mapped[int] = mapped_column(Integer, default=1)
    history: Mapped[str] = mapped_column(Text, default="[]")  # earlier versions
    runs: Mapped[int] = mapped_column(Integer, default=0)
    failures: Mapped[int] = mapped_column(Integer, default=0)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CrmAutomationRun(Base):
    """One execution (or test) of an automation, with the outcome of every action."""

    __tablename__ = "crm_automation_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    automation_id: Mapped[str] = mapped_column(String(36), ForeignKey("crm_automations.id", ondelete="CASCADE"),
                                               index=True)
    user_id: Mapped[str | None] = _owner()
    trigger: Mapped[str] = mapped_column(String(30), default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(10), default="ok")  # ok | partial | failed | skipped | test
    event_key: Mapped[str] = mapped_column(String(120), default="", index=True)  # idempotency per event
    detail: Mapped[str] = mapped_column(Text, default="[]")  # [{"action", "ok", "detail"}]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class CrmCampaign(Base):
    """An approved-template WhatsApp broadcast to opted-in customers in a segment. Sent gradually by the worker."""

    __tablename__ = "crm_campaigns"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120), default="")
    template: Mapped[str] = mapped_column(String(120), default="")
    language: Mapped[str] = mapped_column(String(10), default="en")
    params: Mapped[str] = mapped_column(Text, default="[]")  # may use {name}
    segment: Mapped[str] = mapped_column(Text, default="{}")  # {"tag", "category", "lifecycle", "temperature"}
    status: Mapped[str] = mapped_column(String(10), default="draft", index=True)  # draft|sending|done|stopped
    per_minute: Mapped[int] = mapped_column(Integer, default=20)
    approved_by: Mapped[str] = mapped_column(String(160), default="")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class CrmCampaignRecipient(Base):
    __tablename__ = "crm_campaign_recipients"
    __table_args__ = (UniqueConstraint("campaign_id", "customer_id", name="uq_campaign_customer"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    campaign_id: Mapped[str] = mapped_column(String(36), ForeignKey("crm_campaigns.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str | None] = _owner()
    customer_id: Mapped[str] = mapped_column(String(36), index=True)
    status: Mapped[str] = mapped_column(String(10), default="pending", index=True)  # pending|sent|sandbox|failed|skipped
    message_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    error: Mapped[str] = mapped_column(String(500), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


# ----------------------------------------------------------------- Life OS (My Life: day, goals, health, money, career)
class LifeGoal(Base):
    __tablename__ = "life_goals"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(200), default="")
    area: Mapped[str] = mapped_column(String(20), default="personal")  # personal|career|learning|health|finance
    why: Mapped[str] = mapped_column(Text, default="")
    target_date: Mapped[str] = mapped_column(String(10), default="")  # YYYY-MM-DD
    progress: Mapped[int] = mapped_column(Integer, default=0)  # 0-100, set by you
    status: Mapped[str] = mapped_column(String(10), default="active", index=True)  # active|done|paused
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeHabit(Base):
    __tablename__ = "life_habits"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    title: Mapped[str] = mapped_column(String(160), default="")
    area: Mapped[str] = mapped_column(String(20), default="personal")
    cadence: Mapped[str] = mapped_column(String(10), default="daily")  # daily|weekdays|weekly
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeHabitLog(Base):
    __tablename__ = "life_habit_logs"
    __table_args__ = (UniqueConstraint("habit_id", "day", name="uq_habit_day"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    habit_id: Mapped[str] = mapped_column(String(36), ForeignKey("life_habits.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str | None] = _owner()
    day: Mapped[str] = mapped_column(String(10), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeItem(Base):
    """Personal notes, shopping-list entries and important dates (birthdays, renewals, exams)."""

    __tablename__ = "life_items"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(10), default="note", index=True)  # note|shopping|date
    title: Mapped[str] = mapped_column(String(300), default="")
    body: Mapped[str] = mapped_column(Text, default="")
    date: Mapped[str] = mapped_column(String(10), default="")  # important dates
    yearly: Mapped[bool] = mapped_column(Boolean, default=False)
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeLog(Base):
    """Health & lifestyle measurements you report: water (glasses), exercise/walk (minutes), sleep (hours), steps."""

    __tablename__ = "life_logs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(12), index=True)  # water|exercise|walk|sleep|steps|meal
    amount: Mapped[float] = mapped_column(Float, default=0)
    note: Mapped[str] = mapped_column(String(300), default="")
    day: Mapped[str] = mapped_column(String(10), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeRoutine(Base):
    """A recurring reminder (water, breaks, exercise, sleep, meals) sent as a notification inside active hours."""

    __tablename__ = "life_routines"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(12), default="custom")
    title: Mapped[str] = mapped_column(String(160), default="")
    every_min: Mapped[int] = mapped_column(Integer, default=60)  # 0 = once a day at `start`
    start: Mapped[str] = mapped_column(String(5), default="09:00")
    end: Mapped[str] = mapped_column(String(5), default="21:00")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeTxn(Base):
    """Income or expense you entered. Tracking only: nothing here moves money."""

    __tablename__ = "life_txns"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(8), default="expense", index=True)  # expense|income
    amount: Mapped[float] = mapped_column(Float, default=0)
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    category: Mapped[str] = mapped_column(String(40), default="other", index=True)
    note: Mapped[str] = mapped_column(String(300), default="")
    day: Mapped[str] = mapped_column(String(10), index=True)
    source: Mapped[str] = mapped_column(String(12), default="manual")  # manual|voice|bill
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeBudget(Base):
    __tablename__ = "life_budgets"
    __table_args__ = (UniqueConstraint("user_id", "category", name="uq_budget_category"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    category: Mapped[str] = mapped_column(String(40), default="other")
    monthly_limit: Mapped[float] = mapped_column(Float, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeBill(Base):
    """A bill or subscription to remember. Marking it paid records an expense; JARVIS never pays it."""

    __tablename__ = "life_bills"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120), default="")
    kind: Mapped[str] = mapped_column(String(12), default="bill")  # bill|subscription
    amount: Mapped[float] = mapped_column(Float, default=0)
    category: Mapped[str] = mapped_column(String(40), default="bills")
    cycle: Mapped[str] = mapped_column(String(8), default="monthly")  # weekly|monthly|yearly
    next_due: Mapped[str] = mapped_column(String(10), default="", index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_paid: Mapped[str] = mapped_column(String(10), default="")
    reminded_for: Mapped[str] = mapped_column(String(10), default="")  # due date already reminded
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeSaving(Base):
    __tablename__ = "life_savings"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(120), default="")
    target: Mapped[float] = mapped_column(Float, default=0)
    saved: Mapped[float] = mapped_column(Float, default=0)
    target_date: Mapped[str] = mapped_column(String(10), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeJob(Base):
    """A job application you are tracking (nothing is submitted for you)."""

    __tablename__ = "life_jobs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    company: Mapped[str] = mapped_column(String(160), default="")
    role: Mapped[str] = mapped_column(String(160), default="")
    location: Mapped[str] = mapped_column(String(120), default="")
    link: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(12), default="applied", index=True)
    applied_on: Mapped[str] = mapped_column(String(10), default="")
    next_step: Mapped[str] = mapped_column(String(200), default="")
    next_date: Mapped[str] = mapped_column(String(10), default="", index=True)
    skills: Mapped[str] = mapped_column(Text, default="")  # comma separated, from the job description
    salary: Mapped[str] = mapped_column(String(60), default="")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeLearning(Base):
    """A skill, course or practice project with your current and target level (0-5) and weekly study time."""

    __tablename__ = "life_learning"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    topic: Mapped[str] = mapped_column(String(160), default="")
    kind: Mapped[str] = mapped_column(String(10), default="skill")  # skill|course|project
    level: Mapped[int] = mapped_column(Integer, default=0)
    target_level: Mapped[int] = mapped_column(Integer, default=3)
    weekly_hours: Mapped[float] = mapped_column(Float, default=3)
    status: Mapped[str] = mapped_column(String(10), default="active")  # active|done|paused
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeStudy(Base):
    __tablename__ = "life_study"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    learning_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    topic: Mapped[str] = mapped_column(String(160), default="")
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    day: Mapped[str] = mapped_column(String(10), index=True)
    note: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeReview(Base):
    """A saved briefing or review (morning, night, tomorrow, weekly, monthly) so you can look back."""

    __tablename__ = "life_reviews"
    __table_args__ = (UniqueConstraint("user_id", "kind", "period", name="uq_life_review"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    kind: Mapped[str] = mapped_column(String(10))
    period: Mapped[str] = mapped_column(String(10))  # day, week start or month (YYYY-MM)
    text: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)



class LifeProject(Base):
    """A software or personal project you are building, with progress and the next step."""

    __tablename__ = "life_projects"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(160), default="")
    area: Mapped[str] = mapped_column(String(20), default="work")
    status: Mapped[str] = mapped_column(String(10), default="active")  # idea|active|paused|done
    progress: Mapped[int] = mapped_column(Integer, default=0)
    repo: Mapped[str] = mapped_column(String(300), default="")
    next_step: Mapped[str] = mapped_column(String(200), default="")
    due: Mapped[str] = mapped_column(String(10), default="", index=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeAgentRun(Base):
    """One request handled by the JARVIS orchestrator: which specialist took it, its permission level, every
    lifecycle state it passed through, and (for level 2) the approval bound to the exact action."""

    __tablename__ = "life_agent_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    text: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(10), default="text")  # text|voice
    lang: Mapped[str] = mapped_column(String(10), default="en")  # en|hi|hinglish
    agent: Mapped[str] = mapped_column(String(20), default="personal", index=True)
    level: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(20), default="created", index=True)
    plan: Mapped[str] = mapped_column(Text, default="{}")  # steps + action
    action_hash: Mapped[str] = mapped_column(String(64), default="")
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    states: Mapped[str] = mapped_column(Text, default="[]")
    reply: Mapped[str] = mapped_column(Text, default="")
    result: Mapped[str] = mapped_column(Text, default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class LifeAutomation(Base):
    """A personal automation (morning briefing, nightly review ...): on/off, its time, and what it last did."""

    __tablename__ = "life_automations"
    __table_args__ = (UniqueConstraint("user_id", "key", name="uq_life_automation"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    key: Mapped[str] = mapped_column(String(30))
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    at: Mapped[str] = mapped_column(String(5), default="")  # local HH:MM for daily ones
    state: Mapped[str] = mapped_column(Text, default="{}")
    last_day: Mapped[str] = mapped_column(String(10), default="")
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str] = mapped_column(String(10), default="")
    last_result: Mapped[str] = mapped_column(Text, default="")
    runs: Mapped[int] = mapped_column(Integer, default=0)


class LifeAutomationRun(Base):
    """Audit trail: every time an automation ran (scheduled or a manual test) and what happened."""

    __tablename__ = "life_automation_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    key: Mapped[str] = mapped_column(String(30), index=True)
    trigger: Mapped[str] = mapped_column(String(10), default="schedule")  # schedule|manual
    status: Mapped[str] = mapped_column(String(10), default="ok")  # ok|skipped|failed
    result: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class LifeControl(Base):
    """Your personal JARVIS pause switch: while paused, agents execute nothing and automations don't run."""

    __tablename__ = "life_control"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    paused: Mapped[bool] = mapped_column(Boolean, default=False)
    reason: Mapped[str] = mapped_column(String(200), default="")
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class UltronMacro(Base):
    """A Forge tool: a named list of allow-listed steps (apps, pages, volume, media, lighting, modes). Data only:
    nothing in a macro is code, and every step runs through the same allow-listed executor as the Workspace Matrix."""

    __tablename__ = "ultron_macros"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(60))
    trigger: Mapped[str] = mapped_column(String(120), default="")  # phrase that runs it, e.g. "launch sequence"
    steps: Mapped[str] = mapped_column(Text, default="[]")
    runs: Mapped[int] = mapped_column(Integer, default=0)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class UltronLog(Base):
    """What ULTRON was asked and what it did (commands, modes, macros, gestures): the HUD's activity feed."""

    __tablename__ = "ultron_log"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    source: Mapped[str] = mapped_column(String(10), default="text")  # text|voice|gesture|button
    kind: Mapped[str] = mapped_column(String(20), default="chat")
    text: Mapped[str] = mapped_column(String(500), default="")
    reply: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(10), default="ok")  # ok|failed|blocked|pending
    hud: Mapped[str] = mapped_column(String(12), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


# ============================================================ Jiwa workflows (the desktop app on this PC)
class JiwaFlow(Base):
    """Saved steps for the Jiwa desktop app. `owner` is an email, not a user id: the PC bridge serves people signed in
    to the online site, whose ids do not exist in this PC's database."""

    __tablename__ = "jiwa_flows"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    owner: Mapped[str] = mapped_column(String(320), index=True)
    name: Mapped[str] = mapped_column(String(80))
    steps: Mapped[str] = mapped_column(Text, default="[]")
    inputs: Mapped[str] = mapped_column(Text, default="{}")  # default value of each {{input}}
    trigger: Mapped[str] = mapped_column(String(10), default="manual")  # manual|daily|interval
    interval_minutes: Mapped[int] = mapped_column(Integer, default=60)
    daily_time: Mapped[str] = mapped_column(String(5), default="09:00")  # this PC's local time
    weekdays: Mapped[str] = mapped_column(String(40), default="[]")  # 0 = Monday; empty = every day
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str] = mapped_column(String(12), default="")
    runs_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class JiwaFlowRun(Base):
    """One run: its steps with their results, and the flags the runner reads (`stop`, `answer`)."""

    __tablename__ = "jiwa_flow_runs"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    flow_id: Mapped[str] = mapped_column(String(36), index=True)
    owner: Mapped[str] = mapped_column(String(320), index=True)
    name: Mapped[str] = mapped_column(String(80))
    reason: Mapped[str] = mapped_column(String(10), default="manual")  # manual|schedule
    # running|waiting|done|failed|stopped|interrupted|skipped
    status: Mapped[str] = mapped_column(String(12), default="running", index=True)
    message: Mapped[str] = mapped_column(String(500), default="")
    log: Mapped[str] = mapped_column(Text, default="[]")
    beat: Mapped[float] = mapped_column(Float, default=0.0)  # last sign of life (epoch seconds)
    stop: Mapped[bool] = mapped_column(Boolean, default=False)
    answer: Mapped[str] = mapped_column(String(3), default="")  # yes|no, for an approve step
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# ============================================================ VisionX (object detection, tracking, verification)
class VisionRecord(Base):
    """One detection result: a still image, a video, or a camera session. Detection runs in the browser; this row is
    what it found. A snapshot is only kept when the user turned that on (privacy), and is a small JPEG data URL."""

    __tablename__ = "vision_records"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    source: Mapped[str] = mapped_column(String(10), default="image")  # image | video | camera
    name: Mapped[str] = mapped_column(String(160), default="")
    model: Mapped[str] = mapped_column(String(40), default="")
    objects: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{label, score, box: [x, y, w, h], id?}]
    counts: Mapped[str] = mapped_column(Text, default="{}")  # JSON {label: n} (unique tracked objects for video/camera)
    total: Mapped[int] = mapped_column(Integer, default=0)
    avg_confidence: Mapped[float] = mapped_column(Float, default=0.0)
    detect_ms: Mapped[float] = mapped_column(Float, default=0.0)  # measured time per detection
    fps: Mapped[float] = mapped_column(Float, default=0.0)  # measured, 0 for still images
    frames: Mapped[int] = mapped_column(Integer, default=1)
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    snapshot: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class VisionCheck(Base):
    """A verification decision. The server works out the status from the evidence (counts per frame, similarity to a
    reference, image quality), so the reasons are explainable; a person can then confirm or overrule it."""

    __tablename__ = "vision_checks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str | None] = _owner()
    name: Mapped[str] = mapped_column(String(160), default="")
    source: Mapped[str] = mapped_column(String(10), default="image")
    expected: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{label, min, max}]
    strict: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(14), default="NEEDS_REVIEW", index=True)  # VERIFIED|NOT_VERIFIED|NEEDS_REVIEW
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    reasons: Mapped[str] = mapped_column(Text, default="[]")  # JSON [{level: pass|review|fail, text}]
    evidence: Mapped[str] = mapped_column(Text, default="{}")  # JSON summary: frames, per-label stats, quality, similarity
    review: Mapped[str] = mapped_column(String(10), default="")  # '' | approved | rejected
    review_note: Mapped[str] = mapped_column(String(500), default="")
    reviewed_by: Mapped[str] = mapped_column(String(320), default="")
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc, index=True)


class VisionSettings(Base):
    """Per-user VisionX settings: how long results are kept and whether snapshots are stored at all."""

    __tablename__ = "vision_settings"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    retention_days: Mapped[int] = mapped_column(Integer, default=30)
    keep_snapshots: Mapped[bool] = mapped_column(Boolean, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)


class PcLink(Base):
    """A PC linked to an account, so the online site can reach its desktop agents (Jiwa, Freefall) from any device.
    The PC keeps the token and opens the connection itself; only the token's SHA-256 is stored. Unlinking deletes it."""

    __tablename__ = "pc_links"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80), default="My PC")
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now_utc)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
