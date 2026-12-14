"""The Octop Bot example theme builds into a ZIP that Octop installs."""

from __future__ import annotations

import importlib.util
import re
import subprocess
import zipfile
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

from octop.infra.themes import install_theme_zip, parse_theme_dir

THEME_DIR = Path(__file__).resolve().parents[2] / "examples" / "theme-octop-bot"


def _load_build() -> ModuleType:
    spec = importlib.util.spec_from_file_location("octop_bot_theme_build", THEME_DIR / "build.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _record_commands(monkeypatch: pytest.MonkeyPatch, build: ModuleType) -> list[dict[str, Any]]:
    calls: list[dict[str, Any]] = []

    def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        calls.append({"cmd": cmd, **kwargs})
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(build.shutil, "which", lambda name: name)
    monkeypatch.setattr(build.subprocess, "run", fake_run)
    return calls


def test_pins_an_exact_octop_bot_commit() -> None:
    assert re.fullmatch(r"[0-9a-f]{40}", _load_build().OCTOP_BOT_REF)


def test_fetches_the_pinned_commit(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    build = _load_build()
    calls = _record_commands(monkeypatch, build)

    assert build.fetch_source(tmp_path / "src") == tmp_path / "src"

    assert [call["cmd"][:2] for call in calls] == [
        ["git", "init"],
        ["git", "fetch"],
        ["git", "checkout"],
    ]
    assert calls[1]["cmd"][-2:] == [build.OCTOP_BOT_REPO, build.OCTOP_BOT_REF]
    assert calls[2]["cmd"][-1] == "FETCH_HEAD"
    assert all(call["cwd"] == tmp_path / "src" for call in calls)


def test_builds_the_client_in_theme_mode(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    build = _load_build()
    calls = _record_commands(monkeypatch, build)
    dashboard = tmp_path / "octop-bot" / "dashboard"
    dashboard.mkdir(parents=True)
    (dashboard / "package.json").write_text("{}", encoding="utf-8")
    dist = tmp_path / "out" / "dist"

    build.build_client(tmp_path / "octop-bot", dist)

    install, vite = calls
    assert install["cmd"][:2] == ["npm", "ci"]
    assert vite["cmd"][:5] == ["npm", "exec", "--", "vite", "build"]
    assert vite["cmd"][vite["cmd"].index("--outDir") + 1] == str(dist)
    assert vite["env"]["VITE_OCTOP_THEME"] == "1"
    assert {install["cwd"], vite["cwd"]} == {dashboard}

    calls.clear()
    build.build_client(tmp_path / "octop-bot", dist, install=False)
    assert [call["cmd"][1] for call in calls] == ["exec"]


def test_build_client_rejects_other_directories(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="not an Octop Bot checkout"):
        _load_build().build_client(tmp_path, tmp_path / "dist")


def test_packages_an_installable_theme(tmp_path: Path) -> None:
    out = tmp_path / "build" / "octop-bot"
    (out / "dist" / "assets").mkdir(parents=True)
    (out / "dist" / "index.html").write_text("<title>Octop Bot</title>", encoding="utf-8")
    (out / "dist" / "assets" / "app.js").write_text("// app", encoding="utf-8")

    archive = _load_build().package_theme(out)

    assert archive == tmp_path / "build" / "octop-bot-1.0.0.zip"
    manifest, _entry = parse_theme_dir(out, expected_id="octop-bot", current_version="1.0.3b12")
    assert manifest.name == "Octop Bot"
    assert "登录云端账号" in manifest.description
    assert "灵策智算" not in manifest.description
    with zipfile.ZipFile(archive) as zf:
        assert {"theme.json", "preview.png", "dist/index.html", "dist/assets/app.js"} <= set(
            zf.namelist()
        )
    info = install_theme_zip(tmp_path / "themes", archive.read_bytes(), current_version="1.0.3b12")
    assert info.id == "octop-bot"
    assert info.valid
    assert info.has_preview


def test_package_requires_a_built_client(tmp_path: Path) -> None:
    with pytest.raises(FileNotFoundError, match="build the client first"):
        _load_build().package_theme(tmp_path / "out")
