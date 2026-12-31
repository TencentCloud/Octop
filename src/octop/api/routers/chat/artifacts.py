"""Authenticated private artifact library."""

from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, StringConstraints

from octop.api.common.agent import assert_agent_access
from octop.api.deps import current_user, get_server
from octop.infra.history import artifacts

router = APIRouter(prefix="/ui-artifacts")
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Source = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=262144)]
Kind = Literal["artifact", "a2ui"]


class ArtifactCreate(BaseModel):
    agent_id: str
    thread_id: str
    title: Title
    kind: Kind
    source: Source


class ArtifactEdit(BaseModel):
    revision: int = Field(ge=1, description="Revision being edited. Stale writes return 409.")
    title: Title | None = None
    favorite: bool | None = None
    archived: bool | None = None
    source: Source | None = None


class ArtifactSummary(BaseModel):
    artifact_id: str
    agent_id: str
    thread_id: str
    title: str
    kind: Kind
    favorite: bool
    archived: bool
    revision: int
    updated_at: int


class SavedArtifact(ArtifactSummary):
    versions: list[str] = Field(
        description="Original source followed by up to ten recent revisions."
    )


@router.get("", summary="List my saved interactive answers")
async def list_artifacts(
    user: Any = Depends(current_user), server: Any = Depends(get_server)
) -> list[ArtifactSummary]:
    return [
        ArtifactSummary.model_validate(r) for r in server.services.artifact_repo.list_owned(user.id)
    ]


@router.post("", summary="Save a private copy of an interactive answer", status_code=201)
async def create_artifact(
    body: ArtifactCreate, user: Any = Depends(current_user), server: Any = Depends(get_server)
) -> SavedArtifact:
    assert_agent_access(server, body.agent_id, user)
    return SavedArtifact.model_validate(
        artifacts.save(
            server.services,
            user.id,
            body.agent_id,
            body.thread_id,
            body.title,
            body.kind,
            body.source,
        )
    )


@router.get("/{key}", summary="Read a private artifact with its versions")
async def get_artifact(
    key: str, user: Any = Depends(current_user), server: Any = Depends(get_server)
) -> SavedArtifact:
    return SavedArtifact.model_validate(artifacts.owned(server.services, user.id, key))


@router.patch("/{key}", summary="Revise, rename, favorite or archive my artifact")
async def patch_artifact(
    key: str,
    body: ArtifactEdit,
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> SavedArtifact:
    return SavedArtifact.model_validate(
        artifacts.update(
            server.services,
            user.id,
            key,
            body.revision,
            body.title,
            body.favorite,
            body.archived,
            body.source,
        )
    )


@router.delete("/{key}", summary="Delete my saved artifact and all its versions", status_code=204)
async def delete_artifact(
    key: str,
    revision: int = Query(ge=1),
    user: Any = Depends(current_user),
    server: Any = Depends(get_server),
) -> None:
    artifacts.delete(server.services, user.id, key, revision)
