"""Manage Tencent Cloud CLS tracing configuration."""

from __future__ import annotations

import asyncio
import json
import locale
import os
import sys
from collections.abc import Coroutine
from typing import TYPE_CHECKING, Any

import click
import httpx

from octop.cli.support.ctx import json_output_enabled
from octop.i18n import lookup, normalize_locale, tr
from octop.infra.agents.settings.cls_observability import (
    CLS_METADATA,
    ClsMetadata,
    ClsObservabilitySettingsStore,
    parse_cls_endpoint,
)
from octop.infra.errors import OctopError

if TYPE_CHECKING:
    from octop.infra.agents.manager import AgentManager


def _locale() -> str:
    return normalize_locale(locale.getlocale()[0])


def _msg(key: str, **values: object) -> str:
    return tr(f"cls_cli.{key}", _locale(), **values)


class _ClsGroup(click.Group):
    """CLS command group with ``configure`` kept as a hidden alias for ``config``."""

    def get_command(self, ctx: click.Context, cmd_name: str) -> click.Command | None:
        if cmd_name == "configure":
            cmd_name = "config"
        return super().get_command(ctx, cmd_name)


@click.group("cls", cls=_ClsGroup)
@click.option(
    "--server-url",
    envvar="OCTOP_SERVER_URL",
    default="http://127.0.0.1:8088",
    show_default=True,
    help="Octop server URL. Pass this option explicitly to configure a running server.",
)
@click.pass_context
def cls_group(ctx: click.Context, server_url: str) -> None:
    """Manage Tencent Cloud CLS tracing."""
    if ctx.invoked_subcommand == "send-test-trace":
        if ctx.get_parameter_source("server_url") == click.core.ParameterSource.COMMANDLINE:
            raise click.UsageError(_msg("test_trace_local"))
        return
    if ctx.invoked_subcommand in {"config", "configure"} and (
        ctx.get_parameter_source("server_url") != click.core.ParameterSource.COMMANDLINE
    ):
        ctx.obj = None
        return
    ctx.obj = ctx.with_resource(
        httpx.Client(base_url=server_url, timeout=60.0, headers={"Accept-Language": _locale()})
    )


def _request(
    client: httpx.Client, method: str, suffix: str = "", body: dict[str, Any] | None = None
) -> dict[str, Any]:
    if "Authorization" not in client.headers:
        token = os.environ.get("OCTOP_ACCESS_TOKEN", "").strip()
        if not token:
            if not sys.stdin.isatty():
                raise click.ClickException(_msg("token_required"))
            token = click.prompt(_msg("token"), hide_input=True, err=True)
        client.headers["Authorization"] = f"Bearer {token}"
    try:
        resp = client.request(method, f"api/admin/observability/cls{suffix}", json=body)
    except httpx.RequestError as exc:
        raise click.ClickException(_msg("connection", reason=str(exc))) from exc
    try:
        data = resp.json()
    except ValueError:
        data = None
    if not resp.is_success:
        error = data.get("error") if isinstance(data, dict) else None
        message = error.get("message") if isinstance(error, dict) else resp.reason_phrase
        raise click.ClickException(f"HTTP {resp.status_code}: {message}")
    if not isinstance(data, dict):
        raise click.ClickException(_msg("invalid_response"))
    return data


def _display(data: dict[str, Any]) -> None:
    if json_output_enabled():
        click.echo(json.dumps(data, ensure_ascii=False, indent=2))
        return
    for field, value in data.items():
        if value is None:
            value = _msg("unchecked")
        elif isinstance(value, bool):
            value = _msg("yes" if value else "no")
        label = lookup(f"cls_cli.{field}", _locale()) or field
        click.echo(f"{label}: {value}")


@cls_group.command("show")
@click.pass_obj
def show(client: httpx.Client) -> None:
    """Show effective CLS settings, including environment-based deployments."""
    cfg = _request(client, "GET", "/effective")
    cfg.pop("application_created", None)
    cfg["source"] = "environment" if cfg["active_backend"] == "cls_env" else "database"
    _display(cfg)


