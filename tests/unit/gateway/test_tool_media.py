"""tests/unit/test_tool_media.py"""

from __future__ import annotations

import base64
import json
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from deepagents.backends.local_shell import LocalShellBackend
from langchain_core.messages import ToolMessage
from octop_gateway.channels.weixin.channel import WeixinAccountConfig, WeixinChannel, WeixinConfig
from octop_gateway.models import ChannelSubject, ImageContent, MessageEventType, VideoContent
from octop_harness.backends import resolve_backend
from octop_harness.backends.workspace import BackendWorkspace

from octop.infra.backend.resolver import default_agent_backend_spec
from octop.infra.gateway.media.backend_files import (
    ensure_workspace_media_path,
)
from octop.infra.gateway.media.constants import INBOUND_DIR, OUTBOUND_DIR
from octop.infra.gateway.media.ingress import AgentBackedMediaBackend
from octop.infra.gateway.media.tool_media import (
    attachment_frames_from_tool_result,
    block_to_content_part,
    enrich_media_block_preview,
    enrich_tool_result_with_backend,
    history_attachments_from_chunk,
    iter_media_blocks,
    media_events_from_tool_result,
    merge_history_attachments,
)


def _workspace(root: str, *, virtual_mode: bool = False) -> BackendWorkspace:
    backend = LocalShellBackend(root_dir=root, virtual_mode=virtual_mode)
    return BackendWorkspace(backend, root)


def _default_virtual_workspace(root: str) -> BackendWorkspace:
    """BackendWorkspace matching Octop's platform default agent backend.

    POSIX keeps host-rooted shell access; harness scopes deepagents artifacts
    to the agent workspace. Windows scopes the local-shell root to the
    agent workspace so virtual-mode uploads stay on the same drive.
    """
    spec = default_agent_backend_spec(Path(root))
    return BackendWorkspace(resolve_backend(spec, workspace_dir=root), root)


def test_iter_media_blocks_supports_workbuddy_generation_envelopes() -> None:
    content = json.dumps(
        {
            "type": "image_gen_tool_result",
            "images": [
                {
                    "path": "generated/images/a.png",
                    "localPath": "/private/a.png",
                    "mediaType": "image/png",
                }
            ],
        }
    )

    assert iter_media_blocks(content) == [
        {
            "type": "image",
            "path": "generated/images/a.png",
            "filename": "a.png",
            "media_type": "image/png",
            "source": {
                "type": "url",
                "url": "generated/images/a.png",
                "media_type": "image/png",
            },
        }
    ]


def test_iter_media_blocks_supports_three_d_generation_envelopes() -> None:
    content = json.dumps(
        {
            "type": "3d_gen_tool_result",
            "previews": [
                {
                    "path": "generated/3d/preview.png",
                    "mediaType": "image/png",
                }
            ],
            "models": [
                {
                    "path": "generated/3d/model.glb",
                    "mediaType": "model/gltf-binary",
                }
            ],
        }
    )

    assert iter_media_blocks(content) == [
        {
            "type": "image",
            "path": "generated/3d/preview.png",
            "filename": "preview.png",
            "media_type": "image/png",
            "source": {
                "type": "url",
                "url": "generated/3d/preview.png",
                "media_type": "image/png",
            },
        },
        {
            "type": "file",
            "path": "generated/3d/model.glb",
            "filename": "model.glb",
            "media_type": "model/gltf-binary",
            "source": {
                "type": "url",
                "url": "generated/3d/model.glb",
                "media_type": "model/gltf-binary",
            },
        },
    ]


def _generation_chunk(kind: str, path: str, local_path: str) -> dict:
    return {
        "type": "tool_result",
        "messages": [
            ToolMessage(
                name=f"generate_{kind}",
                tool_call_id="generate-1",
                content=json.dumps(
                    {
                        "schema_version": 1,
                        "type": f"{kind}_gen_tool_result",
                        "tool": f"generate_{kind}",
                        "status": "completed",
                        "is_error": False,
                        f"{kind}s": [
                            {
                                "path": path,
                                "localPath": local_path,
                                "mediaType": "image/png" if kind == "image" else "video/mp4",
                                "sizeBytes": 3,
                            }
                        ],
                    }
                ),
            )
        ],
    }


@pytest.mark.parametrize("virtual_mode", [False, True])
@pytest.mark.parametrize("kind", ["image", "video"])
@pytest.mark.asyncio
async def test_generated_media_is_readable_by_weixin(
    tmp_path: Path, virtual_mode: bool, kind: str
) -> None:
    workspace = _workspace(str(tmp_path), virtual_mode=virtual_mode)
    path = f"generated/{kind}s/result.{'png' if kind == 'image' else 'mp4'}"
    await workspace.aupload_bytes(path, b"IMG")
    # localPath is deliberately stale: workspace.path is the source of truth.
    chunk = _generation_chunk(kind, path, str(tmp_path / "stale" / "result.png"))

    events = [event async for event in media_events_from_tool_result(chunk, workspace=workspace)]

    assert len(events) == 1
    assert events[0].type == MessageEventType.MESSAGE
    part = events[0].content[0]
    assert isinstance(part, ImageContent if kind == "image" else VideoContent)
    assert not part.url
    assert part.local_path is None
    assert base64.b64decode(part.data) == b"IMG"
    account = WeixinAccountConfig(account_id="test-account", token="test-token")
    channel = WeixinChannel(MagicMock(), config=WeixinConfig(accounts=[account]))
    channel.fetch_remote_media = AsyncMock(side_effect=AssertionError("must not fetch a URL"))
    assert await channel.load_media_bytes(part) == (
        b"IMG",
        "image/png" if kind == "image" else "video/mp4",
    )
    channel.fetch_remote_media.assert_not_awaited()
    # Exercise the actual Weixin byte loader and delivery code; only remote APIs are mocked.
    item = {"type": 2 if kind == "image" else 5, f"{kind}_item": {"media": {}}}
    channel._upload_media_part = AsyncMock(return_value=item)
    api = SimpleNamespace(
        send_items=AsyncMock(return_value=SimpleNamespace(context_token="", data={}))
    )
    channel._api = AsyncMock(return_value=api)
    subject = ChannelSubject(subject_id="user", metadata={"account_id": account.account_id})

    assert await channel._deliver_media(subject, part) is True
    channel._upload_media_part.assert_awaited_once_with(
        data=b"IMG",
        account=account,
        to_user_id="user",
        media_type=1 if kind == "image" else 2,
        item_type=2 if kind == "image" else 5,
        item_key=f"{kind}_item",
    )
    assert api.send_items.await_args.kwargs["items"] == [item]
    channel.fetch_remote_media.assert_not_awaited()


