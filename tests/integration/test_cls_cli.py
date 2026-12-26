"""Exercise CLS configuration through the local CLI and authenticated HTTP paths."""

from __future__ import annotations

import asyncio
import base64
import json
import os
import socket
import sys
import urllib.error
import urllib.request
from collections.abc import AsyncIterator, Awaitable, Callable
from io import StringIO
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest
import uvicorn
from click.testing import CliRunner
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
    ExportTraceServiceRequest,
    ExportTraceServiceResponse,
)
from tencentcloud.common.exception.tencent_cloud_sdk_exception import TencentCloudSDKException

from octop.cli.main import cli
from octop.infra.agents.settings import cls_observability as cls
from octop.infra.server import OctopServer
from tests.support.app import octop_client

RunCLI = Callable[..., Awaitable[dict[str, Any]]]


@pytest.mark.parametrize(
    "raw",
    [
        "not-json",
        "null",
        "[]",
        '{"a":{}}',
        '{"a":[1]}',
        '{"":1}',
        '{"a":NaN}',
        '{"a":9223372036854775808}',
        json.dumps({"a": "x" * 201}),
    ],
)
def test_invalid_cls_metadata_is_rejected_before_binding(
    raw: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    cloud = MagicMock()
    monkeypatch.setattr(cls, "_call_cls_action", cloud)
    result = CliRunner().invoke(cli, ["cls", "config", "--new", "--metadata", raw])
    assert result.exit_code == 2
    assert "--metadata" in result.output
    cloud.assert_not_called()


def test_send_test_trace_uses_one_off_metadata_and_reports_rejections(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.delenv("OCTOP_ACCESS_TOKEN", raising=False)
    monkeypatch.setenv("LANGFUSE_TRACING_ENABLED", "true")
    runner = CliRunner()
    saved = runner.invoke(
        cli,
        [
            "cls",
            "config",
            "--cls-endpoint",
            "ap-guangzhou.cls.tencentcs.com",
            "--cls-topic-id",
            "test",
            "--cls-api-key",
            "cls_ik_fake_test",
            "--metadata",
            '{"tenant":"original"}',
        ],
    )
    assert saved.exit_code == 0, saved.output
    sent = []
    responses = [
        (200, b""),
        (200, b""),
        (401, b"do not echo"),
        (
            200,
            ExportTraceServiceResponse(partial_success={"rejected_spans": 1}).SerializeToString(),
        ),
    ]

    def post(url: str, *, headers: dict[str, str], content: bytes, timeout: int) -> httpx.Response:
        assert headers["topic_id"] == "test" and headers["x-cls-apikey"] == "cls_ik_fake_test"
        payload = ExportTraceServiceRequest.FromString(content)
        (span,) = payload.resource_spans[0].scope_spans[0].spans
        sent.append(span)
        status, body = responses.pop(0)
        return httpx.Response(status, content=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    args = ["--json", "cls", "send-test-trace"]
    once = runner.invoke(cli, [*args, "--metadata", '{"test_id":"demo"}'])
    assert once.exit_code == 0, (once.output, once.exception)
    assert json.loads(once.output)["trace_id"] == sent[0].trace_id.hex()
    attrs = {a.key: a.value.string_value for a in sent[0].attributes}
    assert attrs["langfuse.trace.metadata.test_id"] == "demo"
    assert "langfuse.trace.metadata.tenant" not in attrs
    assert runner.invoke(cli, args).exit_code == 0
    assert any(
        a.key == "langfuse.trace.metadata.tenant" and a.value.string_value == "original"
        for a in sent[1].attributes
    )
    failed = runner.invoke(cli, args)
    assert failed.exit_code == 1 and "401" in failed.output and "do not echo" not in failed.output
    assert runner.invoke(cli, args).exit_code == 1
    assert not responses


async def test_local_config_is_loaded_at_startup(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.delenv("OCTOP_ACCESS_TOKEN", raising=False)
    monkeypatch.setenv("OCTOP_SERVER_URL", "http://127.0.0.1:1")
    register_tracer = MagicMock()
    monkeypatch.setattr(cls, "register_cls_langfuse_client", register_tracer)
    key = "cls_ik_local_test_1234"
    endpoint = "https://cls-proxy.example:4318/v1/traces"
    result = await asyncio.to_thread(
        CliRunner().invoke,
        cli,
        [
            "--json",
            "cls",
            "config",
            "--cls-endpoint",
            endpoint,
            "--topic-id",
            "first",
            "--cls-api-key",
            key,
        ],
    )
    assert result.exit_code == 0, result.output
    assert key not in result.output
    assert json.loads(result.output)["restart_required"] is True

    # The instance env fallback must not replace the saved endpoint/key on a retry.
    (tmp_path / "env").write_text(
        "CLS_ENDPOINT=ap-beijing.cls.tencentcs.com\nCLS_API_KEY=unused-fallback\n", encoding="utf-8"
    )
    monkeypatch.setenv("CLS_ENDPOINT", "")
    monkeypatch.setenv("CLS_API_KEY", "")
    result = await asyncio.to_thread(
        CliRunner().invoke,
        cli,
        ["--json", "cls", "configure", "--existing", "--topic-id", "second"],
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["api_key_masked"] == "cls_ik_****1234"
    fields = {
        "cls_uin": "12345",
        "user_id": "test-machine",
        "user_name": "demo",
        "agents": "demo-agent",
    }
    result = await asyncio.to_thread(
        CliRunner().invoke,
        cli,
        ["--json", "cls", "config", "--metadata", json.dumps(fields)],
        env={"CLS_ENDPOINT": "ap-shanghai.cls.tencentcs.com", "CLS_API_KEY": "unrelated"},
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["metadata"] == fields
    register_tracer.assert_not_called()

    async with octop_client(tmp_path) as (_, server):
        assert server.app_runtime.agent_registry.active_observability_backend() == "cls"
        options = register_tracer.call_args.kwargs
        assert options["metadata"] == fields
        assert (options["endpoint"], options["topic_id"], options["api_key"]) == (
            endpoint,
            "second",
            key,
        )


def test_local_wizard_lists_and_reuses_provisioned_application(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("OCTOP_HOME", str(tmp_path))
    monkeypatch.delenv("OCTOP_ACCESS_TOKEN", raising=False)
    monkeypatch.setenv("TENCENTCLOUD_SECRET_ID", "test-id")
    monkeypatch.setenv("TENCENTCLOUD_SECRET_KEY", "test-secret")
    application = {
        "ApplicationId": "app-demo",
        "ApplicationName": "demo",
        "AccessType": "Agent",
        "LogTopics": [{"Flag": "trace", "TopicId": "topic-demo"}],
    }
    cloud = MagicMock(
        side_effect=[{"Infos": []}, application, {"Infos": [application]}, {"Infos": [application]}]
    )
    monkeypatch.setattr(cls, "_call_cls_action", cloud)
    flags = ["--json", "cls", "config", "--new", "--app-name", "demo", "--access-type", "Agent"]
    runner = CliRunner()
    for action in ("created", "reused"):
        result = runner.invoke(cli, flags)
        assert result.exit_code == 0, result.output
        assert json.loads(result.output)["action"] == action
    # Use piped input semantics. CliRunner echoes prompt answers to stdout on Windows.
    monkeypatch.setattr(sys, "stdin", StringIO("existing\n\nlist\n1\n"))
    cli.main(args=["--json", "cls", "configure"], standalone_mode=False)
    assert json.loads(capsys.readouterr().out)["application_id"] == "app-demo"


@pytest.fixture
async def run_cls(
    env: tuple[httpx.AsyncClient, OctopServer, dict[str, str]],
) -> AsyncIterator[RunCLI]:
    client, _, auth = env
    app = client._octop_app
    server = uvicorn.Server(uvicorn.Config(app, lifespan="off", log_config=None, access_log=False))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        address = f"http://127.0.0.1:{sock.getsockname()[1]}"
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(10):
                while not server.started:
                    if task.done():
                        await task
                    await asyncio.sleep(0.01)

            async def run(
                *args: str,
                stdin: str = "",
                variables: dict[str, str] | None = None,
                exit_code: int = 0,
                as_json: bool = True,
            ) -> dict[str, Any]:
                child_env = {
                    **os.environ,
                    "OCTOP_SERVER_URL": address,
                    "OCTOP_ACCESS_TOKEN": auth["Authorization"].removeprefix("Bearer "),
                }
                for key in (
                    "CLS_API_KEY",
                    "CLS_ENDPOINT",
                    "TENCENTCLOUD_SECRET_ID",
                    "TENCENTCLOUD_SECRET_KEY",
                    "TENCENTCLOUD_TOKEN",
                ):
                    child_env.pop(key, None)
                proc = await asyncio.create_subprocess_exec(
                    sys.executable,
                    "-m",
                    "octop.cli.main",
                    *(["--json"] if as_json else []),
                    "cls",
                    "--server-url",
                    address,
                    *args,
                    env={**child_env, **(variables or {})},
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                stdout, stderr = await asyncio.wait_for(
                    proc.communicate(stdin.encode()), timeout=30
                )
                assert proc.returncode == exit_code, (stdout, stderr)
                assert b"fake-secret-key" not in stdout + stderr
                assert b"cls_ik_fake_secret_key" not in stdout + stderr
                assert child_env["OCTOP_ACCESS_TOKEN"].encode() not in stdout + stderr
                return (
                    json.loads(stdout)
                    if stdout and as_json
                    else {"output": (stdout + stderr).decode()}
                )

            yield run
        finally:
            server.should_exit = True
            await task


async def test_configure_show_test_both_modes(
    run_cls: RunCLI, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[str] = []
    apps: list[dict[str, Any]] = []
    push_only = False

    def cloud_call(client: object, action: str, params: dict[str, Any]) -> dict[str, Any]:
        calls.append(action)
        if action == "DescribeAgentApplications":
            if push_only:
                raise TencentCloudSDKException(code="UnauthorizedOperation", message="push only")
            return {"Infos": apps}
        assert action == "CreateAgentApplication"
        app = {
            **params,
            "ApplicationId": "app-1",
            "LogTopics": [{"Flag": "trace", "TopicId": "new-topic"}],
        }
        apps.append(app)
        return app

    probes: list[urllib.request.Request] = []

    def probe(req: urllib.request.Request, timeout: int) -> MagicMock:
        probes.append(req)
        response = MagicMock()
        response.__enter__.return_value.status = 200
        return response

    monkeypatch.setattr(cls, "_call_cls_action", cloud_call)
    monkeypatch.setattr(urllib.request, "urlopen", probe)
    incomplete = await run_cls("test", exit_code=1)
    assert incomplete["otlp_ok"] is None and "octop cls config" in incomplete["error"]
    flags = [
        "config",
        "--new",
        "--region",
        "ap-guangzhou",
        "--app-name",
        "demo",
        "--mask-content",
        "--metadata",
        '{"tenant":"demo","batch":3,"trial":true}',
    ]
    saved = await run_cls(
        *flags,
        variables={
            "TENCENTCLOUD_SECRET_ID": "test-credential-id",
            "TENCENTCLOUD_SECRET_KEY": "fake-secret-key",
        },
    )
    assert saved["action"] == "created"
    current = await run_cls("show")
    assert (current["source"], current["active_backend"], current["topic_id"]) == (
        "database",
        "cls",
        "new-topic",
    )
    assert current["secret_key_set"] and current["mask_content"]
    assert saved["metadata"] == current["metadata"] == {"tenant": "demo", "batch": 3, "trial": True}
    assert (await run_cls("test"))["otlp_ok"]
    assert probes[-1].get_header("Topic_id") == "new-topic"
    assert (await run_cls(*flags))["action"] == "reused"
    assert calls.count("CreateAgentApplication") == 1

    # Wizard: accept the existing mode/region and saved credentials, then pick an application.
    selected = await run_cls("configure", stdin="\n\n\nlist\n1\n")
    assert (selected["action"], selected["application_id"]) == ("bound", "app-1")
    assert selected["metadata"] == saved["metadata"]
    cleared = await run_cls("config", "--metadata", "{}")
    assert cleared["metadata"] == {} and cleared["mask_content"]
    changed = await run_cls("config", "--metadata", '{"tenant":"other"}')
    assert changed["metadata"] == {"tenant": "other"}

    push_only = True
    before = calls.copy()
    bound = await run_cls(
        "configure", "--existing", "--topic-id", "my-topic", "--region", "ap-shanghai"
    )
    assert bound["action"] == "bound" and bound["application_id"] == ""
    assert bound["metadata"] == {}
    assert calls == before
    # A failed cloud-side provision must leave the working Topic binding intact.
    await run_cls(*flags, exit_code=1)
    current = await run_cls("show")
    assert (current["topic_id"], current["region"]) == ("my-topic", "ap-shanghai")
    assert current["mask_content"]
    result = await run_cls("test")
    assert result["ok"] and result["otlp_ok"] and result["api_ok"] is None
    assert probes[-1].get_header("Topic_id") == "my-topic"
    assert "my-topic" in (await run_cls("show", as_json=False))["output"]

    def reject(req: urllib.request.Request, timeout: int) -> None:
        raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, None)

    monkeypatch.setattr(urllib.request, "urlopen", reject)
    failed = await run_cls("test", exit_code=1)
    assert not failed["otlp_ok"] and "403" in failed["error"]

    def bad_credentials(*args: object) -> None:
        raise TencentCloudSDKException(code="AuthFailure", message="invalid key")

    monkeypatch.setattr(cls, "_call_cls_action", bad_credentials)
    failed = await run_cls("test", exit_code=1)
    assert not failed["api_ok"] and "AuthFailure" in failed["error"]
    assert (
        "401"
        in (await run_cls("show", variables={"OCTOP_ACCESS_TOKEN": "invalid"}, exit_code=1))[
            "output"
        ]
    )
    await run_cls("configure", "--existing", "--new", exit_code=2)
    await run_cls("configure", "--new", "--topic-id", "ambiguous", exit_code=2)


async def test_show_and_test_use_server_environment(
    run_cls: RunCLI, monkeypatch: pytest.MonkeyPatch
) -> None:
    for key, value in {
        "OCTOP_AGENTOBS_ENABLED": "true",
        "CLS_DEFAULT_REGION": "ap-shanghai",
        "CLS_TOPIC_ID": "env-topic",
        "CLS_ACCESS_TYPE": "Agent",
        "CLS_USE_INTERNAL_ENDPOINT": "true",
        "CLS_MASK_CONTENT": "true",
        "TENCENTCLOUD_SECRET_ID": "server-credential",
        "TENCENTCLOUD_SECRET_KEY": "fake-secret-key",
        "TENCENTCLOUD_TOKEN": "server-sts",
    }.items():
        monkeypatch.setenv(key, value)
    current = await run_cls("show")
    assert current["configured"] and current["active_backend"] == "cls_env"
    assert (current["source"], current["topic_id"]) == ("environment", "env-topic")
    assert current["mask_content"] and current["use_internal_endpoint"]
    assert current["secret_id_masked"] == "serv****tial"
    monkeypatch.setattr(cls, "_call_cls_action", lambda *args: {})

    def probe(req: urllib.request.Request, timeout: int) -> MagicMock:
        assert req.full_url == "https://ap-shanghai.cls.tencentyun.com/v1/traces"
        assert req.get_header("Topic_id") == "env-topic"
        assert (
            base64.b64decode(req.get_header("Authorization").split()[1])
            == b"server-credential#server-sts:fake-secret-key"
        )
        response = MagicMock()
        response.__enter__.return_value.status = 200
        return response

    monkeypatch.setattr(urllib.request, "urlopen", probe)
    assert (await run_cls("test"))["otlp_ok"]
    monkeypatch.delenv("CLS_TOPIC_ID")
    assert not (await run_cls("show"))["configured"]
    failed = await run_cls("test", exit_code=1)
    assert not failed["ok"] and "Topic ID" in failed["error"]

    # Switching from STS deployment settings to a saved binding preserves the
    # active privacy and endpoint options, but needs persistable credentials.
    monkeypatch.setenv("CLS_TOPIC_ID", "env-topic")
    await run_cls("configure", "--existing", "--topic-id", "saved-topic", exit_code=2)
    saved = await run_cls(
        "configure",
        "--existing",
        "--topic-id",
        "saved-topic",
        variables={
            "TENCENTCLOUD_SECRET_ID": "stored-credential",
            "TENCENTCLOUD_SECRET_KEY": "fake-secret-key",
        },
    )
    assert saved["mask_content"] and saved["use_internal_endpoint"]
    assert saved["access_type"] == "Agent" and saved["region"] == "ap-shanghai"
    current = await run_cls("show")
    assert current["source"] == "database" and current["topic_id"] == "saved-topic"


async def test_cls_cli_api_key_mode_and_create_api_key(
    run_cls: RunCLI, monkeypatch: pytest.MonkeyPatch
) -> None:
    probes: list[urllib.request.Request] = []

    def probe(req: urllib.request.Request, timeout: int) -> MagicMock:
        probes.append(req)
        response = MagicMock()
        response.__enter__.return_value.status = 200
        return response

    def cloud_call(client: object, action: str, params: dict[str, Any]) -> dict[str, Any]:
        if action == "CreateApiKey":
            assert params == {"ApplicationId": "agent-app-123", "ApiKeyName": "demo-key"}
            return {"ApiKey": "cls_ik_created_via_cli_9999", "RequestId": "req-1"}
        raise AssertionError(f"unexpected control-plane action {action}")

    monkeypatch.setattr(cls, "_call_cls_action", cloud_call)
    monkeypatch.setattr(urllib.request, "urlopen", probe)

    # --new is incompatible with --auth-mode api_key or --api-key, and --api-key conflicts with aksk.
    await run_cls("config", "--new", "--auth-mode", "api_key", exit_code=2)
    await run_cls("config", "--new", "--api-key", "cls_ik_fake_secret_key_1111", exit_code=2)
    await run_cls(
        "config",
        "--auth-mode",
        "aksk",
        "--api-key",
        "cls_ik_fake_secret_key_1111",
        "--topic-id",
        "t1",
        exit_code=2,
    )

    # Configure directly via --cls-endpoint / --cls-topic-id / --cls-api-key.
    saved_flag = await run_cls(
        "config",
        "--cls-endpoint",
        "https://ap-shanghai.cls.tencentyun.com/v1/traces",
        "--cls-topic-id",
        "apikey-topic-flag",
        "--cls-api-key",
        "cls_ik_fake_secret_key_2468",
    )
    assert saved_flag["action"] == "bound"
    assert saved_flag["auth_mode"] == "api_key"
    assert saved_flag["region"] == "ap-shanghai"
    assert saved_flag["use_internal_endpoint"] is True
    assert saved_flag["endpoint"] == "https://ap-shanghai.cls.tencentyun.com/v1/traces"
    assert saved_flag["api_key_set"] is True
    assert saved_flag["api_key_masked"] == "cls_ik_****2468"

    # Conflicting --cls-endpoint and --region or --public/--internal is rejected.
    await run_cls(
        "config",
        "--cls-endpoint",
        "ap-guangzhou.cls.tencentcs.com",
        "--region",
        "ap-shanghai",
        "--cls-topic-id",
        "t1",
        "--cls-api-key",
        "cls_ik_fake_secret_key_2468",
        exit_code=2,
    )
    await run_cls(
        "config",
        "--cls-endpoint",
        "ap-guangzhou.cls.tencentcs.com",
        "--internal",
        "--cls-topic-id",
        "t1",
        "--cls-api-key",
        "cls_ik_fake_secret_key_2468",
        exit_code=2,
    )

    # Custom --cls-endpoint works end-to-end with config and test.
    saved_custom = await run_cls(
        "config",
        "--cls-endpoint",
        "https://cls-proxy.internal:4318/v1/traces",
        "--cls-topic-id",
        "apikey-topic-custom",
        "--cls-api-key",
        "cls_ik_fake_secret_key_3579",
    )
    assert saved_custom["endpoint"] == "https://cls-proxy.internal:4318/v1/traces"
    custom_test = await run_cls("test")
    assert custom_test["ok"] is True and custom_test["otlp_ok"] is True
    assert probes[-1].full_url == "https://cls-proxy.internal:4318/v1/traces"
    assert probes[-1].get_header("X-cls-apikey") == "cls_ik_fake_secret_key_3579"

    # Legacy `configure` alias still works with CLS_API_KEY env var.
    saved = await run_cls(
        "configure",
        "--auth-mode",
        "api_key",
        "--existing",
        "--region",
        "ap-guangzhou",
        "--topic-id",
        "apikey-topic-1",
        variables={"CLS_API_KEY": "cls_ik_fake_secret_key_5678"},
    )
    assert saved["action"] == "bound"
    assert saved["auth_mode"] == "api_key"
    assert saved["api_key_set"] is True
    assert saved["api_key_masked"] == "cls_ik_****5678"

    current = await run_cls("show")
    assert current["auth_mode"] == "api_key"
    assert current["api_key_set"] is True
    assert current["topic_id"] == "apikey-topic-1"

    # Test uses x-cls-apikey header and skips DescribeAgentApplications.
    tested = await run_cls("test")
    assert tested["ok"] is True
    assert tested["api_ok"] is None
    assert tested["otlp_ok"] is True
    assert probes[-1].get_header("X-cls-apikey") == "cls_ik_fake_secret_key_5678"
    assert probes[-1].get_header("Topic_id") == "apikey-topic-1"
    assert probes[-1].get_header("Authorization") is None

    # CreateApiKey CLI command invokes CreateApiKey using AK/SK credentials.
    created = await run_cls(
        "create-api-key",
        "--region",
        "ap-guangzhou",
        "--application-id",
        "agent-app-123",
        "--name",
        "demo-key",
        variables={
            "TENCENTCLOUD_SECRET_ID": "ak-create-key",
            "TENCENTCLOUD_SECRET_KEY": "fake-secret-key",
        },
    )
    assert created["api_key"] == "cls_ik_created_via_cli_9999"
    assert created["api_key_masked"] == "cls_ik_****9999"

    # Server-env CLS_API_KEY takes precedence over TENCENTCLOUD_SECRET_ID/SECRET_KEY.
    monkeypatch.setenv("OCTOP_AGENTOBS_ENABLED", "true")
    monkeypatch.setenv("CLS_DEFAULT_REGION", "ap-beijing")
    monkeypatch.setenv("CLS_TOPIC_ID", "env-apikey-topic")
    monkeypatch.setenv("CLS_API_KEY", "cls_ik_env_server_key_4321")
    monkeypatch.setenv("TENCENTCLOUD_SECRET_ID", "env-ak")
    monkeypatch.setenv("TENCENTCLOUD_SECRET_KEY", "fake-secret-key")
    # Disable saved DB CLS so cls_env becomes active.
    env_cfg = cls.env_cls_settings()
    assert env_cfg.auth_mode == "api_key"
    assert env_cfg.api_key_masked == "cls_ik_****4321"
