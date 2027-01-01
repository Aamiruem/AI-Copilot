"""Request / response schemas."""
from typing import Any

from pydantic import BaseModel, Field


class ImageNote(BaseModel):
    name: str = Field(default="image", max_length=200)
    text: str = Field(default="", max_length=6000)  # OCR text
    labels: list[str] = Field(default_factory=list, max_length=30)  # on-device object labels, if any
    description: str = Field(default="", max_length=4000)  # from a vision-language model, when one is connected


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=12000)
    conversation_id: str | None = Field(default=None, max_length=36)
    agent: str = Field(default="auto", max_length=50)
    # Replace the conversation's last exchange (same question, new answer) instead of appending a new one.
    regenerate: bool = False
    # Edit: replace the conversation's last question (and its answer) with this message.
    edit: bool = False
    # Preferred answer language (ISO 639-1, see orchestrator.LANGUAGES); None = the language the user writes in.
    language: str | None = Field(default=None, pattern="^[a-z]{2}$")
    # Answer mode (chat "+" menu), see services/chat_context.MODES
    mode: str | None = Field(default=None, pattern=(
        "^(quick|deep|research|learning|coding|problem|homework|math|data|creative|business|troubleshoot"
        "|document|personal|agentic|vision|deepresearch|translate|diagram|run_code|writer)$"))
    # Chat settings: tone and length of answers
    style: str | None = Field(default=None, pattern="^(balanced|professional|friendly|technical|simple)$")
    length: str | None = Field(default=None, pattern="^(short|medium|detailed)$")
    # Model chosen in the chat (must be one GET /api/chat/models offers); None = the server's default
    model: str | None = Field(default=None, max_length=120)
    # Knowledge-base documents attached to this message (ids from /api/knowledge/upload)
    attachments: list[str] = Field(default_factory=list, max_length=5)
    # Text read from attached photos / screenshots in the browser (OCR); never the image bytes
    images: list[ImageNote] = Field(default_factory=list, max_length=4)
    # Data sources: answer from the user's knowledge base too (on by default)
    use_knowledge: bool = True


class ChatResponse(BaseModel):
    conversation_id: str
    run_id: str
    message_id: str = ""
    response: str
    agent: str
    agents: list[str]
    status: str
    pending_approvals: list[str] = []
    events: list[dict[str, Any]] = []


class FeedbackCreate(BaseModel):
    rating: int = Field(ge=-1, le=1)
    comment: str = Field(default="", max_length=1000)


class ApprovalDecision(BaseModel):
    approved: bool
    note: str = Field(default="", max_length=500)


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    notes: str = Field(default="", max_length=4000)
    due: str = Field(default="", max_length=40)
    priority: str = Field(default="normal", pattern="^(low|normal|high)$")


class TaskUpdate(BaseModel):
    status: str | None = Field(default=None, pattern="^(open|done)$")
    title: str | None = Field(default=None, min_length=1, max_length=300)
    notes: str | None = Field(default=None, max_length=4000)
    due: str | None = Field(default=None, max_length=40)
    priority: str | None = Field(default=None, pattern="^(low|normal|high)$")


class KnowledgeCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    content: str = Field(min_length=1, max_length=500_000)
    source: str = Field(default="manual", max_length=300)


# ------------------------------------------------------------------ auth
EMAIL_PATTERN = r"^[^@\s]{1,64}@[^@\s]+\.[A-Za-z]{2,}$"


class RegisterRequest(BaseModel):
    email: str = Field(pattern=EMAIL_PATTERN, max_length=320)
    password: str = Field(min_length=10, max_length=256)
    name: str = Field(default="", max_length=120)
    setup_code: str = Field(default="", max_length=200)  # for the first account, when the server has a code


class LoginRequest(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=256)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=20, max_length=200)


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


class ProfileUpdate(BaseModel):
    name: str = Field(max_length=120)


class AdminUserUpdate(BaseModel):
    role: str | None = Field(default=None, pattern="^(super_admin|admin|developer|operator|user)$")
    is_active: bool | None = None
    reset_mfa: bool = False  # lost phone and recovery codes: turn two-step verification off for this user


# ------------------------------------------------------------------ jobs
class JobCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    prompt: str = Field(min_length=1, max_length=12000)
    agent: str = Field(default="auto", max_length=50)
    priority: int = Field(default=5, ge=1, le=9)
    depends_on: list[str] = Field(default_factory=list, max_length=20)


class JobBatchCreate(BaseModel):
    jobs: list[JobCreate] = Field(min_length=1, max_length=20)


class JobAction(BaseModel):
    action: str = Field(pattern="^(cancel|pause|resume|retry)$")


class JobPriority(BaseModel):
    priority: int = Field(ge=1, le=9)
