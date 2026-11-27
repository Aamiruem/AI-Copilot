"""Request / response schemas."""
from typing import Any

from pydantic import BaseModel, Field


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=12000)
    conversation_id: str | None = Field(default=None, max_length=36)
    agent: str = Field(default="auto", max_length=50)


class ChatResponse(BaseModel):
    conversation_id: str
    run_id: str
    response: str
    agent: str
    agents: list[str]
    status: str
    pending_approvals: list[str] = []
    events: list[dict[str, Any]] = []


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


class KnowledgeCreate(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    content: str = Field(min_length=1, max_length=500_000)
    source: str = Field(default="manual", max_length=300)