@pytest.mark.asyncio
async def test_generated_media_uses_backend_workspace_for_remote_storage(tmp_path: Path) -> None:
    workspace = MagicMock(spec=BackendWorkspace)
    workspace.adownload_bytes = AsyncMock(return_value=b"REMOTE")
    path = "generated/images/remote.png"
    chunk = _generation_chunk("image", path, str(tmp_path / "unavailable.png"))

    events = [event async for event in media_events_from_tool_result(chunk, workspace=workspace)]

    workspace.adownload_bytes.assert_awaited_once_with(path)
    assert len(events) == 1
    part = events[0].content[0]
    assert isinstance(part, ImageContent)
    assert not part.url
    assert base64.b64decode(part.data) == b"REMOTE"


@pytest.mark.parametrize("locale", ["zh", "en"])
@pytest.mark.parametrize("failure", [None, FileNotFoundError, PermissionError, RuntimeError])
@pytest.mark.asyncio
async def test_unavailable_generated_media_emits_safe_localized_error(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, locale: str, failure: type[Exception] | None
) -> None:
    workspace = MagicMock(spec=BackendWorkspace)
    path = "generated/images/missing.png"
    workspace.adownload_bytes = AsyncMock(
        return_value=None, side_effect=failure(path) if failure else None
    )
    chunk = _generation_chunk("image", path, str(tmp_path / "missing.png"))

    events = [
        event
        async for event in media_events_from_tool_result(chunk, workspace=workspace, locale=locale)
    ]

    assert len(events) == 1
    assert events[0].type == MessageEventType.ERROR
    assert events[0].error == (
        "无法发送媒体文件，请稍后重试。"
        if locale == "zh"
        else "Could not send the media file. Please try again later."
    )
    assert path not in events[0].model_dump_json()
    assert str(tmp_path) not in events[0].model_dump_json()
    assert path in caplog.text
    channel = WeixinChannel(MagicMock(), config=WeixinConfig())
    channel._rate_limited_send = AsyncMock()
    subject = ChannelSubject(subject_id="user")
    await channel._deliver_event(subject, events[0])
    channel._rate_limited_send.assert_awaited_once_with(subject, events[0].error)


@pytest.mark.parametrize("kind", ["image", "video", "audio", "file"])
@pytest.mark.asyncio
async def test_workspace_media_paths_infer_mime(tmp_path: Path, kind: str) -> None:
    workspace = _workspace(str(tmp_path))
    path = "generated/images/图片.png"
    await workspace.aupload_bytes(path, b"PNG")

    part = await block_to_content_part(
        {"type": kind, "source": {"type": "url", "url": path}}, workspace=workspace
    )

    assert part is not None
    assert not part.url
    assert part.mime_type == "image/png"
    assert base64.b64decode(part.data) == b"PNG"


@pytest.mark.parametrize(
    "url",
    ["https://example.com/image.png", "http://example.com/image.png", "data:image/png;base64,SU1H"],
)
@pytest.mark.asyncio
async def test_tool_media_preserves_supported_urls(url: str) -> None:
    workspace = MagicMock(spec=BackendWorkspace)

    part = await block_to_content_part(
        {"type": "image", "source": {"type": "url", "url": url}}, workspace=workspace
    )

    assert isinstance(part, ImageContent)
    assert part.url == url
    workspace.adownload_bytes.assert_not_called()


@pytest.mark.asyncio
async def test_tool_media_preserves_file_urls(tmp_path: Path) -> None:
    workspace = _workspace(str(tmp_path))
    await workspace.aupload_bytes("generated/images/result.png", b"PNG")

    part = await block_to_content_part(
        {
            "type": "image",
            "source": {"type": "url", "url": (tmp_path / "generated/images/result.png").as_uri()},
        },
        workspace=workspace,
    )

    assert isinstance(part, ImageContent)
    assert not part.url
    assert base64.b64decode(part.data) == b"PNG"


@pytest.mark.asyncio
async def test_tool_media_rejects_unsupported_urls() -> None:
    workspace = MagicMock(spec=BackendWorkspace)

    with pytest.raises(ValueError, match="Unsupported media URL scheme"):
        await block_to_content_part(
            {"type": "image", "source": {"type": "url", "url": "ftp://example.com/image.png"}},
            workspace=workspace,
        )
    workspace.adownload_bytes.assert_not_called()


@pytest.mark.parametrize(
    "path", ["../secret.png", "//server/share/image.png", r"\\server\image.png"]
)
@pytest.mark.asyncio
async def test_tool_media_keeps_develop_workspace_path_guards(path: str) -> None:
    workspace = MagicMock(spec=BackendWorkspace)

    part = await block_to_content_part(
        {"type": "image", "source": {"type": "url", "url": path}}, workspace=workspace
    )

    assert part is None
    workspace.adownload_bytes.assert_not_called()


@pytest.mark.asyncio
async def test_workspace_roundtrip() -> None:
    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws)
        await workspace.aupload_bytes(f"{OUTBOUND_DIR}/a.png", b"PNG")
        data = await workspace.adownload_bytes(f"{OUTBOUND_DIR}/a.png")
        assert data == b"PNG"


