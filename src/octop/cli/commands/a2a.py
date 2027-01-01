"""Serve one Octop expert or delegate to a pinned A2A peer."""

from __future__ import annotations

import asyncio
import json
import locale
import os
from pathlib import Path
from typing import Any

import click
import httpx
from a2a.utils.errors import A2AError
from a2a.utils.signing import SignatureVerificationError
from google.protobuf.json_format import ParseError

from octop.i18n import normalize_locale, tr
from octop.infra.a2a.client import BINDINGS, METHODS, call, peer_url, send, task
from octop.infra.errors import OctopError


def _msg(key: str) -> str:
    return tr(f"a2a_cli.{key}", normalize_locale(locale.getlocale()[0]))


class _Group(click.Group):
    def invoke(self, ctx: click.Context) -> Any:
        try:
            return super().invoke(ctx)
        except (
            A2AError,
            SignatureVerificationError,
            ParseError,
            OSError,
            httpx.HTTPError,
            httpx.InvalidURL,
            ValueError,
            OctopError,
        ) as exc:
            raise click.ClickException(f"{_msg('failed')} ({type(exc).__name__})") from exc


@click.group(cls=_Group)
@click.option("--binding", type=click.Choice(BINDINGS), help="Select a client transport.")
@click.option(
    "--grpc-peer-port",
    type=click.IntRange(1, 65535),
    help="Allow this gRPC port on the discovery host.",
)
@click.option(
    "--verify-key",
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help="Require ES256 card signatures using this pinned PEM public key or certificate.",
)
@click.option(
    "--ca-cert",
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help="Trust a private CA certificate for HTTPS and gRPC.",
)
@click.pass_context
def a2a(
    ctx: click.Context,
    binding: str | None,
    grpc_peer_port: int | None,
    verify_key: Path | None,
    ca_cert: Path | None,
) -> None:
    """Serve an expert or contact a remote A2A agent."""
    ctx.obj = {
        "binding": binding,
        "ca_cert": ca_cert.read_bytes() if ca_cert else None,
        "grpc_port": grpc_peer_port,
        "verify_key": verify_key,
    }


@a2a.command()
@click.option(
    "--agent",
    "expert_id",
    required=True,
    help="Owned, enabled native expert, managed expert, or team ID.",
)
@click.option("--port", type=click.IntRange(1, 65535), default=9001, show_default=True)
@click.option("--public-url", help="Advertised HTTPS base URL behind a reverse proxy.")
@click.option(
    "--grpc-port", type=click.IntRange(1, 65535), help="Enable gRPC on a separate loopback port."
)
@click.option(
    "--dashboard-port",
    type=click.IntRange(1, 65535),
    help="Serve the Octop dashboard and API on a separate local port for owner approvals.",
)
@click.option(
    "--push-url",
    "push_urls",
    multiple=True,
    help="Allow one exact public HTTPS webhook URL. Repeatable.",
)
@click.option(
    "--publish-skill",
    "publish_skills",
    multiple=True,
    help="List this enabled native skill slug on the authenticated card. Repeatable.",
)
@click.option(
    "--signing-key",
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help="ES256 PEM private key for signing cards.",
)
@click.option(
    "--tls-cert",
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help="PEM certificate chain for HTTPS and gRPC.",
)
@click.option(
    "--tls-key",
    type=click.Path(exists=True, dir_okay=False, path_type=Path),
    help="PEM key for --tls-cert.",
)
def serve(
    expert_id: str,
    port: int,
    public_url: str | None,
    grpc_port: int | None,
    dashboard_port: int | None,
    push_urls: tuple[str, ...],
    publish_skills: tuple[str, ...],
    signing_key: Path | None,
    tls_cert: Path | None,
    tls_key: Path | None,
) -> None:
    """Serve one expert on loopback. Set OCTOP_A2A_SERVER_TOKEN first."""
    from octop.cli.repl.embedded_session import embedded_runtime
    from octop.cli.support.acting import resolve_cli_acting_user_id
    from octop.launch import serve_a2a

    token = os.environ.pop("OCTOP_A2A_SERVER_TOKEN", "")
    if not token:
        raise click.ClickException(_msg("token"))
    scheme = "https" if tls_cert else "http"
    base_url = str(peer_url(public_url or f"{scheme}://127.0.0.1:{port}")).rstrip("/")
    if bool(tls_key) != bool(tls_cert) or (tls_cert and not base_url.startswith("https://")):
        raise ValueError("TLS certificate and key required together")
    if port == grpc_port or any(
        not url.startswith("https://")
        or not httpx.URL(url).host
        or httpx.URL(url).userinfo
        or httpx.URL(url).fragment
        for url in push_urls
    ):
        raise ValueError("Invalid listener configuration")
    key = signing_key.read_bytes() if signing_key else None
    owner_id = resolve_cli_acting_user_id(expert_id)

    async def run() -> None:
        async with embedded_runtime() as server:
            await serve_a2a(
                server,
                expert_id=expert_id,
                owner_id=owner_id,
                port=port,
                base_url=base_url,
                token=token,
                grpc_port=grpc_port,
                dashboard_port=dashboard_port,
                push_urls=push_urls,
                publish_skills=publish_skills,
                signing_key=key,
                tls_cert=tls_cert,
                tls_key=tls_key,
            )

    asyncio.run(run())