@cls_group.command("test")
@click.pass_obj
def test_connection(client: httpx.Client) -> None:
    """Check the management API and probe the configured OTLP trace endpoint."""
    result = _request(client, "POST", "/effective/test")
    _display(result)
    if not result["ok"]:
        raise click.exceptions.Exit(1)


def _env_aksk_credentials() -> dict[str, str]:
    sid = os.environ.get("TENCENTCLOUD_SECRET_ID", "").strip()
    key = os.environ.get("TENCENTCLOUD_SECRET_KEY", "").strip()
    if not sid and not key:
        return {}
    if not sid or not key:
        raise click.UsageError(_msg("pair_required"))
    if os.environ.get("TENCENTCLOUD_TOKEN", "").strip():
        raise click.UsageError(_msg("sts"))
    return {"secret_id": sid, "secret_key": key}


def _credentials(
    current: dict[str, Any],
    wizard: bool,
    *,
    auth_mode: str | None,
    api_key: str | None,
    env_aksk: dict[str, str],
    new_app: bool,
) -> tuple[str, dict[str, str]]:
    supplied_api_key = (api_key or "").strip()

    # Precedence follows Tencent Cloud CLS docs: API Key > AK/SK, unless --new or --auth-mode aksk.
    if auth_mode == "api_key" or (not new_app and auth_mode is None and supplied_api_key):
        if supplied_api_key:
            return "api_key", {"api_key": supplied_api_key}
        saved_api_key = bool(current.get("api_key_set"))
        if saved_api_key and not wizard:
            return "api_key", {}
        if saved_api_key and not click.confirm(
            _msg("replace_api_key", masked=current.get("api_key_masked") or "****"),
            default=False,
            err=True,
        ):
            return "api_key", {}
        if not wizard and not sys.stdin.isatty():
            raise click.UsageError(_msg("api_key_required"))
        return "api_key", {"api_key": click.prompt("CLS API Key", hide_input=True, err=True)}

    if env_aksk:
        return "aksk", env_aksk

    if auth_mode == "aksk" or new_app:
        saved_pair = bool(current.get("secret_id_set") and current.get("secret_key_set"))
        if saved_pair and not wizard:
            return "aksk", {}
        if saved_pair and not click.confirm(
            _msg("replace_keys", masked=current.get("secret_id_masked") or "****"),
            default=False,
            err=True,
        ):
            return "aksk", {}
        if not wizard and not sys.stdin.isatty():
            raise click.UsageError(_msg("pair_required"))
        return "aksk", {
            "secret_id": click.prompt("SecretId", hide_input=True, err=True),
            "secret_key": click.prompt("SecretKey", hide_input=True, err=True),
        }

    saved_mode = current.get("auth_mode") or "aksk"
    saved_api_key = bool(current.get("api_key_set"))
    saved_pair = bool(current.get("secret_id_set") and current.get("secret_key_set"))
    has_saved = saved_api_key if saved_mode == "api_key" else saved_pair
    if has_saved and not wizard:
        return saved_mode, {}
    if has_saved:
        confirm_msg = (
            _msg("replace_api_key", masked=current.get("api_key_masked") or "****")
            if saved_mode == "api_key"
            else _msg("replace_keys", masked=current.get("secret_id_masked") or "****")
        )
        if not click.confirm(confirm_msg, default=False, err=True):
            return saved_mode, {}
    if not wizard and not sys.stdin.isatty():
        raise click.UsageError(_msg("pair_required"))

    chosen_mode = click.prompt(
        _msg("auth_mode_prompt"),
        type=click.Choice(["api_key", "aksk"]),
        default=saved_mode if has_saved else "api_key",
        err=True,
    )
    if chosen_mode == "api_key":
        return "api_key", {"api_key": click.prompt("CLS API Key", hide_input=True, err=True)}
    return "aksk", {
        "secret_id": click.prompt("SecretId", hide_input=True, err=True),
        "secret_key": click.prompt("SecretKey", hide_input=True, err=True),
    }


def _run_cls_action[T](action: Coroutine[Any, Any, T]) -> T:
    try:
        return asyncio.run(action)
    except OctopError as exc:
        raise click.ClickException(exc.message) from exc