@pytest.mark.asyncio
async def test_import_external_file_via_workspace() -> None:
    with tempfile.TemporaryDirectory() as ws:
        external = Path(tempfile.mkdtemp()) / "shot.png"
        external.write_bytes(b"\x89PNG\r\n")
        workspace = _workspace(ws)
        rel = await ensure_workspace_media_path(
            workspace,
            external.as_uri(),
            filename="shot.png",
            mime="image/png",
        )
        assert rel is not None
        assert rel.startswith(f"{OUTBOUND_DIR}/")
        data = await workspace.adownload_bytes(rel)
        assert data == b"\x89PNG\r\n"


@pytest.mark.asyncio
async def test_import_external_file_virtual_mode() -> None:
    with tempfile.TemporaryDirectory() as ws:
        external = Path(tempfile.mkdtemp()) / "harness-browser.png"
        external.write_bytes(b"\x89PNG\r\n")
        workspace = _default_virtual_workspace(ws)
        rel = await ensure_workspace_media_path(
            workspace,
            external.as_uri(),
            filename="harness-browser.png",
            mime="image/png",
        )
        assert rel is not None
        assert rel.startswith(f"{OUTBOUND_DIR}/")
        data = await workspace.adownload_bytes(rel)
        assert data == b"\x89PNG\r\n"


@pytest.mark.asyncio
async def test_attachment_frame_virtual_mode_uses_download_url() -> None:
    with tempfile.TemporaryDirectory() as ws:
        external = Path(tempfile.mkdtemp()) / "harness.png"
        external.write_bytes(b"IMG")
        workspace = _workspace(ws, virtual_mode=True)
        chunk = {
            "type": "tool_result",
            "messages": [
                {
                    "name": "desktop_screenshot",
                    "content": json.dumps(
                        {
                            "type": "image",
                            "source": {
                                "type": "url",
                                "url": external.as_uri(),
                                "media_type": "image/png",
                            },
                            "filename": "harness.png",
                        },
                    ),
                },
            ],
        }
        enriched = await enrich_tool_result_with_backend(
            chunk,
            agent_id="agent-1",
            workspace=workspace,
        )
        content = enriched["messages"][0]["content"]
        parsed = json.loads(content)
        assert parsed["preview_url"].startswith("/api/agents/agent-1/media/preview")
        assert parsed["source"]["url"] == parsed["preview_url"]
        assert parsed.get("path") in (None, "outbound") or (
            isinstance(parsed.get("path"), str) and parsed["path"].startswith("outbound/")
        )
        assert "/home/" not in json.dumps(parsed)
        assert not str(parsed.get("path") or "").startswith("/api/")
        frames = [
            f
            async for f in attachment_frames_from_tool_result(
                enriched,
                agent_id="agent-1",
                workspace=workspace,
            )
        ]
        assert len(frames) == 1
        assert "data" not in frames[0]
        assert frames[0]["preview_url"] == parsed["preview_url"]


@pytest.mark.asyncio
async def test_attachment_frame_uses_workspace_download_url() -> None:
    with tempfile.TemporaryDirectory() as ws:
        external = Path(tempfile.mkdtemp()) / "harness.png"
        external.write_bytes(b"IMG")
        workspace = _workspace(ws, virtual_mode=False)
        chunk = {
            "type": "tool_result",
            "messages": [
                {
                    "name": "desktop_screenshot",
                    "content": json.dumps(
                        {
                            "type": "image",
                            "source": {
                                "type": "url",
                                "url": external.as_uri(),
                                "media_type": "image/png",
                            },
                            "filename": "harness.png",
                        },
                    ),
                },
            ],
        }
        enriched = await enrich_tool_result_with_backend(
            chunk,
            agent_id="agent-1",
            workspace=workspace,
        )
        frames = [
            f
            async for f in attachment_frames_from_tool_result(
                enriched,
                agent_id="agent-1",
                workspace=workspace,
            )
        ]
        assert len(frames) == 1
        assert frames[0]["type"] == "attachment"
        assert frames[0]["kind"] == "image"
        assert "data" not in frames[0]
        assert frames[0]["preview_url"].startswith("/api/agents/agent-1/media/preview")
        assert "file%" in frames[0]["preview_url"] or "source=" in frames[0]["preview_url"]


def test_iter_media_blocks_single_object() -> None:
    blocks = iter_media_blocks('{"type": "image", "source": {"type": "url", "url": "https://x"}}')
    assert len(blocks) == 1


def test_iter_media_blocks_dict_content() -> None:
    block = {
        "type": "image",
        "source": {"type": "url", "url": "file:///tmp/shot.png", "media_type": "image/png"},
    }
    assert len(iter_media_blocks(block)) == 1


@pytest.mark.asyncio
async def test_enrich_send_file_dict_content() -> None:
    with tempfile.TemporaryDirectory() as ws, tempfile.TemporaryDirectory() as ext_dir:
        png = Path(ext_dir) / f"orca-test-send-file-{time.time_ns()}.png"
        png.write_bytes(b"\x89PNG\r\n")
        workspace = _workspace(ws, virtual_mode=True)
        chunk = {
            "type": "tool_result",
            "messages": [
                {
                    "name": "send_file_to_user",
                    "content": {
                        "type": "image",
                        "source": {
                            "type": "url",
                            "url": png.as_uri(),
                            "media_type": "image/png",
                        },
                        "filename": png.name,
                    },
                },
            ],
        }
        enriched = await enrich_tool_result_with_backend(
            chunk,
            agent_id="agent-1",
            workspace=workspace,
        )
        content = enriched["messages"][0]["content"]
        assert isinstance(content, dict)
        assert content.get("preview_url")
        assert content["source"]["url"] == content["preview_url"]
        assert content["filename"] == png.name
        assert not str(content.get("path") or "").startswith("/api/")
        assert "/home/" not in json.dumps(content, ensure_ascii=False)
        frames = [
            f
            async for f in attachment_frames_from_tool_result(
                enriched,
                agent_id="agent-1",
                workspace=workspace,
            )
        ]
        assert len(frames) == 1


