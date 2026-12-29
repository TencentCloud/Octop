"""Unit tests for Octop plugin manager."""

from __future__ import annotations

import io
import json
import sys
import zipfile
from pathlib import Path
from typing import Any

import pytest
from octop_harness.plugins import PluginRegistry

from octop.infra.agents.plugins import manager as plugin_manager_module
from octop.infra.agents.plugins.manager import (
    PluginManager,
    normalize_plugin_download_url,
    parse_plugin_group,
    parse_plugin_icon,
    parse_plugin_ui_meta,
)
from octop.infra.errors import ErrorCode, OctopError

_FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "plugins" / "echo-tool"


def _echo_zip_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for path in _FIXTURE.rglob("*"):
            if path.is_file():
                zf.write(path, arcname=f"echo-tool/{path.relative_to(_FIXTURE).as_posix()}")
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _reset_registry() -> None:
    PluginRegistry.reset()
    yield
    PluginRegistry.reset()


def test_install_and_list(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    plugins_dir = tmp_path / "plugins"
    mgr = PluginManager(plugins_dir=plugins_dir, config_path=config_path)
    loaded = mgr.install_path(_FIXTURE, force=True)
    assert loaded.manifest.id == "echo-tool"
    items = mgr.list_installed()
    echo = next(item for item in items if item.get("id") == "echo-tool")
    assert [tool["name"] for tool in echo["tools"]] == ["echo_message"]
    assert echo["skills"] == []
    assert echo["hooks"] == 0
    assert echo["ui_windows"] == 0


def test_global_disable(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps({"plugins": {"echo-tool": {"enabled": False}}}),
        encoding="utf-8",
    )
    plugins_dir = tmp_path / "plugins"
    mgr = PluginManager(plugins_dir=plugins_dir, config_path=config_path)
    mgr.install_path(_FIXTURE, force=True)
    loaded = mgr.load_installed(install_deps=False)
    assert loaded == []


def test_set_enabled_roundtrip(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    mgr.install_path(_FIXTURE, force=True)
    assert any(i.get("id") == "echo-tool" and i.get("enabled") for i in mgr.list_installed())

    disabled = mgr.set_enabled("echo-tool", False)
    assert disabled.get("enabled") is False
    assert disabled.get("loaded") is False
    assert PluginRegistry().get("echo-tool") is None
    raw = json.loads(config_path.read_text(encoding="utf-8"))
    assert raw["plugins"]["echo-tool"]["enabled"] is False

    enabled = mgr.set_enabled("echo-tool", True)
    assert enabled.get("enabled") is True
    assert enabled.get("loaded") is True
    assert PluginRegistry().get("echo-tool") is not None


def test_normalize_github_blob_url() -> None:
    blob = "https://github.com/veenyi/octop-plugins/blob/main/octop-toolkit.zip"
    assert (
        normalize_plugin_download_url(blob)
        == "https://raw.githubusercontent.com/veenyi/octop-plugins/main/octop-toolkit.zip"
    )
    raw_page = "https://github.com/veenyi/octop-plugins/raw/main/octop-toolkit.zip"
    assert (
        normalize_plugin_download_url(raw_page)
        == "https://raw.githubusercontent.com/veenyi/octop-plugins/main/octop-toolkit.zip"
    )
    already_raw = "https://raw.githubusercontent.com/veenyi/octop-plugins/main/octop-toolkit.zip"
    assert normalize_plugin_download_url(already_raw) == already_raw


def test_install_url_rejects_non_zip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)

    monkeypatch.setattr(
        "octop.infra.agents.plugins.installation.urllib.request.urlopen",
        lambda *args, **kwargs: io.BytesIO(b"<!DOCTYPE html><html>blob page</html>"),
    )
    with pytest.raises(OctopError) as excinfo:
        mgr.install_url("https://example.com/not-a-plugin.zip")
    assert excinfo.value.code is ErrorCode.PLUGIN_INVALID_ARCHIVE
    assert excinfo.value.status == 400


def test_install_url_accepts_valid_zip(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for path in _FIXTURE.rglob("*"):
            if path.is_file():
                zf.write(path, arcname=f"echo-tool/{path.relative_to(_FIXTURE).as_posix()}")

    class FakeResponse:
        headers: dict[str, str] = {}

        def __init__(self) -> None:
            self._payload = buf.getvalue()

        def __enter__(self) -> FakeResponse:
            return self

        def __exit__(self, *args: Any) -> None:
            pass

        def read(self, size: int) -> bytes:
            chunk, self._payload = self._payload[:size], self._payload[size:]
            return chunk

    monkeypatch.setattr(
        "octop.infra.agents.plugins.installation.urllib.request.urlopen",
        lambda *args, **kwargs: FakeResponse(),
    )
    loaded = mgr.install_url("https://example.com/echo-tool.zip", force=True)
    assert loaded.manifest.id == "echo-tool"


def test_install_archive_accepts_local_zip(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    archive = tmp_path / "echo-tool.zip"
    archive.write_bytes(_echo_zip_bytes())
    loaded = mgr.install_archive(archive, force=True)
    assert loaded.manifest.id == "echo-tool"
    items = mgr.list_installed()
    assert any(i.get("id") == "echo-tool" for i in items)


def test_install_archive_rejects_too_many_entries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    archive = tmp_path / "many.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("plugin.yaml", "id: echo-tool\nversion: 1.0.0\nname: Echo\nkind: tool\n")
        zf.writestr("extra.txt", "x")
    monkeypatch.setattr("octop.infra.agents.plugins.manager._MAX_PLUGIN_ZIP_ENTRIES", 1)
    with pytest.raises(OctopError, match="too many entries"):
        mgr.install_archive(archive)


def test_install_archive_rejects_path_traversal(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    archive = tmp_path / "traversal.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("../escape.txt", "x")
    with pytest.raises(OctopError, match="path traversal"):
        mgr.install_archive(archive)


def test_install_url_rejects_download_over_limit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)

    monkeypatch.setattr("octop.infra.agents.plugins.manager._MAX_PLUGIN_ARCHIVE_BYTES", 4)
    monkeypatch.setattr(
        "octop.infra.agents.plugins.manager.urllib.request.urlopen",
        lambda *args, **kwargs: io.BytesIO(b"x" * 8),
    )
    with pytest.raises(OctopError, match="download exceeds"):
        mgr.install_url("https://example.com/plugin.zip")


def test_install_archive_rejects_non_zip(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    archive = tmp_path / "not-a-zip.zip"
    archive.write_text("not a zip", encoding="utf-8")
    with pytest.raises(OctopError) as excinfo:
        mgr.install_archive(archive)
    assert excinfo.value.code is ErrorCode.PLUGIN_INVALID_ARCHIVE
    assert excinfo.value.status == 400


def test_install_archive_limits_actual_extracted_bytes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    archive = tmp_path / "oversized.zip"
    with zipfile.ZipFile(archive, "w") as zf:
        zf.writestr("echo-tool/plugin.yaml", "")
        zf.writestr("echo-tool/payload.bin", "x")

    original_open = zipfile.ZipFile.open

    def oversized_member(self, name, *args, **kwargs):  # type: ignore[no-untyped-def]
        member = name.filename if isinstance(name, zipfile.ZipInfo) else name
        if member == "echo-tool/payload.bin":
            return io.BytesIO(b"x" * 32)
        return original_open(self, name, *args, **kwargs)

    monkeypatch.setattr(plugin_manager_module, "MAX_EXTRACTED_BYTES", 16)
    monkeypatch.setattr(zipfile.ZipFile, "open", oversized_member)

    with pytest.raises(OctopError) as excinfo:
        mgr.install_archive(archive)

    assert excinfo.value.code is ErrorCode.PLUGIN_INVALID_ARCHIVE


def test_install_path_already_exists(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    mgr.install_path(_FIXTURE, force=True)
    with pytest.raises(OctopError) as excinfo:
        mgr.install_path(_FIXTURE, force=False)
    assert excinfo.value.code is ErrorCode.PLUGIN_ALREADY_EXISTS
    assert excinfo.value.status == 409
    assert excinfo.value.details.get("id") == "echo-tool"


def test_parse_plugin_ui_meta_and_list(tmp_path: Path) -> None:
    plugin_dir = tmp_path / "with-ui"
    plugin_dir.mkdir()
    (plugin_dir / "plugin.yaml").write_text(
        "\n".join(
            [
                "id: with-ui",
                "version: 0.1.0",
                "name: With UI",
                "kind: tool",
                "entry: main.py",
                "ui:",
                "  entry: ui/dist/index.js",
                "  manifest: ui/dist/manifest.json",
            ],
        ),
        encoding="utf-8",
    )
    (plugin_dir / "main.py").write_text(
        "def setup(ctx):\n    pass\n",
        encoding="utf-8",
    )
    dist = plugin_dir / "ui" / "dist"
    dist.mkdir(parents=True)
    (dist / "index.js").write_text("export function setup() {}", encoding="utf-8")
    (dist / "manifest.json").write_text("{}", encoding="utf-8")

    assert parse_plugin_ui_meta(plugin_dir) == {
        "entry": "ui/dist/index.js",
        "manifest": "ui/dist/manifest.json",
    }

    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    mgr.install_path(plugin_dir, force=True)
    items = mgr.list_installed()
    row = next(i for i in items if i.get("id") == "with-ui")
    assert row.get("ui") == {
        "entry": "ui/dist/index.js",
        "manifest": "ui/dist/manifest.json",
    }
    resolved = mgr.resolve_ui_file("with-ui", "dist/index.js")
    assert resolved.name == "index.js"
    with pytest.raises(OctopError) as excinfo:
        mgr.resolve_ui_file("with-ui", "../plugin.yaml")
    assert excinfo.value.code is ErrorCode.NOT_FOUND


def test_load_missing_picks_up_cli_install(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    plugins_dir = tmp_path / "plugins"
    mgr = PluginManager(plugins_dir=plugins_dir, config_path=config_path)
    # Simulate CLI install: copy to disk without going through this process registry
    dest = plugins_dir / "echo-tool"
    dest.mkdir(parents=True)
    for path in _FIXTURE.rglob("*"):
        if path.is_file():
            target = dest / path.relative_to(_FIXTURE)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(path.read_bytes())

    assert PluginRegistry().get("echo-tool") is None
    newly = mgr.load_missing(install_deps=False)
    assert len(newly) == 1
    assert newly[0].manifest.id == "echo-tool"
    assert PluginRegistry().get("echo-tool") is not None
    # Second call is a no-op
    assert mgr.load_missing(install_deps=False) == []


def test_parse_plugin_ui_meta_missing_entry(tmp_path: Path) -> None:
    plugin_dir = tmp_path / "no-ui-file"
    plugin_dir.mkdir()
    (plugin_dir / "plugin.yaml").write_text(
        "\n".join(
            [
                "id: no-ui-file",
                "version: 0.1.0",
                "name: No UI File",
                "kind: tool",
                "entry: main.py",
                "ui:",
                "  entry: ui/dist/index.js",
            ],
        ),
        encoding="utf-8",
    )
    assert parse_plugin_ui_meta(plugin_dir) is None


def test_parse_plugin_icon(tmp_path: Path) -> None:
    plugin_dir = tmp_path / "with-icon"
    plugin_dir.mkdir()
    (plugin_dir / "plugin.yaml").write_text(
        "\n".join(
            [
                "id: with-icon",
                "version: 0.1.0",
                "name: With Icon",
                "kind: tool",
                "entry: main.py",
                'icon: "🧩"',
            ],
        ),
        encoding="utf-8",
    )
    assert parse_plugin_icon(plugin_dir) == "🧩"
    assert parse_plugin_icon(tmp_path / "missing") is None

    file_icon_dir = tmp_path / "file-icon"
    file_icon_dir.mkdir()
    (file_icon_dir / "icon.svg").write_text(
        '<svg xmlns="http://www.w3.org/2000/svg"/>',
        encoding="utf-8",
    )
    (file_icon_dir / "plugin.yaml").write_text(
        "\n".join(
            [
                "id: file-icon",
                "version: 0.1.0",
                "name: File Icon",
                "kind: tool",
                "entry: main.py",
                "icon: icon.svg",
            ],
        ),
        encoding="utf-8",
    )
    assert parse_plugin_icon(file_icon_dir) == "/api/plugins/file-icon/ui/icon.svg"


def test_parse_plugin_group(tmp_path: Path) -> None:
    plugin_dir = tmp_path / "grouped"
    plugin_dir.mkdir()
    (plugin_dir / "plugin.yaml").write_text(
        "\n".join(
            [
                "id: grouped",
                "version: 0.1.0",
                "name: Grouped",
                "kind: tool",
                "entry: main.py",
                "group: games",
            ],
        ),
        encoding="utf-8",
    )
    assert parse_plugin_group(plugin_dir) == "games"
    assert parse_plugin_group(tmp_path / "missing") is None


def test_set_enabled_refuses_corrupt_config_and_preserves_bytes(tmp_path: Path) -> None:
    """issue #730: the dashboard toggle must not wipe an unparseable config.json."""
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    mgr.install_path(_FIXTURE, force=True)

    corrupt = '{"bind_host": "0.0.0.0", "database": {"driver": "postgresql"},}'
    config_path.write_text(corrupt, encoding="utf-8")
    with pytest.raises(OctopError) as excinfo:
        mgr.set_enabled("echo-tool", False)
    assert excinfo.value.code is ErrorCode.CONFIG_FILE_CORRUPT
    assert config_path.read_text(encoding="utf-8") == corrupt


def test_install_plugin_importing_legacy_harness_agent(tmp_path: Path) -> None:
    """Plugins published before the octop_harness rename still import harness_agent."""
    src = tmp_path / "legacy-plugin"
    src.mkdir()
    (src / "plugin.yaml").write_text(
        "id: legacy-plugin\nversion: 0.1.0\nname: Legacy\nkind: tool\nentry: main.py\n",
        encoding="utf-8",
    )
    (src / "main.py").write_text(
        "from harness_agent.plugins import PluginContext\n"
        "from harness_agent.plugins.context import PluginContext as Ctx\n"
        "\n"
        "def ping() -> str:\n"
        "    return 'pong'\n"
        "\n"
        "def setup(ctx: PluginContext) -> None:\n"
        "    if Ctx is not PluginContext:\n"
        "        raise RuntimeError('legacy PluginContext is not the installed class')\n"
        "    ctx.tool('ping', ping, description='ping')\n",
        encoding="utf-8",
    )
    config_path = tmp_path / "config.json"
    config_path.write_text("{}", encoding="utf-8")
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    loaded = mgr.install_path(src, force=True)
    assert loaded.manifest.id == "legacy-plugin"
    assert [tool.name for tool in loaded.tools] == ["ping"]

    import octop_harness
    from harness_agent.plugins import PluginContext
    from octop_harness.plugins import PluginContext as RealContext

    assert PluginContext is RealContext
    assert octop_harness.__name__ == "octop_harness"
    assert octop_harness.__spec__.name == "octop_harness"
    assert sys.modules["harness_agent"] is octop_harness


def test_set_enabled_preserves_unrelated_keys(tmp_path: Path) -> None:
    config_path = tmp_path / "config.json"
    config_path.write_text(
        json.dumps(
            {
                "bind_host": "0.0.0.0",
                "database": {"driver": "postgresql", "host": "db.internal"},
            }
        ),
        encoding="utf-8",
    )
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config_path)
    mgr.install_path(_FIXTURE, force=True)
    mgr.set_enabled("echo-tool", False)
    data = json.loads(config_path.read_text(encoding="utf-8"))
    assert data["bind_host"] == "0.0.0.0"
    assert data["database"] == {"driver": "postgresql", "host": "db.internal"}
    assert data["plugins"]["echo-tool"]["enabled"] is False


def test_channel_reload_preserves_class_until_source_changes(tmp_path: Path) -> None:
    from octop_harness.plugins.context import PluginContext

    if not hasattr(PluginContext, "channel"):
        pytest.skip("released harness lacks channel registration; exercised with companion source")
    config = tmp_path / "config.json"
    config.write_text("{}")
    directory = tmp_path / "plugins" / "test-channel"
    directory.mkdir(parents=True)
    (directory / "plugin.yaml").write_text(
        "id: test-channel\nversion: 1\nkind: channel\nentry: main.py\n"
    )
    source = directory / "main.py"
    source.write_text('class Channel: pass\ndef setup(ctx): ctx.channel("acme", Channel)\n')
    manager = PluginManager(plugins_dir=directory.parent, config_path=config)
    first = manager.load_installed(install_deps=False)[0].channels[0].channel_cls
    second = manager.load_installed(install_deps=False)[0].channels[0].channel_cls
    assert first is second
    source.write_text(source.read_text() + "\n# updated implementation\n")
    third = manager.load_installed(install_deps=False)[0].channels[0].channel_cls
    assert third is not first


def test_load_installed_purges_submodule_cache_on_reload(tmp_path: Path) -> None:
    config = tmp_path / "config.json"
    config.write_text("{}", encoding="utf-8")
    directory = tmp_path / "plugins" / "sub-tool"
    pkg_dir = directory / "subpkg"
    pkg_dir.mkdir(parents=True)
    (directory / "plugin.yaml").write_text(
        "id: sub-tool\nversion: 1\nkind: tool\nentry: main.py\n",
        encoding="utf-8",
    )
    (pkg_dir / "__init__.py").write_text("", encoding="utf-8")
    helper = pkg_dir / "helper.py"
    helper.write_text("GREETING = 'old'\n", encoding="utf-8")
    (directory / "main.py").write_text(
        "from .subpkg.helper import GREETING\n"
        "def setup(ctx):\n"
        "    ctx.tool('greet', lambda: GREETING)\n",
        encoding="utf-8",
    )

    manager = PluginManager(plugins_dir=directory.parent, config_path=config)
    first = manager.load_installed(install_deps=False)
    assert first[0].tools[0].fn() == "old"

    helper.write_text("GREETING = 'new_value'\n", encoding="utf-8")
    second = manager.load_installed(install_deps=False)
    assert second[0].tools[0].fn() == "new_value"


def test_list_installed_and_market_author(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    config = tmp_path / "config.json"
    config.write_text("{}", encoding="utf-8")
    p1 = tmp_path / "plugins" / "official-demo"
    p1.mkdir(parents=True)
    (p1 / "plugin.yaml").write_text(
        "id: official-demo\nversion: 1.0.0\nkind: tool\nentry: main.py\n",
        encoding="utf-8",
    )
    (p1 / "main.py").write_text("def setup(ctx): pass\n", encoding="utf-8")

    p2 = tmp_path / "plugins" / "partner-demo"
    p2.mkdir(parents=True)
    (p2 / "plugin.yaml").write_text(
        "id: partner-demo\nversion: 1.0.0\nkind: tool\nauthor: Acme Labs\nentry: main.py\n",
        encoding="utf-8",
    )
    (p2 / "main.py").write_text("def setup(ctx): pass\n", encoding="utf-8")

    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=config)
    installed = {row["id"]: row for row in mgr.list_installed()}
    assert installed["official-demo"]["author"] == ""
    assert installed["partner-demo"]["author"] == "Acme Labs"

    monkeypatch.setattr(
        "octop.infra.agents.plugins.manager.list_market_plugins",
        lambda: [
            {"id": "official-demo", "version": "1.0.0", "name": "Official"},
            {
                "id": "partner-demo",
                "version": "1.0.0",
                "name": "Partner",
                "author": "  Acme Labs  ",
            },
        ],
    )
    market = {row["id"]: row for row in mgr.list_market("zh")}
    assert market["official-demo"]["author"] == ""
    assert market["partner-demo"]["author"] == "Acme Labs"