def _choose_application(
    target: httpx.Client | AgentManager,
    region: str,
    credentials: dict[str, str],
    access_type: str | None,
) -> dict[str, Any]:
    if isinstance(target, httpx.Client):
        result = _request(
            target,
            "POST",
            "/applications/list",
            {"region": region, "access_type": access_type, **credentials},
        )
        applications = result["applications"]
    else:
        apps_from_cloud = _run_cls_action(
            target.cls_observability.list_applications(
                region=region, access_type=access_type, **credentials
            )
        )
        applications = [app.to_dict() for app in apps_from_cloud]
    apps = [app for app in applications if app["topic_id"]]
    if not apps:
        raise click.ClickException(_msg("no_apps"))
    for index, app in enumerate(apps, 1):
        click.echo(
            f"{index}. {app['application_name']} ({app['access_type']}, {app['topic_id']})",
            err=True,
        )
    index = click.prompt(_msg("select_app"), type=click.IntRange(1, len(apps)), err=True)
    return dict(apps[index - 1])


def _parse_metadata(
    _ctx: click.Context, _param: click.Parameter, value: str | None
) -> ClsMetadata | None:
    if value is None:
        return None
    try:
        return CLS_METADATA.validate_json(value)
    except ValueError as exc:
        raise click.BadParameter(_msg("invalid_metadata")) from exc


@cls_group.command("send-test-trace")
@click.option(
    "--metadata",
    metavar="JSON",
    callback=_parse_metadata,
    help="Override saved custom fields for this test only.",
)
def send_test_trace(metadata: ClsMetadata | None) -> None:
    """Send a single synthetic trace using the locally saved CLS configuration."""
    from octop.cli.support.db import open_cli_services

    with open_cli_services() as services:
        store = ClsObservabilitySettingsStore(
            settings_repo=services.repos.settings_repo,
            secret_repo=services.repos.secret_repo,
        )
        try:
            result = store.send_test_trace(metadata=metadata, locale=_locale())
        except OctopError as exc:
            raise click.ClickException(exc.message) from exc
    _display(result)