def test_agent_backed_media_backend_inbound_fragments() -> None:
    from unittest.mock import MagicMock

    workspace = BackendWorkspace(MagicMock(), "/tmp/ws")
    media = AgentBackedMediaBackend(workspace)

    assert media._inbound_fragment("outbound/img.png") == "outbound/img.png"
    assert media._inbound_fragment("inbound/img.png") == "inbound/img.png"
    assert media._inbound_fragment("/outbound/img.png") == "outbound/img.png"
    assert media._inbound_fragment("img.png") == f"{INBOUND_DIR}/img.png"
    assert media._inbound_fragment("img.png") != f"{OUTBOUND_DIR}/img.png"


def testenrich_media_block_preview_outbound() -> None:
    block = {
        "type": "image",
        "source": {
            "type": "url",
            "url": "file:///tmp/workspace/outbound/chart.png",
            "media_type": "image/png",
        },
        "filename": "chart.png",
        "path": "/tmp/workspace/outbound/chart.png",
    }
    enriched = enrich_media_block_preview(block, agent_id="agent-x")
    assert enriched["preview_url"].startswith("/api/agents/agent-x/media/preview?")
    assert enriched["source"]["url"] == enriched["preview_url"]
    assert enriched["path"] == "outbound/chart.png"
    assert enriched["filename"] == "chart.png"


@pytest.mark.asyncio
async def test_enrich_send_file_keeps_absolute_path_without_copy() -> None:
    """send_file with a host-absolute path must keep that path (no outbound copy).

    Dashboard download already passes ``file://`` to BackendWorkspace, which
    can read absolute paths directly.
    """
    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws, virtual_mode=False)
        generated = Path(ws) / "generated" / "water-ppt"
        generated.mkdir(parents=True)
        pptx = generated / "保护地球节约用水.pptx"
        pptx.write_bytes(b"PKDATA")
        abs_path = str(pptx.resolve())
        chunk = {
            "type": "tool_result",
            "messages": [
                {
                    "name": "send_file_to_user",
                    "content": {
                        "type": "file",
                        "source": {
                            "type": "url",
                            "url": Path(abs_path).as_uri(),
                            "media_type": (
                                "application/vnd.openxmlformats-officedocument"
                                ".presentationml.presentation"
                            ),
                        },
                        "filename": "保护地球节约用水.pptx",
                    },
                },
            ],
        }
        enriched = await enrich_tool_result_with_backend(
            chunk,
            agent_id="main",
            workspace=workspace,
        )
        content = enriched["messages"][0]["content"]
        assert isinstance(content, dict)
        assert content["type"] == "file"
        assert content.get("path") == abs_path
        assert content["filename"] == "保护地球节约用水.pptx"
        assert "preview_url" not in content
        assert "source" not in content
        outbound = Path(ws) / "outbound"
        assert not outbound.exists() or list(outbound.iterdir()) == []


@pytest.mark.asyncio
async def test_enrich_send_file_rewrites_path_to_dashboard_api() -> None:
    """Host path from send_file must become workspace/download API for dashboard."""
    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws, virtual_mode=False)
        outbound = Path(ws) / "outbound"
        outbound.mkdir()
        pptx = outbound / "1783513904_地球介绍.pptx"
        pptx.write_bytes(b"PKDATA")
        chunk = {
            "type": "tool_result",
            "messages": [
                {
                    "name": "send_file_to_user",
                    "content": {
                        "type": "file",
                        "source": {
                            "type": "url",
                            "url": pptx.as_uri(),
                            "media_type": (
                                "application/vnd.openxmlformats-officedocument"
                                ".presentationml.presentation"
                            ),
                        },
                        "filename": "地球介绍.pptx",
                        "path": "outbound/1783513904_地球介绍.pptx",
                    },
                },
            ],
        }
        enriched = await enrich_tool_result_with_backend(
            chunk,
            agent_id="Y9F9E6",
            workspace=workspace,
        )
        content = enriched["messages"][0]["content"]
        assert isinstance(content, dict)
        assert "preview_url" not in content
        assert "source" not in content
        assert content["path"] == "outbound/1783513904_地球介绍.pptx"
        assert content["filename"] == "地球介绍.pptx"
        assert content.get("media_type", "").endswith("presentation")
        assert "/home/" not in json.dumps(content, ensure_ascii=False)
        assert not str(content["path"]).startswith("/api/")


def test_dashboard_media_url_uses_path_agent_id() -> None:
    from octop.infra.gateway.media.backend_files import dashboard_media_url

    path = "file:///Users/me/.octop/agents/W4MFVJ/outbound/screenshots/harness.png"
    url = dashboard_media_url("6X3Z7C", path)
    assert url is not None
    assert url.startswith("/api/agents/W4MFVJ/media/preview?")
    assert "file%" in url or "source=" in url


@pytest.mark.asyncio
async def test_resolve_preview_keeps_host_absolute_screenshot() -> None:
    """Browser screenshots under agent outbound/ must load via absolute path."""
    from deepagents.backends.local_shell import LocalShellBackend
    from octop_harness.backends.workspace import BackendWorkspace

    from octop.infra.gateway.media.backend_files import resolve_preview_payload

    with tempfile.TemporaryDirectory() as ws:
        shots = Path(ws) / "outbound" / "screenshots"
        shots.mkdir(parents=True)
        png = shots / "harness-abs.png"
        png.write_bytes(b"\x89PNG\r\n" + b"x" * 64)
        backend = LocalShellBackend(root_dir="/", virtual_mode=True)
        workspace = BackendWorkspace(backend, ws)
        # Tool returned an absolute file:// path — pass it through unchanged.
        payload = await resolve_preview_payload(
            source=png.as_uri(),
            workspace=workspace,
            mime_hint="image/png",
        )
        assert payload is not None
        data, mime = payload
        assert data.startswith(b"\x89PNG")
        assert mime == "image/png"


