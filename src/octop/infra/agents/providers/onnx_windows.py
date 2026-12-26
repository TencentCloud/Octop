"""Probe optional ONNX DLLs outside the Windows server process."""

from __future__ import annotations

import json
import logging
import subprocess
import sys
import threading
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from octop.infra.utils.subprocess_safe import run_subprocess_safe

logger = logging.getLogger(__name__)
_WINDOWS = sys.platform == "win32"
_probe_lock = threading.Lock()

# A native access violation during DLL initialization cannot be caught by
# Python. Read catalog metadata here too so listing models never imports the
# extension in the server, even when the catalog is the first request.
_PROBE = """
import json
import sys

try:
    from fastembed import TextEmbedding
except ModuleNotFoundError:
    sys.exit(2)

try:
    models = TextEmbedding.list_supported_models()
    payload = json.dumps(models, default=vars)
except Exception:
    payload = "[]"
print(payload)
"""


@dataclass(frozen=True)
class WindowsEmbeddingProbe:
    models: list[dict[str, Any]] | None = None
    error: str | None = None


@lru_cache(maxsize=1)
def _probe() -> WindowsEmbeddingProbe:
    try:
        result = run_subprocess_safe([sys.executable, "-P", "-c", _PROBE], timeout=20)
        if result.returncode == 2:
            return WindowsEmbeddingProbe()
        if result.returncode == 0:
            models = json.loads(result.stdout.strip().split(b"\n")[-1])
            if isinstance(models, list):
                return WindowsEmbeddingProbe(models=models)
        reason = f"exit code {result.returncode}"
    except (OSError, subprocess.TimeoutExpired, ValueError) as exc:
        reason = type(exc).__name__
    message = (
        f"Windows fastembed/onnxruntime probe failed ({reason}). "
        "Check the Microsoft Visual C++ Redistributable and restart Octop, "
        "or use a remote embedding model."
    )
    logger.warning(message)
    return WindowsEmbeddingProbe(error=message)


def windows_embedding_probe(*, refresh: bool = False) -> WindowsEmbeddingProbe | None:
    if not _WINDOWS:
        return None
    with _probe_lock:
        if refresh:
            _probe.cache_clear()
        return _probe()


def clear_windows_embedding_probe() -> None:
    with _probe_lock:
        _probe.cache_clear()
