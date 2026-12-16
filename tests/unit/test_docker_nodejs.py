"""Runtime images must ship Node.js for skills that call node / npm / npx."""

from __future__ import annotations

from pathlib import Path


def test_images_ship_nodejs_runtime() -> None:
    """Both Dockerfiles copy Node 22 from the frontend stage into the runtime.

    Published FnOS Docker packages pull the image built from deploy/docker/Dockerfile.
    The FnOS source Dockerfile must keep the same runtime so a manual build
    does not drop Node.
    """
    repo = Path(__file__).resolve().parents[2]
    for rel in ("deploy/docker/Dockerfile", "fnos/docker/Dockerfile"):
        text = (repo / rel).read_text(encoding="utf-8")
        assert "FROM node:22-slim AS frontend-builder" in text
        assert "COPY --from=frontend-builder /usr/local/bin/node /usr/local/bin/node" in text
        assert (
            "COPY --from=frontend-builder /usr/local/lib/node_modules /usr/local/lib/node_modules"
            in text
        )
        assert "ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm" in text
        assert "ln -sf ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx" in text
        assert "node --version" in text
        assert "npm --version" in text
        assert "npx --version" in text


def test_docker_builds_copy_patches_before_npm_ci() -> None:
    repo = Path(__file__).resolve().parents[2]
    for rel in ("deploy/docker/Dockerfile", "fnos/docker/Dockerfile"):
        text = (repo / rel).read_text(encoding="utf-8")
        assert text.index("COPY dashboard/patches ./patches") < text.index(
            "npm ci", text.index("COPY dashboard/package.json")
        )


def test_images_ship_network_probe_tools() -> None:
    """Both runtime images install ping, nc, telnet, and dnsutils."""
    repo = Path(__file__).resolve().parents[2]
    required = ("dnsutils", "iputils-ping", "netcat-openbsd", "telnet")
    for rel in ("deploy/docker/Dockerfile", "fnos/docker/Dockerfile"):
        text = (repo / rel).read_text(encoding="utf-8")
        for package in required:
            assert package in text, f"{rel} must install {package}"