@pytest.mark.asyncio
async def test_enrich_plain_text_screenshot_output() -> None:
    from octop.infra.gateway.media.tool_media import enrich_tool_output_string

    text = (
        "Screenshot saved to /Users/me/.octop/agents/A1/outbound/screenshots/harness.png "
        "(116 KB, 1440x900)"
    )
    enriched = await enrich_tool_output_string(
        text,
        agent_id="A1",
        workspace=None,
    )
    assert enriched != text
    parsed = json.loads(enriched)
    assert isinstance(parsed, list)
    assert parsed[0]["type"] == "text"
    assert parsed[1]["type"] == "image"
    assert parsed[1]["preview_url"].startswith("/api/agents/A1/")


@pytest.mark.parametrize("prefix", ["", "See ", '"', "'", "(", "\n"])
def test_plain_text_outbound_image_at_token_boundary(prefix: str) -> None:
    from octop.infra.gateway.media.tool_media import _plain_text_image_path

    path = "/workspace/outbound/screenshots/chart.PNG"
    assert _plain_text_image_path(f"{prefix}{path})") == path


def test_plain_text_image_scan_handles_long_web_output() -> None:
    from octop.infra.gateway.media.tool_media import enrich_tool_output_string_sync

    # A long URL/encoded token without an image used to stall the event loop.
    text = "Fetched page: https://example.com/" + "a" * 100_000
    started = time.perf_counter()
    assert enrich_tool_output_string_sync(text, agent_id="A1") == text
    assert time.perf_counter() - started < 1.0


@pytest.mark.parametrize("kind", [{"nested": "value"}, ["custom"]])
def test_history_tool_output_preserves_non_media_type(kind: object) -> None:
    from octop.infra.gateway.media.tool_media import enrich_tool_output_string_sync

    payload = {"type": kind, "data": "ordinary tool result"}
    output = enrich_tool_output_string_sync(json.dumps(payload), agent_id="A1")
    assert json.loads(output) == payload


def test_is_media_push_tool_allowlist() -> None:
    from octop.infra.gateway.media.tool_media import is_media_push_tool

    assert is_media_push_tool("send_file_to_user")
    assert is_media_push_tool("namespace/desktop_screenshot")
    assert is_media_push_tool("mobile_screenshot")
    assert is_media_push_tool("generate_image")
    assert is_media_push_tool("generate_3d")
    assert not is_media_push_tool("write_file")
    assert not is_media_push_tool("read_file")
    assert not is_media_push_tool("browser_use")
    assert not is_media_push_tool(None)


@pytest.mark.asyncio
async def test_attachment_frames_skip_non_delivery_tools() -> None:
    """write_file / read_file media-shaped results must not push to the user."""
    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws)
        await workspace.aupload_bytes(f"{OUTBOUND_DIR}/old.png", b"PNG")
        media = {
            "type": "image",
            "source": {
                "type": "url",
                "url": f"file://{ws}/{OUTBOUND_DIR}/old.png",
                "media_type": "image/png",
            },
            "filename": "old.png",
        }
        for tool_name in ("write_file", "read_file", "web_fetch"):
            chunk = {
                "type": "tool_result",
                "messages": [{"name": tool_name, "content": media}],
            }
            frames = [
                f
                async for f in attachment_frames_from_tool_result(
                    chunk,
                    agent_id="agent-1",
                    workspace=workspace,
                )
            ]
            assert frames == [], tool_name


@pytest.mark.asyncio
async def test_plain_text_media_invent_only_for_delivery_tools() -> None:
    with tempfile.TemporaryDirectory() as ws:
        shots = Path(ws) / "outbound" / "screenshots"
        shots.mkdir(parents=True)
        png = shots / "shot.png"
        png.write_bytes(b"\x89PNG\r\n")
        workspace = _workspace(ws)
        text = f"Screenshot saved to {png}"

        write_chunk = {
            "type": "tool_result",
            "messages": [{"name": "write_file", "content": text}],
        }
        write_enriched = await enrich_tool_result_with_backend(
            write_chunk,
            agent_id="A1",
            workspace=workspace,
        )
        assert write_enriched["messages"][0]["content"] == text

        shot_chunk = {
            "type": "tool_result",
            "messages": [{"name": "desktop_screenshot", "content": text}],
        }
        shot_enriched = await enrich_tool_result_with_backend(
            shot_chunk,
            agent_id="A1",
            workspace=workspace,
        )
        content = shot_enriched["messages"][0]["content"]
        assert content != text
        frames = [
            f
            async for f in attachment_frames_from_tool_result(
                shot_enriched,
                agent_id="A1",
                workspace=workspace,
            )
        ]
        assert len(frames) == 1
        assert frames[0]["kind"] == "image"


def test_select_turn_tool_results_drops_history_after_a_live_call() -> None:
    from octop.infra.gateway.media.tool_media import select_turn_tool_results

    emitted: set[str] = set()
    history = {
        "type": "tool_result",
        "messages": [
            {"tool_call_id": "old-a", "name": "send_file_to_user", "content": "a"},
            {"tool_call_id": "old-b", "name": "generate_image", "content": "b"},
            {"tool_call_id": "live-d", "name": "send_file_to_user", "content": "d"},
        ],
    }
    assert select_turn_tool_results(history, set(), emitted) is None
    assert emitted == set()

    kept = select_turn_tool_results(history, {"live-d"}, emitted)
    assert kept is not None
    assert [m["tool_call_id"] for m in kept["messages"]] == ["live-d"]

    assert select_turn_tool_results(history, {"live-d"}, emitted) is None


def test_select_turn_tool_results_reads_tool_message_objects() -> None:
    from langchain_core.messages import ToolMessage

    from octop.infra.gateway.media.tool_media import select_turn_tool_results

    emitted: set[str] = set()
    history = {
        "type": "tool_result",
        "messages": [
            ToolMessage(content="old", name="send_file_to_user", tool_call_id="old-a"),
            ToolMessage(content="new", name="send_file_to_user", tool_call_id="live-d"),
        ],
    }
    kept = select_turn_tool_results(history, {"live-d"}, emitted)
    assert kept is not None
    assert [m.tool_call_id for m in kept["messages"]] == ["live-d"]