@cls_group.command("config")
@click.option(
    "--new", "new_app", is_flag=True, help="Create or reuse a matching AgentObs application."
)
@click.option("--existing", is_flag=True, help="Bind an existing Trace Topic.")
@click.option(
    "--auth-mode",
    type=click.Choice(["api_key", "aksk"]),
    default=None,
    help="Authentication method: api_key (x-cls-apikey) or aksk (SecretId/SecretKey).",
)
@click.option(
    "--cls-endpoint",
    "cls_endpoint",
    envvar="CLS_ENDPOINT",
    default=None,
    help="CLS endpoint (e.g. ap-guangzhou.cls.tencentcs.com or https://.../v1/traces).",
)
@click.option(
    "--cls-topic-id",
    "--topic-id",
    "topic_id",
    help="Trace Topic ID for API Key or --existing mode.",
)
@click.option(
    "--cls-api-key",
    "--api-key",
    "api_key",
    envvar="CLS_API_KEY",
    default=None,
    help="Tencent Cloud CLS API Key (cls_ik_..., or set CLS_API_KEY).",
)
@click.option("--region", help="Tencent Cloud region.")
@click.option("--app-name", help="AgentObs application / service name.")
@click.option("--access-type", type=click.Choice(["Agent", "Langfuse"]))
@click.option("--internal/--public", default=None, help="Use the internal or public endpoint.")
@click.option("--mask-content/--no-mask-content", default=None, help="Mask trace content.")
@click.option(
    "--metadata",
    metavar="JSON",
    callback=_parse_metadata,
    help="Replace custom fields on every CLS span with a flat JSON object. Use '{}' to clear.",
)
@click.pass_context
def configure(
    ctx: click.Context,
    new_app: bool,
    existing: bool,
    auth_mode: str | None,
    cls_endpoint: str | None,
    topic_id: str | None,
    api_key: str | None,
    region: str | None,
    app_name: str | None,
    access_type: str | None,
    internal: bool | None,
    mask_content: bool | None,
    metadata: ClsMetadata | None,
) -> None:
    """Save CLS settings locally for the next Octop start. Omit the mode for the wizard."""
    if new_app and existing:
        raise click.UsageError(_msg("mode_conflict"))
    if new_app and topic_id is not None:
        raise click.UsageError(_msg("topic_conflict"))
    metadata_only = metadata is not None and not any(
        ctx.get_parameter_source(name) == click.core.ParameterSource.COMMANDLINE
        for name in ctx.params
        if name != "metadata"
    )
    # A metadata-only edit must not rotate credentials or rebind the endpoint via shell defaults.
    if metadata_only:
        cls_endpoint = api_key = None
    cleaned_api_key = (api_key or "").strip() or None
    api_key_from_flag = (
        ctx.get_parameter_source("api_key") == click.core.ParameterSource.COMMANDLINE
    )
    endpoint_from_flag = (
        ctx.get_parameter_source("cls_endpoint") == click.core.ParameterSource.COMMANDLINE
    )
    region_from_flag = ctx.get_parameter_source("region") == click.core.ParameterSource.COMMANDLINE
    if new_app and (auth_mode == "api_key" or api_key_from_flag):
        raise click.UsageError(_msg("new_requires_aksk"))
    if auth_mode == "aksk" and api_key_from_flag:
        raise click.UsageError(_msg("api_key_mode_conflict"))

    endpoint_override: str | None = "" if region_from_flag else None
    cleaned_endpoint = (cls_endpoint or "").strip()
    if cleaned_endpoint and (endpoint_from_flag or not region_from_flag):
        try:
            parsed_ep = parse_cls_endpoint(cleaned_endpoint)
        except OctopError as exc:
            raise click.UsageError(str(exc)) from exc
        if (
            parsed_ep.region
            and region_from_flag
            and region
            and region.strip().lower() != parsed_ep.region
        ):
            raise click.UsageError(_msg("endpoint_region_conflict"))
        if (
            not parsed_ep.is_custom
            and internal is not None
            and internal != parsed_ep.use_internal_endpoint
        ):
            raise click.UsageError(_msg("endpoint_internal_conflict"))
        if parsed_ep.is_custom:
            endpoint_override = parsed_ep.endpoint
            if not region and parsed_ep.region:
                region = parsed_ep.region
        else:
            endpoint_override = ""
            region = parsed_ep.region
            internal = parsed_ep.use_internal_endpoint

    wizard = not (new_app or existing or topic_id is not None or metadata_only)
    # Take the invoking process's credentials before loading the service environment.
    env_aksk = {} if metadata_only else _env_aksk_credentials()
    target: httpx.Client | AgentManager
    if ctx.obj is None:
        from octop.cli.support.db import open_cli_services
        from octop.infra.agents.manager import AgentManager

        services = ctx.with_resource(open_cli_services())
        target = AgentManager(repos=services.repos, paths=services.paths, config=services.config)
        stored = target.cls_observability.load().to_dict()
        backend, effective = target.effective_cls_settings()
        current = effective.to_dict()
        if endpoint_override is None and effective.custom_endpoint:
            endpoint_override = effective.custom_endpoint
            region = effective.region
    else:
        target = ctx.obj
        stored = _request(ctx.obj, "GET")
        backend = stored["active_backend"]
        current = _request(ctx.obj, "GET", "/effective") if backend == "cls_env" else stored
        if metadata is not None and "metadata" not in stored:
            raise click.ClickException(_msg("metadata_unsupported"))
    if metadata_only:
        if backend != "cls" or not stored["configured"]:
            raise click.UsageError(_msg("metadata_unbound"))
        topic_id = stored["topic_id"]
        if stored["endpoint"] and parse_cls_endpoint(stored["endpoint"]).is_custom:
            endpoint_override = stored["endpoint"]
    if wizard:
        if auth_mode == "api_key" or (auth_mode is None and cleaned_api_key):
            new_app = False
        else:
            mode = click.prompt(
                _msg("mode"),
                type=click.Choice(["new", "existing"]),
                default="existing" if current["topic_id"] else "new",
                err=True,
            )
            new_app = mode == "new"
    default_region = current["region"] or "ap-guangzhou"
    if wizard and region is None and not endpoint_override:
        region = click.prompt(_msg("region"), default=default_region, err=True)
    if endpoint_override:
        region = (region or "").strip().lower()
    else:
        region = (region or default_region).strip().lower()
    resolved_auth_mode, credentials = _credentials(
        stored,
        wizard,
        auth_mode=auth_mode,
        api_key=cleaned_api_key,
        env_aksk=env_aksk,
        new_app=new_app,
    )
    default_name = current["application_name"]
    if new_app and wizard and app_name is None:
        app_name = click.prompt(_msg("application_name"), default=default_name, err=True)

    app_id = ""
    if not new_app:
        old_topic = current["topic_id"] if region == current["region"] else ""
        if topic_id is None and (wizard or sys.stdin.isatty()):
            if resolved_auth_mode == "api_key":
                topic_id = click.prompt("Trace Topic ID", default=old_topic or None, err=True)
            else:
                method = click.prompt(
                    _msg("binding"),
                    type=click.Choice(["topic", "list"]),
                    default="topic",
                    err=True,
                )
                if method == "list":
                    app = _choose_application(target, region, credentials, access_type)
                    app_id, topic_id = app["application_id"], app["topic_id"]
                    app_name, access_type = app["application_name"], app["access_type"]
                else:
                    topic_id = click.prompt("Trace Topic ID", default=old_topic or None, err=True)
        if not topic_id or not topic_id.strip():
            raise click.UsageError(_msg("topic_required"))
        topic_id = topic_id.strip()
        if not app_id and topic_id == old_topic:
            app_id = current["application_id"]

    if backend == "langfuse":
        click.echo(_msg("switch_backend"), err=True)
    body: dict[str, Any] = {
        "enabled": True,
        "auth_mode": resolved_auth_mode,
        "region": region,
        "application_name": app_name or default_name,
        "application_id": app_id,
        "topic_id": topic_id or "",
        "auto_create_app": new_app,
        "access_type": access_type or current["access_type"],
        "use_internal_endpoint": current["use_internal_endpoint"] if internal is None else internal,
        "mask_content": current["mask_content"] if mask_content is None else mask_content,
        **credentials,
    }
    if endpoint_override is not None:
        body["endpoint"] = endpoint_override
    if metadata is not None:
        body["metadata"] = metadata
    if isinstance(target, httpx.Client):
        saved = _request(target, "PUT", body=body)
    else:
        cfg, provisioned = _run_cls_action(target.save_cls(**body))
        saved = {
            **cfg.to_dict(),
            "active_backend": target.active_observability_backend(),
            "application_created": bool(provisioned and provisioned.created),
            "restart_required": True,
        }
    action = "bound"
    if new_app:
        action = "created" if saved["application_created"] else "reused"
    if json_output_enabled():
        click.echo(json.dumps({"action": action, **saved}, ensure_ascii=False, indent=2))
    else:
        click.echo(
            _msg(
                action,
                name=saved["application_name"],
                region=saved["region"] or saved["endpoint"],
                topic=saved["topic_id"],
            )
        )

        if not isinstance(target, httpx.Client):
            click.echo(_msg("restart_required"))


@cls_group.command("create-api-key")
@click.option("--region", help="Tencent Cloud region (defaults to saved region).")
@click.option(
    "--application-id",
    help="CLS AgentObs ApplicationId (defaults to saved application_id).",
)
@click.option(
    "--name",
    "api_key_name",
    default="",
    help="Optional API Key name (max 128 characters).",
)
@click.pass_obj
def create_api_key(
    client: httpx.Client,
    region: str | None,
    application_id: str | None,
    api_key_name: str,
) -> None:
    """Create a CLS AgentObs API Key for an application via CreateApiKey."""
    credentials = _env_aksk_credentials()
    payload: dict[str, Any] = {
        "region": region,
        "application_id": application_id,
        "api_key_name": api_key_name,
        **credentials,
    }
    created = _request(client, "POST", "/api-keys", body=payload)
    _display(created)
