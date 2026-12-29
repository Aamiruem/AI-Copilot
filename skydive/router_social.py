"""Social Media AI Studio, Engagement ML & Publishing Queue API."""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from social_ml import social_ml
from social_service import (
    create_connector,
    create_post,
    delete_connector,
    delete_post,
    generate_social_variants,
    list_connectors,
    list_posts,
    publish_post,
    test_connector,
    update_post_status,
)

router = APIRouter(prefix="/api/social", tags=["social"])


class GeneratePostRequest(BaseModel):
    topic: str = Field(..., min_length=2, max_length=300)
    platform: str = "linkedin"
    tone: str = "builder"
    goal: str = "engagement"
    media_type: str = "image"
    scheduled_hour: int | None = Field(default=None, ge=0, le=23)
    variants: int = Field(default=3, ge=1, le=3)


class PredictScoreRequest(BaseModel):
    content: str = Field(..., min_length=1)
    platform: str = "linkedin"
    media_type: str = "none"
    hour: int = Field(default=10, ge=0, le=23)


class CreatePostRequest(BaseModel):
    platform: str = "linkedin"
    topic: str = ""
    content: str = Field(..., min_length=1)
    media_type: str = "none"
    status: Literal["draft", "pending_approval", "scheduled"] = "pending_approval"
    scheduled_at: str | None = None
    connector_id: str | None = None


class UpdatePostStatusRequest(BaseModel):
    status: Literal["draft", "pending_approval", "scheduled"]
    scheduled_at: str | None = None


class CreateConnectorRequest(BaseModel):
    name: str = Field(..., min_length=2)
    platform: str = "multi"
    connector_type: str
    config: dict[str, Any] = Field(default_factory=dict)


@router.post("/generate")
def generate_posts(body: GeneratePostRequest) -> dict:
    return generate_social_variants(
        topic=body.topic,
        platform=body.platform,
        tone=body.tone,
        goal=body.goal,
        media_type=body.media_type,
        scheduled_hour=body.scheduled_hour,
        variants=body.variants,
    )


@router.post("/predict")
def predict_engagement(body: PredictScoreRequest) -> dict:
    return social_ml.predict_engagement(
        content=body.content,
        platform=body.platform,
        media_type=body.media_type,
        hour=body.hour,
    )


@router.get("/heatmap")
def get_heatmap(platform: str = "linkedin") -> dict:
    return {"platform": platform, "hours": social_ml.best_times_heatmap(platform)}


@router.get("/posts")
def get_posts(status: str | None = None) -> dict:
    return {"posts": list_posts(status=status)}


@router.post("/posts")
def create_social_post(body: CreatePostRequest) -> dict:
    return create_post(
        platform=body.platform,
        topic=body.topic,
        content=body.content,
        media_type=body.media_type,
        status=body.status,
        scheduled_at=body.scheduled_at,
        connector_id=body.connector_id,
    )


@router.patch("/posts/{post_id}")
def patch_social_post(post_id: str, body: UpdatePostStatusRequest) -> dict:
    try:
        return update_post_status(post_id, status=body.status, scheduled_at=body.scheduled_at)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/posts/{post_id}/publish")
def publish_social_post(post_id: str, connector_id: str | None = None) -> dict:
    try:
        return publish_post(post_id, connector_id=connector_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0])) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.delete("/posts/{post_id}")
def remove_social_post(post_id: str) -> dict:
    if not delete_post(post_id):
        raise HTTPException(status_code=404, detail="Post not found.")
    return {"deleted": True, "id": post_id}


@router.get("/connectors")
def get_connectors() -> dict:
    return {"connectors": list_connectors()}


@router.post("/connectors")
def add_connector(body: CreateConnectorRequest) -> dict:
    try:
        return create_connector(
            name=body.name,
            platform=body.platform,
            connector_type=body.connector_type,
            config=body.config,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/connectors/{connector_id}/test")
def send_test_message(connector_id: str) -> dict:
    try:
        return test_connector(connector_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0])) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/connectors/{connector_id}")
def remove_connector(connector_id: str) -> dict:
    try:
        if not delete_connector(connector_id):
            raise HTTPException(status_code=404, detail="Connector not found.")
        return {"deleted": True, "id": connector_id}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