def test_dedup_tool_result_messages_skips_replayed_ids() -> None:
    from octop.infra.gateway.media.tool_media import dedup_tool_result_messages

    emitted: set[str] = set()
    first = {
        "type": "tool_result",
        "messages": [
            {"tool_call_id": "c1", "name": "send_file_to_user", "content": "a"},
            {"tool_call_id": "c2", "name": "write_file", "content": "b"},
        ],
    }
    kept = dedup_tool_result_messages(first, emitted)
    assert kept is not None
    assert len(kept["messages"]) == 2
    assert emitted == {"c1", "c2"}

    replay = {
        "type": "tool_result",
        "messages": [
            {"tool_call_id": "c1", "name": "send_file_to_user", "content": "a"},
            {"tool_call_id": "c3", "name": "send_file_to_user", "content": "c"},
        ],
    }
    kept2 = dedup_tool_result_messages(replay, emitted)
    assert kept2 is not None
    assert [m["tool_call_id"] for m in kept2["messages"]] == ["c3"]
    assert emitted == {"c1", "c2", "c3"}

    assert dedup_tool_result_messages(first, emitted) is None


@pytest.mark.asyncio
async def test_iter_dashboard_attachment_frames_requires_live_tool_call() -> None:
    """Historical tool results are pushed only when this turn opened their id."""
    from octop.infra.gateway.media.tool_media import iter_dashboard_attachment_frames

    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws)
        await workspace.aupload_bytes(f"{OUTBOUND_DIR}/prior.png", b"PNG")
        chunk = {
            "type": "tool_result",
            "messages": [
                {
                    "tool_call_id": "old-1",
                    "name": "send_file_to_user",
                    "content": {
                        "type": "image",
                        "source": {
                            "type": "url",
                            "url": f"file://{ws}/{OUTBOUND_DIR}/prior.png",
                            "media_type": "image/png",
                        },
                        "filename": "prior.png",
                        "path": f"{OUTBOUND_DIR}/prior.png",
                    },
                },
            ],
        }
        emitted_ids: set[str] = set()
        emitted_keys: set[str] = set()
        frames = [
            f
            async for f in iter_dashboard_attachment_frames(
                chunk,
                agent_id="agent-1",
                workspace=workspace,
                live_tool_call_ids=set(),
                emitted_media_ids=emitted_ids,
                emitted_attachment_keys=emitted_keys,
            )
        ]
        assert frames == []
        assert emitted_ids == set()

        frames_other_call = [
            f
            async for f in iter_dashboard_attachment_frames(
                chunk,
                agent_id="agent-1",
                workspace=workspace,
                live_tool_call_ids={"live-other"},
                emitted_media_ids=emitted_ids,
                emitted_attachment_keys=emitted_keys,
            )
        ]
        assert frames_other_call == []
        assert emitted_ids == set()

        frames_live = [
            f
            async for f in iter_dashboard_attachment_frames(
                chunk,
                agent_id="agent-1",
                workspace=workspace,
                live_tool_call_ids={"old-1"},
                emitted_media_ids=emitted_ids,
                emitted_attachment_keys=emitted_keys,
            )
        ]
        assert len(frames_live) == 1
        assert emitted_ids == {"old-1"}

        # Same path via a new tool_call_id must not push again.
        replay = {
            "type": "tool_result",
            "messages": [
                {
                    "tool_call_id": "new-2",
                    "name": "send_file_to_user",
                    "content": {
                        "type": "image",
                        "source": {
                            "type": "url",
                            "url": f"file://{ws}/{OUTBOUND_DIR}/prior.png",
                            "media_type": "image/png",
                        },
                        "filename": "prior.png",
                        "path": f"{OUTBOUND_DIR}/prior.png",
                    },
                },
            ],
        }
        frames_dup_path = [
            f
            async for f in iter_dashboard_attachment_frames(
                replay,
                agent_id="agent-1",
                workspace=workspace,
                live_tool_call_ids={"old-1", "new-2"},
                emitted_media_ids=emitted_ids,
                emitted_attachment_keys=emitted_keys,
            )
        ]
        assert frames_dup_path == []


def test_attachment_frame_dedup_key_prefers_path() -> None:
    from octop.infra.gateway.media.tool_media import attachment_frame_dedup_key

    assert (
        attachment_frame_dedup_key(
            {"path": "outbound/a.png", "preview_url": "/api/x", "url": "/api/y"}
        )
        == "path:outbound/a.png"
    )
    assert attachment_frame_dedup_key({"preview_url": "/api/x"}) == "url:/api/x"


@pytest.mark.asyncio
async def test_block_to_content_part_reads_workspace_relative_image() -> None:
    import base64

    from octop_gateway.models import ImageContent

    from octop.infra.gateway.media.tool_media import block_to_content_part

    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws)
        payload = b"jpeg-bytes"
        await workspace.aupload_bytes("generated/images/a.jpg", payload)
        part = await block_to_content_part(
            {
                "type": "image",
                "filename": "a.jpg",
                "source": {
                    "type": "url",
                    "url": "generated/images/a.jpg",
                    "media_type": "image/jpeg",
                },
            },
            workspace=workspace,
        )
        assert isinstance(part, ImageContent)
        assert part.url == ""
        assert part.data == base64.b64encode(payload).decode("ascii")
        assert part.mime_type == "image/jpeg"

        leading = await block_to_content_part(
            {
                "type": "image",
                "source": {"type": "url", "url": "/generated/images/a.jpg"},
            },
            workspace=workspace,
        )
        assert isinstance(leading, ImageContent)
        assert leading.data == base64.b64encode(payload).decode("ascii")
        assert leading.url == ""


