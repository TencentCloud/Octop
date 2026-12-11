"""Docker runtime image must include tools required by installed CLIs."""

from __future__ import annotations

from pathlib import Path


def test_runtime_image_installs_unzip() -> None:
    """DingTalk CLI postinstall extracts its package in the runtime image."""
    repo = Path(__file__).resolve().parents[2]
    dockerfile = (repo / "deploy" / "docker" / "Dockerfile").read_text(encoding="utf-8")
    runtime = dockerfile.split("FROM python:3.12-slim AS runtime", maxsplit=1)[1]
    runtime = runtime.split("\nFROM ", maxsplit=1)[0]

    assert "apt-get install -y --no-install-recommends" in runtime
    assert "        unzip \\\n" in runtime