@a2a.command("send")
@click.argument("url")
@click.argument("text")
@click.option("--context-id", help="Continue a conversation.")
@click.option("--task-id", help="Reply to a task waiting for input.")
@click.option("--skill", help="Select a published Octop skill by slug.")
@click.option("--stream", is_flag=True, help="Print one JSON event per line.")
@click.option("--no-wait", is_flag=True, help="Request a task ID without waiting for completion.")
@click.pass_obj
def send_cmd(
    options: dict[str, Any],
    url: str,
    text: str,
    context_id: str | None,
    task_id: str | None,
    skill: str | None,
    stream: bool,
    no_wait: bool,
) -> None:
    """Discover URL and send a text message. Optionally set OCTOP_A2A_CLIENT_TOKEN."""

    if stream and no_wait:
        raise click.UsageError(_msg("exclusive"))

    async def run() -> None:
        async for event in send(
            url,
            os.getenv("OCTOP_A2A_CLIENT_TOKEN"),
            text,
            context_id=context_id,
            task_id=task_id,
            skill=skill,
            stream=stream,
            no_wait=no_wait,
            **options,
        ):
            click.echo(json.dumps(event, ensure_ascii=False))

    asyncio.run(run())


@a2a.command("task")
@click.argument("url")
@click.argument("task_id")
@click.option("--cancel", is_flag=True, help="Request cancellation.")
@click.pass_obj
def task_cmd(options: dict[str, Any], url: str, task_id: str, cancel: bool) -> None:
    """Get a task from URL by its ID."""
    result = asyncio.run(
        task(url, os.getenv("OCTOP_A2A_CLIENT_TOKEN"), task_id, cancel=cancel, **options)
    )
    click.echo(json.dumps(result, ensure_ascii=False))


@a2a.command("call")
@click.argument("url")
@click.argument("method", type=click.Choice(METHODS))
@click.option(
    "--params",
    type=click.File("r", encoding="utf-8"),
    help="Request JSON file or - for stdin. Defaults to {}.",
)
@click.pass_obj
def call_cmd(options: dict[str, Any], url: str, method: str, params: Any) -> None:
    """Call any A2A operation using its standard JSON parameters."""
    payload = json.load(params) if params else {}
    if not isinstance(payload, dict):
        raise ValueError("Expected an object")

    async def run() -> None:
        async for event in call(
            url, os.getenv("OCTOP_A2A_CLIENT_TOKEN"), method, payload, **options
        ):
            click.echo(json.dumps(event, ensure_ascii=False))

    asyncio.run(run())


@a2a.command()
@click.argument("url")
@click.pass_obj
def mcp(options: dict[str, Any], url: str) -> None:
    """Expose one pinned remote A2A agent to Octop as a stdio MCP server."""
    from mcp.server.fastmcp import FastMCP

    peer_url(url)
    token = os.getenv("OCTOP_A2A_CLIENT_TOKEN")
    server = FastMCP("octop-a2a")

    @server.tool()
    async def delegate(
        text: str,
        context_id: str | None = None,
        task_id: str | None = None,
        skill: str | None = None,
    ) -> dict[str, Any]:
        """Send text to the configured agent. Supply task_id for a follow-up or skill for a published Octop skill slug."""
        responses = [
            event
            async for event in send(
                url, token, text, context_id=context_id, task_id=task_id, skill=skill, **options
            )
        ]
        return responses[0]

    @server.tool()
    async def get_task(task_id: str) -> dict[str, Any]:
        """Look up a previously delegated task on the configured remote agent."""
        return await task(url, token, task_id, **options)

    @server.tool()
    async def a2a_call(method: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        """Call a standard A2A v1 operation on the configured peer using protobuf JSON."""
        return [event async for event in call(url, token, method, params, **options)]

    server.run(transport="stdio")


@a2a.command()
@click.option("--port", type=click.IntRange(1, 65535), default=9002, show_default=True)
@click.option(
    "--task-id",
    "task_ids",
    multiple=True,
    required=True,
    help="Accept notifications for this task. Repeatable.",
)
def webhook(port: int, task_ids: tuple[str, ...]) -> None:
    """Print authenticated POST /webhook events. Set OCTOP_A2A_WEBHOOK_TOKEN."""
    from octop.launch import receive_a2a_notifications

    token = os.getenv("OCTOP_A2A_WEBHOOK_TOKEN")
    if not token:
        raise click.ClickException(_msg("webhook_token"))
    asyncio.run(
        receive_a2a_notifications(
            port=port,
            token=token,
            notification_token=os.getenv("OCTOP_A2A_NOTIFICATION_TOKEN"),
            task_ids=frozenset(task_ids),
            emit=click.echo,
        )
    )