@pytest.mark.asyncio
async def test_block_to_content_part_drops_unsafe_paths_and_keeps_http() -> None:
    from octop_gateway.models import ImageContent

    from octop.infra.gateway.media.tool_media import block_to_content_part

    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws)
        missing = await block_to_content_part(
            {
                "type": "image",
                "source": {"type": "url", "url": "generated/images/missing.jpg"},
            },
            workspace=workspace,
        )
        assert missing is None
        escaped = await block_to_content_part(
            {"type": "image", "source": {"type": "url", "url": "../../etc/passwd"}},
            workspace=workspace,
        )
        assert escaped is None
        remote = await block_to_content_part(
            {
                "type": "image",
                "source": {
                    "type": "url",
                    "url": "https://example.com/a.jpg",
                    "media_type": "image/jpeg",
                },
            },
            workspace=workspace,
        )
        assert isinstance(remote, ImageContent)
        assert remote.url == "https://example.com/a.jpg"
        assert not remote.data


def _image_block(filename: str) -> list[dict[str, object]]:
    return [
        {
            "type": "image",
            "filename": filename,
            "source": {
                "type": "url",
                "url": f"generated/images/{filename}",
                "media_type": "image/jpeg",
            },
        }
    ]


@pytest.mark.asyncio
async def test_project_stream_sends_only_this_turn_relative_image() -> None:
    """Full-history tool results must not replay prior images onto IM."""
    import base64
    from types import SimpleNamespace

    from langchain_core.messages import ToolMessage
    from octop_gateway.models import ImageContent, MessageEventType

    from octop.infra.gateway.process.stream_project import project_stream

    with tempfile.TemporaryDirectory() as ws:
        workspace = _default_virtual_workspace(ws)
        old_bytes = b"old-image"
        new_bytes = b"new-image"
        await workspace.aupload_bytes("generated/images/old.jpg", old_bytes)
        await workspace.aupload_bytes("generated/images/new.jpg", new_bytes)
        old = ToolMessage(
            content=_image_block("old.jpg"),
            name="send_file_to_user",
            tool_call_id="old-a",
        )
        live = ToolMessage(
            content=_image_block("new.jpg"),
            name="send_file_to_user",
            tool_call_id="live-d",
        )

        async def _stream(*_args: object, **_kwargs: object):
            yield {"type": "tool_result", "messages": [old]}
            yield {
                "type": "tool_call_chunk",
                "id": "live-d",
                "name": "send_file_to_user",
                "args": "{}",
                "index": 0,
            }
            yield {"type": "tool_result", "messages": [old, live]}

        manager = SimpleNamespace(
            stream=_stream,
            get_agent=lambda _agent_id: SimpleNamespace(workspace=workspace),
        )
        events = [event async for event in project_stream(manager, "agent-1", {})]
        images = [
            part
            for event in events
            if event.type == MessageEventType.MESSAGE
            for part in event.content
            if isinstance(part, ImageContent)
        ]
        assert len(images) == 1
        assert images[0].url == ""
        assert images[0].data == base64.b64encode(new_bytes).decode("ascii")


@pytest.mark.asyncio
async def test_project_stream_drops_media_when_tool_call_has_no_id() -> None:
    from types import SimpleNamespace

    from langchain_core.messages import ToolMessage
    from octop_gateway.models import ImageContent, MessageEventType

    from octop.infra.gateway.process.stream_project import project_stream

    with tempfile.TemporaryDirectory() as ws:
        workspace = _workspace(ws)
        await workspace.aupload_bytes("generated/images/new.jpg", b"new-image")
        live = ToolMessage(
            content=_image_block("new.jpg"),
            name="send_file_to_user",
            tool_call_id="live-d",
        )

        async def _stream(*_args: object, **_kwargs: object):
            yield {
                "type": "tool_call_chunk",
                "id": "",
                "name": "send_file_to_user",
                "args": "{}",
                "index": 0,
            }
            yield {"type": "tool_result", "messages": [live]}

        manager = SimpleNamespace(
            stream=_stream,
            get_agent=lambda _agent_id: SimpleNamespace(workspace=workspace),
        )
        events = [event async for event in project_stream(manager, "agent-1", {})]
        images = [
            part
            for event in events
            if event.type == MessageEventType.MESSAGE
            for part in event.content
            if isinstance(part, ImageContent)
        ]
        assert images == []


@pytest.mark.asyncio
async def test_managed_send_file_marker_pushes_without_the_tool_name() -> None:
    with tempfile.TemporaryDirectory() as ws:
        report = Path(ws) / "report.txt"
        report.write_text("hello", encoding="utf-8")
        workspace = _workspace(ws)
        payload = json.dumps(
            {
                "type": "file",
                "path": "report.txt",
                "filename": "report.txt",
                "octop_delivery": "send_file_to_user",
                "source": {"type": "url", "url": report.as_uri(), "media_type": "text/plain"},
            }
        )
        frames = [
            frame
            async for frame in attachment_frames_from_tool_result(
                {"messages": [{"name": "octop-files_send_file_to_user", "content": payload}]},
                agent_id="agent-1",
                workspace=workspace,
            )
        ]
        assert len(frames) == 1
        assert frames[0]["filename"] == "report.txt"

        skipped = [
            frame
            async for frame in attachment_frames_from_tool_result(
                {
                    "messages": [
                        {
                            "name": "write_file",
                            "content": payload.replace(
                                '"octop_delivery": "send_file_to_user"', '"octop_delivery": "no"'
                            ),
                        }
                    ]
                },
                agent_id="agent-1",
                workspace=workspace,
            )
        ]
        assert skipped == []


