"""Pydantic request/response schemas."""
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---- auth ----
class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field("", max_length=120)


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class TokenOut(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshIn(BaseModel):
    refresh_token: str


class EmailIn(BaseModel):
    email: EmailStr


class TokenIn(BaseModel):
    token: str


class ResetIn(BaseModel):
    token: str
    new_password: str = Field(min_length=8, max_length=128)


class UserOut(ORM):
    id: uuid.UUID
    email: str
    full_name: str
    role: str
    is_verified: bool
    preferences: dict
    created_at: datetime


class PreferencesIn(BaseModel):
    full_name: str | None = Field(None, max_length=120)
    preferences: dict | None = None


# ---- chat ----
class Citation(BaseModel):
    index: int
    document_id: str
    filename: str
    page: int | None = None
    score: float
    snippet: str


class MessageOut(ORM):
    id: uuid.UUID
    role: str
    content: str
    citations: list = []
    meta: dict = {}
    feedback: int = 0
    created_at: datetime


class ConversationOut(ORM):
    id: uuid.UUID
    title: str
    created_at: datetime
    updated_at: datetime


class ConversationDetail(ConversationOut):
    messages: list[MessageOut]


class ConversationUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=20000)
    conversation_id: uuid.UUID | None = None
    use_knowledge_base: bool = True
    document_ids: list[uuid.UUID] | None = None
    model: str | None = Field(None, max_length=120)
    temperature: float | None = Field(None, ge=0, le=2)
    # When set, truncates the conversation at this message (edit & resend / regenerate)
    replace_from_message_id: uuid.UUID | None = None


class FeedbackIn(BaseModel):
    value: int = Field(ge=-1, le=1)


# ---- documents ----
class DocumentOut(ORM):
    id: uuid.UUID
    filename: str
    content_type: str
    size_bytes: int
    status: str
    error: str
    num_chunks: int
    meta: dict
    created_at: datetime
