"""Public, login-safe branding and the separate app_config editor."""

from __future__ import annotations

import hashlib
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, File, Form, Request, Response, UploadFile
from fastapi.responses import JSONResponse

from octop.api.deps import get_server, require_permission
from octop.infra.branding import (
    MAX_BYTES,
    Branding,
    ImageSlot,
    read_branding,
    read_image,
    save_branding,
)
from octop.infra.server import OctopServer

router = APIRouter()
Server = Annotated[OctopServer, Depends(get_server)]
Editor = Annotated[Any, Depends(require_permission("app_config"))]


@router.get("/branding", openapi_extra={"security": []}, summary="Read public branding preferences")
def get_branding(server: Server, response: Response) -> Branding:
    response.headers["Cache-Control"] = "no-store"
    return read_branding(server.services.settings_repo if server.services else None)


@router.get(
    "/branding/image",
    summary="Read a published logo",
    openapi_extra={"security": []},
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}},
)
def get_image(server: Server, slot: ImageSlot, request: Request) -> Response:
    data = read_image(server.services.settings_repo if server.services else None, slot)
    tag = '"' + hashlib.sha256(data).hexdigest() + '"'
    headers = {
        "Cache-Control": "public, no-cache",
        "ETag": tag,
        "X-Content-Type-Options": "nosniff",
    }
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers=headers)
    return Response(data, media_type="image/png", headers=headers)


@router.get(
    "/branding/manifest.webmanifest",
    openapi_extra={"security": []},
    summary="Read the branded web app manifest",
)
def get_manifest(server: Server) -> JSONResponse:
    """All paths resolve relative to this endpoint, including behind a path prefix."""
    view = read_branding(server.services.settings_repo if server.services else None)
    icons = [
        {
            "src": f"image?slot={slot}&v={view.revision}" if view.mark else f"../../{fallback}",
            "sizes": f"{size}x{size}",
            "type": "image/png",
            "purpose": "maskable" if slot == "maskable" else "any",
        }
        for slot, size, fallback in (
            ("mark", 192, "pwa-192.png"),
            ("pwa", 512, "pwa-512.png"),
            ("maskable", 512, "pwa-512.png"),
            ("apple", 180, "apple-touch-icon.png"),
        )
    ]
    return JSONResponse(
        {
            "id": "../../",
            "name": "Octop",
            "short_name": "Octop",
            "start_url": "../../",
            "scope": "../../",
            "display": "standalone",
            "orientation": "any",
            "lang": "zh-CN",
            "background_color": "#0f1117",
            "theme_color": "#ffffff",
            "icons": icons,
            "categories": ["productivity", "utilities"],
        },
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


async def _page_title(
    request: Request, page_title: Annotated[str | None, Form()] = None
) -> str | None:
    # FastAPI maps an empty form field to None. Only an explicit empty field
    # clears the title, so older clients can still update logos independently.
    if page_title is None and "page_title" in await request.form():
        return ""
    return page_title


@router.put(
    "/admin/app-config/branding", summary="Publish logos, page title and version visibility"
)
def put_branding(
    server: Server,
    _: Editor,
    show_version: Annotated[bool, Form()],
    page_title: Annotated[str | None, Depends(_page_title)],
    mark: Annotated[UploadFile | None, File()] = None,
    light: Annotated[UploadFile | None, File()] = None,
    dark: Annotated[UploadFile | None, File()] = None,
    clear: Annotated[list[Literal["mark", "light", "dark"]] | None, Form()] = None,
    use_mark: Annotated[bool | None, Form()] = None,
    reset: Annotated[bool, Form()] = False,
) -> Branding:
    """Upload independent square icons or 753:289 wordmarks (static PNG, JPEG or
    WebP, up to 2 MiB each). Only use the mark in empty slots when opted in.
    Omit page_title to keep it or send an empty value to restore the default.
    The public title is a single line of up to 64 characters."""
    assert server.services is not None
    uploads = {
        name: upload.file.read(MAX_BYTES + 1)
        for name, upload in (("mark", mark), ("light", light), ("dark", dark))
        if upload is not None
    }
    return save_branding(
        server.services.settings_repo,
        show_version=show_version,
        page_title=page_title,
        uploads=uploads,
        clear=list(clear or []),
        reset=reset,
        use_mark=use_mark,
    )