def test_history_attachments_keep_the_live_delivery_path() -> None:
    payload = json.dumps(
        {
            "type": "file",
            "path": "/agents/host/deck.pptx",
            "filename": "deck.pptx",
            "source": {
                "type": "url",
                "url": "file:///agents/host/deck.pptx",
                "media_type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            },
        }
    )
    live = history_attachments_from_chunk(
        {
            "messages": [
                {"tool_call_id": "old", "name": "send_file_to_user", "content": payload},
                {
                    "tool_call_id": "live",
                    "name": "write_file",
                    "content": payload,
                },
            ]
        }
    )
    assert live == [
        {
            "type": "file",
            "filename": "deck.pptx",
            "workspace_path": "/agents/host/deck.pptx",
            "media_type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        }
    ]
    assert merge_history_attachments(live, live) == live


def test_enrich_history_tool_media_skips_plain_text_inference_for_non_delivery_tools() -> None:
    """History reload must not turn ls / execute / read_file image paths into image blocks."""
    from octop.api.routers.chat.serialize import _enrich_history_tool_media

    ls_output = "/Users/alice/.octop/agents/A1/outbound/old_chart.png\nfile: /tmp/old_shot.png"
    shot_output = "Screenshot saved to /Users/alice/.octop/agents/A1/outbound/screen.png"
    messages = [
        {
            "role": "tool",
            "content": [
                {"type": "tool_result", "id": "c1", "name": "ls", "output": ls_output},
                {"type": "tool_result", "id": "c2", "name": "execute", "output": ls_output},
                {
                    "type": "tool_result",
                    "id": "c3",
                    "name": "desktop_screenshot",
                    "output": shot_output,
                },
            ],
        }
    ]

    enriched = _enrich_history_tool_media(messages, agent_id="A1")
    blocks = enriched[0]["content"]
    assert blocks[0]["output"] == ls_output
    assert blocks[1]["output"] == ls_output
    parsed_shot = json.loads(blocks[2]["output"])
    assert isinstance(parsed_shot, list)
    assert parsed_shot[1]["type"] == "image"


@pytest.mark.asyncio
async def test_inline_base64_image_offloaded_to_workspace_preview_url(tmp_path: Path) -> None:
    import base64

    from langchain_core.messages import ToolMessage

    raw_png = b"\x89PNG\r\n\x1a\n" + b"x" * 2048
    encoded = base64.b64encode(raw_png).decode("ascii")
    workspace = _workspace(str(tmp_path))

    msg_v1 = ToolMessage(
        content=[{"type": "image", "base64": encoded, "mime_type": "image/png"}],
        name="desktop_screenshot",
        tool_call_id="tc_1",
    )
    msg_source = {
        "name": "desktop_screenshot",
        "content": [
            {
                "type": "image",
                "source": {"type": "base64", "media_type": "image/jpeg", "data": encoded},
            }
        ],
    }

    enriched = await enrich_tool_result_with_backend(
        {"type": "tool_result", "messages": [msg_v1, msg_source]},
        agent_id="A1",
        workspace=workspace,
    )

    # Original ToolMessage is untouched for the LLM graph state.
    assert msg_v1.content[0]["base64"] == encoded  # type: ignore[index]

    out_v1 = enriched["messages"][0].content[0]
    assert "base64" not in out_v1
    assert out_v1["preview_url"].startswith("/api/agents/A1/media/preview?")
    assert out_v1["path"].startswith("outbound/")
    assert (tmp_path / out_v1["path"]).read_bytes() == raw_png

    out_src = enriched["messages"][1]["content"][0]
    assert out_src["source"]["type"] == "url"
    assert "data" not in out_src["source"]
    assert out_src["preview_url"].startswith("/api/agents/A1/media/preview?")

    frames = [
        f
        async for f in attachment_frames_from_tool_result(
            enriched,
            agent_id="A1",
            workspace=workspace,
        )
    ]
    assert len(frames) == 2
    assert all("data" not in f and f["preview_url"].startswith("/api/agents/A1/") for f in frames)


@pytest.mark.asyncio
async def test_enrich_tool_result_clears_artifact_on_copy_only(tmp_path: Path) -> None:
    from langchain_core.messages import ToolMessage

    workspace = _workspace(str(tmp_path))
    msg = ToolMessage(
        content="ok",
        artifact={"raw_image": "A" * 500_000},
        name="get_app_state",
        tool_call_id="tc_art",
    )
    enriched = await enrich_tool_result_with_backend(
        {"type": "tool_result", "messages": [msg]},
        agent_id="A1",
        workspace=workspace,
    )
    assert msg.artifact == {"raw_image": "A" * 500_000}
    assert enriched["messages"][0].artifact is None


def test_slim_state_chunk_strips_message_bodies_and_keeps_usage_meta() -> None:
    from langchain_core.messages import AIMessage, ToolMessage

    from octop.infra.gateway.process.stream_project import slim_state_chunk_for_dashboard

    huge_b64 = "B" * 2_000_000
    tool_msg = ToolMessage(
        content=[{"type": "image", "base64": huge_b64, "mime_type": "image/png"}],
        name="get_app_state",
        tool_call_id="tc_big",
        id="msg_tool",
    )
    ai_msg = AIMessage(
        content="thinking",
        id="msg_ai",
        usage_metadata={"input_tokens": 1234, "output_tokens": 56, "total_tokens": 1290},
        additional_kwargs={"context_usage": {"decision_saved": 3}, "other": "drop"},
    )

    for ctype in ("state_update", "state_snapshot"):
        chunk = {
            "type": ctype,
            "node": "CheckpointTsMiddleware.before_model",
            "data": {"messages": [tool_msg, ai_msg]},
        }
        slim = slim_state_chunk_for_dashboard(chunk)

        # Original messages untouched.
        assert tool_msg.content[0]["base64"] == huge_b64  # type: ignore[index]
        slim_msgs = slim["data"]["messages"]
        assert slim_msgs[0] == {"id": "msg_tool"}
        assert slim_msgs[1] == {
            "id": "msg_ai",
            "usage_metadata": {"input_tokens": 1234, "output_tokens": 56, "total_tokens": 1290},
            "additional_kwargs": {"context_usage": {"decision_saved": 3}},
        }
