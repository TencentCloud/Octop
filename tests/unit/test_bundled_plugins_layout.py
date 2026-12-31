from __future__ import annotations

import json
from pathlib import Path

import pytest

import octop.infra.market.http as market_http
from octop.infra.agents.plugins.bundled import default_bundled_plugins_root
from octop.infra.agents.plugins.manager import PluginManager
from octop.infra.agents.plugins.seed import BUILTIN_INFRA_PLUGIN_IDS, seed_bundled_plugins
from octop.infra.errors import ErrorCode, OctopError
from octop.infra.market import PortalMarketError, clear_market_cache


def _catalog_ids() -> set[str]:
    root = default_bundled_plugins_root()
    found: set[str] = set()
    for child in root.iterdir():
        if not child.is_dir() or child.name.startswith("_"):
            continue
        if (child / "plugin.yaml").is_file():
            found.add(child.name)
    return found


def test_in_tree_catalog_holds_only_builtin_infra_plugins() -> None:
    """Product plugins come from the market; only allow-listed infra plugins ship in-tree."""
    assert _catalog_ids() == set(BUILTIN_INFRA_PLUGIN_IDS)


def test_seed_installs_only_builtin_infra_plugins_and_leaves_them_disabled(
    tmp_path: Path,
) -> None:
    plugins_dir = tmp_path / "plugins"
    config_path = tmp_path / "config.json"
    copied = seed_bundled_plugins(
        bundled_root=default_bundled_plugins_root(),
        plugins_dir=plugins_dir,
        config_path=config_path,
    )
    assert set(copied) == set(BUILTIN_INFRA_PLUGIN_IDS)
    assert {child.name for child in plugins_dir.iterdir()} == set(BUILTIN_INFRA_PLUGIN_IDS)
    flags = json.loads(config_path.read_text(encoding="utf-8"))["plugins"]
    assert flags == {plugin_id: {"enabled": False} for plugin_id in BUILTIN_INFRA_PLUGIN_IDS}


def test_install_path_copies_fixture_plugin(tmp_path: Path) -> None:
    plugins_dir = tmp_path / "plugins"
    config_path = tmp_path / "config.json"
    mgr = PluginManager(plugins_dir=plugins_dir, config_path=config_path)
    sample = Path(__file__).resolve().parents[1] / "fixtures" / "plugins" / "echo-tool"
    loaded = mgr.install_path(sample)
    assert loaded.manifest.id == sample.name
    assert (plugins_dir / sample.name / "plugin.yaml").is_file()


def test_list_market_does_not_fall_back_to_bundled_plugins(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OCTOP_PORTAL_ORIGIN", "")
    clear_market_cache()
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=tmp_path / "config.json")
    with pytest.raises(OctopError) as raised:
        mgr.list_market()
    assert raised.value.code is ErrorCode.PLUGIN_MARKET_FAILED


def test_list_market_network_failure_is_not_a_market_outage(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OCTOP_PORTAL_ORIGIN", "https://octop.cloud")
    clear_market_cache()

    def fake_fetch(url: str, *, limit: int) -> bytes:
        del url, limit
        raise PortalMarketError("unreachable: down", network=True)

    monkeypatch.setattr(market_http, "fetch_bytes", fake_fetch)
    mgr = PluginManager(plugins_dir=tmp_path / "plugins", config_path=tmp_path / "config.json")
    with pytest.raises(OctopError) as raised:
        mgr.list_market()
    assert raised.value.code is ErrorCode.NETWORK_ERROR


def test_install_from_market_does_not_copy_bundled_plugin(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OCTOP_PORTAL_ORIGIN", "https://octop.cloud")
    clear_market_cache()

    def fake_fetch(url: str, *, limit: int) -> bytes:
        del url, limit
        return json.dumps({"success": True, "data": {"items": []}}).encode()

    monkeypatch.setattr(market_http, "fetch_bytes", fake_fetch)
    plugins_dir = tmp_path / "plugins"
    mgr = PluginManager(plugins_dir=plugins_dir, config_path=tmp_path / "config.json")
    with pytest.raises(OctopError) as raised:
        mgr.install_from_market("fortune")
    assert raised.value.code is ErrorCode.NOT_FOUND
    assert not (plugins_dir / "fortune").exists()
