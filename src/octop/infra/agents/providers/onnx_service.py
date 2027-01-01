"""ONNX local embedding service: config, cache, and download lifecycle.

This is **not** a chat Provider. It prepares local ONNX / fastembed embedding
models under ``~/.octop/embedding_models`` for the Models admin local tab.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import threading
import time
import uuid
from collections.abc import Iterator, Sequence
from dataclasses import asdict, dataclass, field, replace
from enum import StrEnum
from functools import lru_cache, partial
from importlib.util import find_spec
from pathlib import Path
from typing import Any

from octop.infra.agents.providers.onnx_catalog import (
    ONNX_PRESET_MODEL_IDS,
    get_onnx_model_meta,
    list_onnx_catalog_models,
)
from octop.infra.agents.providers.onnx_download import download_model_raced
from octop.infra.agents.providers.onnx_windows import (
    clear_windows_embedding_probe,
    windows_embedding_probe,
)
from octop.infra.utils.paths import PathLayout
from octop.infra.utils.runtime_packages import (
    PackageInstallSpec,
    find_uv_binary,
    install_packages,
    pip_importable,
    purge_import_cache,
)

logger = logging.getLogger(__name__)

_SETTINGS_KEY = "onnx_local_service"
_DEFAULT_MODEL = ONNX_PRESET_MODEL_IDS[0]
# Fixed allowlist — never take package names from user input.
_LOCAL_EMBEDDING_PIP_SPECS: tuple[str, ...] = (
    "fastembed>=0.4",
    "huggingface_hub>=0.20",
)
_LOCAL_EMBEDDING_SPEC = PackageInstallSpec(packages=_LOCAL_EMBEDDING_PIP_SPECS)
_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*(?:/[A-Za-z0-9][A-Za-z0-9._-]*)*$")
_LOCAL_PROBE_TEXT = "octop onnx probe"
_deps_lock = threading.Lock()
_embedding_deps_available: bool | None = None


def runtime_pip_allowed() -> bool:
    """Runtime pip is off by default; set OCTOP_ALLOW_RUNTIME_PIP=1 to enable."""
    return os.environ.get("OCTOP_ALLOW_RUNTIME_PIP", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def local_embedding_deps_available() -> bool:
    """True when fastembed can be imported (preferred local embedding runtime)."""
    global _embedding_deps_available
    with _deps_lock:
        if _embedding_deps_available is None:
            _embedding_deps_available = _probe_embedding_deps()
        return _embedding_deps_available


def _probe_embedding_deps() -> bool:
    probe = windows_embedding_probe()
    if probe is not None:
        return probe.models is not None
    try:
        import fastembed  # noqa: F401
    except ImportError:
        return False
    return True


def _reset_embedding_cache() -> None:
    global _embedding_deps_available
    with _deps_lock:
        _embedding_deps_available = None
        clear_windows_embedding_probe()
        _model_weight_dirs.cache_clear()
        _model_weight_paths.cache_clear()


def _purge_failed_imports() -> None:
    purge_import_cache(("fastembed", "huggingface_hub"))
    _reset_embedding_cache()


def _check_windows_runtime(*, refresh: bool = False) -> None:
    probe = windows_embedding_probe(refresh=refresh)
    if probe is not None and probe.error:
        raise RuntimeError(probe.error)


def _check_install() -> bool:
    # The installer checks both before and after updating site-packages.
    _check_windows_runtime(refresh=True)
    return _probe_embedding_deps()


def require_local_embedding_deps() -> None:
    """Raise RuntimeError when optional local-embedding extras are missing."""
    if local_embedding_deps_available():
        return
    _check_windows_runtime()
    raise RuntimeError(
        "Local embedding components are not installed. "
        "Enable the ONNX service to install them automatically."
    )


def ensure_local_embedding_deps(*, allow_install: bool | None = None) -> str:
    """Ensure deps are importable.

    Admin ONNX actions pass ``allow_install=True``. Other callers default to
    :func:`runtime_pip_allowed`. Returns ``\"ready\"`` or ``\"installed\"``.
    """
    if local_embedding_deps_available():
        return "ready"
    _check_windows_runtime()
    if allow_install is None:
        allow_install = runtime_pip_allowed()
    if not allow_install:
        require_local_embedding_deps()
    try:
        # The installer probes again after purging failed imports.
        outcome = install_packages(
            _LOCAL_EMBEDDING_SPEC,
            is_satisfied=_check_install,
            import_modules=("fastembed", "huggingface_hub"),
        )
    finally:
        _reset_embedding_cache()
    if not local_embedding_deps_available():
        raise RuntimeError(
            "Local embedding components were installed but could not be loaded. "
            "Restart the server and try again."
        )
    return outcome


async def ensure_local_embedding_deps_async(
    *,
    allow_install: bool | None = None,
) -> str:
    """Async wrapper for :func:`ensure_local_embedding_deps`."""
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(
        None,
        lambda: ensure_local_embedding_deps(allow_install=allow_install),
    )


def normalize_onnx_model_id(model_name: str) -> str:
    """Validate and normalize a model id; raises ValueError when unsafe."""
    name = model_name.strip()
    if not name or len(name) > 200:
        raise ValueError("invalid model id")
    if ".." in name or "\\" in name or name.startswith("/") or name.endswith("/"):
        raise ValueError("invalid model id")
    if not _MODEL_ID_RE.fullmatch(name):
        raise ValueError("invalid model id")
    return name


def assert_catalog_model(model_name: str) -> str:
    """Require *model_name* to be a known catalog entry."""
    name = normalize_onnx_model_id(model_name)
    catalog_ids = {str(m["id"]) for m in list_onnx_catalog_models()}
    if name not in catalog_ids:
        raise ValueError(f"model not in ONNX catalog: {name}")
    return name


class OnnxDownloadStatus(StrEnum):
    IDLE = "idle"
    DOWNLOADING = "downloading"
    LOADING = "loading"
    DONE = "done"
    FAILED = "failed"


@dataclass
class OnnxDownloadState:
    status: OnnxDownloadStatus = OnnxDownloadStatus.IDLE
    progress: float = 0.0
    error: str | None = None
    model_name: str = ""
    task_id: str = ""
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": self.status.value,
            "progress": self.progress,
            "error": self.error,
            "model_name": self.model_name,
            "task_id": self.task_id,
        }


@dataclass
class OnnxServiceConfig:
    enabled: bool = False
    model: str = _DEFAULT_MODEL

    def to_dict(self) -> dict[str, Any]:
        return {"enabled": self.enabled, "model": self.model}

    @classmethod
    def from_dict(cls, raw: dict[str, Any] | None) -> OnnxServiceConfig:
        if not raw:
            return cls()
        model = str(raw.get("model") or _DEFAULT_MODEL).strip() or _DEFAULT_MODEL
        return cls(enabled=bool(raw.get("enabled")), model=model)


def embedding_models_dir() -> Path:
    path = PathLayout.from_env().root / "embedding_models"
    path.mkdir(parents=True, exist_ok=True)
    return path


def model_cache_dir(model_name: str) -> Path:
    safe = "models--" + model_name.replace("/", "--")
    return embedding_models_dir() / safe


def _downloaded_marker_path(model_name: str) -> Path:
    return embedding_models_dir() / ".downloaded" / model_name.replace("/", "--")


def mark_model_downloaded(model_name: str) -> None:
    path = _downloaded_marker_path(model_name)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(model_name, encoding="utf-8")
    _model_weight_paths.cache_clear()


def _safe_under_cache(path: Path) -> Path | None:
    """Return resolved path if it stays under embedding_models_dir(), else None."""
    root = embedding_models_dir().resolve()
    try:
        resolved = path.resolve()
    except OSError:
        return None
    if resolved == root or root in resolved.parents:
        return resolved
    return None


def _onnx_weight_paths(path: Path) -> Iterator[Path]:
    """Find candidate weights, including snapshot links to unfinished downloads.

    Repos lay weights out inconsistently: ``model.onnx`` at the snapshot root,
    ``onnx/model_optimized.onnx`` on the Qdrant mirrors, or per-tower files such
    as ``onnx/text_model.onnx`` (``jinaai/jina-clip-v1``). Matching a fixed set
    of names missed those, so the model downloaded but never counted as present
    and enabling it kept failing. Search recursively instead.

    ``is_file()`` follows the HuggingFace cache symlink into ``blobs/``, so a
    snapshot entry whose blob is still downloading still does not count.
    """
    if not path.is_dir():
        return
    safe = _safe_under_cache(path)
    if safe is None:
        return
    try:
        yield from safe.rglob("*.onnx")
    except OSError:
        return


def _cache_has_onnx_weights(path: Path) -> bool:
    return any(weights.is_file() for weights in _onnx_weight_paths(path))


def _alias_cache_names(model_name: str) -> list[str]:
    """HF / fastembed may store under Qdrant mirror ids, not the public model id."""
    names = [model_name]
    meta = get_onnx_model_meta(model_name)
    hf = meta.get("hf_source")
    if isinstance(hf, str) and hf.strip() and hf not in names:
        names.append(hf.strip())
    return names


def _local_model_snapshot(model_name: str) -> Path | None:
    """Resolve a downloaded model directory without consulting Hugging Face."""
    for name in _alias_cache_names(model_name):
        repo_dir = model_cache_dir(name)
        ref = repo_dir / "refs" / "main"
        if ref.is_file():
            try:
                revision = ref.read_text(encoding="utf-8").strip()
            except OSError:
                revision = ""
            if revision:
                snapshot = _safe_under_cache(repo_dir / "snapshots" / revision)
                if snapshot is not None and _cache_has_onnx_weights(snapshot):
                    return snapshot

        suffix = name.split("/")[-1] if "/" in name else name
        for candidate in (
            embedding_models_dir() / suffix,
            embedding_models_dir() / f"fast-{suffix}",
        ):
            if _cache_has_onnx_weights(candidate):
                return candidate
    return None


@lru_cache(maxsize=128)
def _model_weight_dirs(root: Path, model_name: str) -> tuple[Path, ...]:
    """Resolve aliases once, without caching whether their directories exist."""
    candidates: list[Path] = []
    for name in _alias_cache_names(model_name):
        suffix = name.split("/")[-1]
        candidates.extend((model_cache_dir(name), root / suffix, root / f"fast-{suffix}"))
    return tuple(dict.fromkeys(candidates))


@lru_cache(maxsize=128)
def _model_weight_paths(dirs: tuple[Path, ...], _time_bucket: int) -> tuple[Path, ...]:
    """Bound recursive scans while still noticing external cache changes."""
    return tuple(weight for path in dirs for weight in _onnx_weight_paths(path))


def is_model_downloaded(model_name: str) -> bool:
    """True only when catalog-safe id has actual ONNX weight files on disk."""
    try:
        model_name = normalize_onnx_model_id(model_name)
    except ValueError:
        return False
    # A catalog request can precede the creation of the model directory by milliseconds.
    candidates = _model_weight_dirs(embedding_models_dir(), model_name)
    dirs = tuple(path for path in candidates if path.is_dir())
    paths = _model_weight_paths(dirs, int(time.monotonic()) // 5)
    # Re-check the files, so a dangling Hugging Face link can become usable immediately.
    return any(weights.is_file() for weights in paths)


def list_downloaded_models() -> list[str]:
    root = embedding_models_dir()
    found: set[str] = set()
    catalog_ids = {str(m["id"]) for m in list_onnx_catalog_models()}
    for mid in catalog_ids:
        if is_model_downloaded(mid):
            found.add(mid)
    marker_root = root / ".downloaded"
    if marker_root.is_dir():
        for child in marker_root.iterdir():
            if not child.is_file():
                continue
            try:
                mid = child.read_text(encoding="utf-8").strip()
            except OSError:
                mid = child.name.replace("--", "/", 1)
            if mid in catalog_ids and is_model_downloaded(mid):
                found.add(mid)
    return sorted(found)


def delete_downloaded_model(model_name: str) -> bool:
    global _embedding_instance
    name = assert_catalog_model(model_name)
    with _embedding_inference_lock:
        if _embedding_instance is not None and _embedding_instance[:2] == (
            name,
            str(embedding_models_dir()),
        ):
            _embedding_instance = None
        try:
            return _delete_downloaded_model_files(name)
        finally:
            _model_weight_paths.cache_clear()


def _delete_downloaded_model_files(name: str) -> bool:
    removed = False
    targets = [model_cache_dir(name), _downloaded_marker_path(name)]
    for alias in _alias_cache_names(name):
        targets.append(model_cache_dir(alias))
        suffix = alias.split("/")[-1] if "/" in alias else alias
        targets.extend(
            [
                embedding_models_dir() / suffix,
                embedding_models_dir() / f"fast-{suffix}",
            ]
        )
    for path in targets:
        safe = _safe_under_cache(path)
        if safe is None:
            continue
        if safe.is_file():
            safe.unlink(missing_ok=True)
            removed = True
        elif safe.is_dir():
            shutil.rmtree(safe, ignore_errors=True)
            removed = True
    return removed


def _dir_size_bytes(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for root, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += (Path(root) / name).stat().st_size
            except OSError:
                continue
    return total


def _ui_progress_from_bytes(n: int, total: int | None) -> float | None:
    """Return downloaded-bytes fraction, or None when size is unknown."""
    if not total or total <= 0:
        return None
    return min(1.0, max(0.0, n / total))


def load_config(settings_get: Any) -> OnnxServiceConfig:
    raw = settings_get(_SETTINGS_KEY)
    if not raw:
        return OnnxServiceConfig()
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return OnnxServiceConfig()
    if not isinstance(data, dict):
        return OnnxServiceConfig()
    return OnnxServiceConfig.from_dict(data)


def embedding_prerequisites_ok_for_model(model: str) -> bool:
    if not local_embedding_deps_available():
        return False
    if not model:
        return False
    try:
        model = assert_catalog_model(model)
    except ValueError:
        return False
    return is_model_downloaded(model)


def require_embedding_prerequisites_for_model(model: str) -> str:
    require_local_embedding_deps()
    if not model:
        raise RuntimeError("ONNX embedding model is not configured or not downloaded")
    model = assert_catalog_model(model)
    if not is_model_downloaded(model):
        raise RuntimeError("ONNX embedding model is not configured or not downloaded")
    return model


def embedding_prerequisites_ok(settings_get: Any) -> bool:
    cfg = load_config(settings_get)
    return embedding_prerequisites_ok_for_model(cfg.model)


def require_embedding_prerequisites(settings_get: Any) -> OnnxServiceConfig:
    cfg = load_config(settings_get)
    require_embedding_prerequisites_for_model(cfg.model)
    return cfg


# One resident model and one inference at a time, shared by indexing, retrieval,
# and probes. A document-only semaphore would leave queries free to load copies.
_embedding_inference_lock = threading.Lock()
_embedding_instance: tuple[str, str, Any] | None = None


def _build_text_embedding(model: str) -> Any:
    from fastembed import TextEmbedding

    cache = embedding_models_dir()
    local_snapshot = _local_model_snapshot(model)
    if local_snapshot is not None:
        return TextEmbedding(
            model_name=model,
            cache_dir=str(cache),
            threads=2,
            specific_model_path=str(local_snapshot),
            local_files_only=True,
        )
    return TextEmbedding(model_name=model, cache_dir=str(cache), threads=2)


def embed_texts(model: str, texts: Sequence[str]) -> list[list[float]]:
    global _embedding_instance
    if not texts:
        return []
    require_local_embedding_deps()
    model = assert_catalog_model(model)
    cache_path = str(embedding_models_dir())
    out: list[list[float]] = []
    for text in texts:
        # Release between chunks so a query need not wait for the whole document.
        with _embedding_inference_lock:
            if _embedding_instance is None or _embedding_instance[:2] != (model, cache_path):
                # Release the old session before loading another model's weights.
                _embedding_instance = None
                _embedding_instance = (model, cache_path, _build_text_embedding(model))
            vectors = [
                [float(x) for x in vec]
                for vec in _embedding_instance[2].embed([text], batch_size=1)
            ]
            if len(vectors) != 1:
                raise RuntimeError("embedding count mismatch")
            out.extend(vectors)
    return out


async def probe_local_model(model: str) -> dict[str, Any]:
    """Time a tiny local embedding and report the vector width.

    Shared by the ONNX admin test endpoint and the generic provider probe so
    the local service is never mistaken for a remote OpenAI-compatible API.
    Runs entirely on-device: it must not issue any network request.
    """
    if not model:
        return {"ok": False, "error": "no ONNX model selected"}
    try:
        model = assert_catalog_model(model)
        await ensure_local_embedding_deps_async(allow_install=True)
    except (ValueError, RuntimeError) as exc:
        return {"ok": False, "error": str(exc)}
    if not is_model_downloaded(model):
        return {"ok": False, "error": "model is not downloaded yet; download it before testing"}

    def _run() -> int:
        vectors = embed_texts(model, [_LOCAL_PROBE_TEXT])
        if not vectors:
            raise RuntimeError("embedding returned no vectors")
        return len(vectors[0])

    started = time.perf_counter()
    try:
        loop = asyncio.get_running_loop()
        dim = await loop.run_in_executor(None, _run)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "latency_ms": (time.perf_counter() - started) * 1000.0, "dim": dim}


def save_config(settings_set: Any, config: OnnxServiceConfig) -> OnnxServiceConfig:
    settings_set(_SETTINGS_KEY, json.dumps(config.to_dict(), ensure_ascii=False))
    return config


def status_payload(settings_get: Any, download: OnnxDownloadState) -> dict[str, Any]:
    config = load_config(settings_get)
    downloaded = is_model_downloaded(config.model) if config.model else False
    deps_ok = local_embedding_deps_available()
    return {
        "enabled": config.enabled,
        "model": config.model,
        "ready": bool(config.enabled and downloaded and deps_ok),
        "downloaded": downloaded,
        "cache_dir": str(embedding_models_dir()),
        "download": download.to_dict(),
        "local_models": list_downloaded_models(),
        "presets": list(ONNX_PRESET_MODEL_IDS),
        "deps_available": deps_ok,
    }


class OnnxDownloadManager:
    """In-process download task tracker (one active download at a time)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state = OnnxDownloadState()
        self._task: asyncio.Task[None] | None = None

    @property
    def state(self) -> OnnxDownloadState:
        with self._lock:
            return OnnxDownloadState(
                status=self._state.status,
                progress=self._state.progress,
                error=self._state.error,
                model_name=self._state.model_name,
                task_id=self._state.task_id,
                updated_at=self._state.updated_at,
            )

    def _set(self, **kwargs: Any) -> None:
        with self._lock:
            for key, value in kwargs.items():
                setattr(self._state, key, value)
            self._state.updated_at = time.time()

    async def start_download(self, model_name: str) -> OnnxDownloadState:
        model_name = assert_catalog_model(model_name)
        await ensure_local_embedding_deps_async(allow_install=True)
        if is_model_downloaded(model_name):
            self._set(
                status=OnnxDownloadStatus.DONE,
                progress=1.0,
                error=None,
                model_name=model_name,
                task_id="",
            )
            return self.state

        task_id = uuid.uuid4().hex
        with self._lock:
            if self._state.status in {
                OnnxDownloadStatus.DOWNLOADING,
                OnnxDownloadStatus.LOADING,
            }:
                raise RuntimeError("another ONNX download is already running")
            self._state.status = OnnxDownloadStatus.DOWNLOADING
            self._state.progress = 0.0
            self._state.error = None
            self._state.model_name = model_name
            self._state.task_id = task_id
            self._state.updated_at = time.time()

        loop = asyncio.get_running_loop()

        async def _run() -> None:
            try:
                await loop.run_in_executor(None, self._download_sync, model_name)
                self._set(
                    status=OnnxDownloadStatus.DONE,
                    progress=1.0,
                    error=None,
                    model_name=model_name,
                )
            except Exception as exc:
                logger.exception("ONNX model download failed: %s", model_name)
                self._set(
                    status=OnnxDownloadStatus.FAILED,
                    progress=0.0,
                    error=str(exc),
                    model_name=model_name,
                )

        self._task = asyncio.create_task(_run())
        return self.state

    def _download_sync(self, model_name: str) -> None:
        cache = embedding_models_dir()
        meta = get_onnx_model_meta(model_name)
        size_gb = meta.get("size_gb")
        expected_bytes: int | None = None
        try:
            if size_gb is not None:
                expected_bytes = int(float(size_gb) * (1024**3))
        except (TypeError, ValueError):
            expected_bytes = None

        stop = threading.Event()
        baseline = _dir_size_bytes(cache)
        snapshot_total: int | None = None
        best_bytes = 0

        def _apply_bytes(n: int, total: int | None) -> None:
            nonlocal snapshot_total, best_bytes
            if total and total > 0:
                snapshot_total = max(snapshot_total or 0, total)
            best_bytes = max(best_bytes, n)
            denom = snapshot_total
            if expected_bytes:
                denom = max(denom or 0, expected_bytes)
            ratio = _ui_progress_from_bytes(best_bytes, denom)
            if ratio is None:
                return
            with self._lock:
                if self._state.status != OnnxDownloadStatus.DOWNLOADING:
                    return
                if ratio <= self._state.progress:
                    return
                self._state.progress = ratio
                self._state.updated_at = time.time()

        def _watch() -> None:
            while not stop.wait(0.5):
                grown = max(0, _dir_size_bytes(cache) - baseline)
                _apply_bytes(grown, None)

        def _on_tqdm(n: int, total: int | None, desc: str) -> None:
            if "fetching" in desc.lower():
                return
            _apply_bytes(n, total)

        watcher = threading.Thread(target=_watch, name="onnx-dl-progress", daemon=True)
        watcher.start()
        self._set(status=OnnxDownloadStatus.DOWNLOADING, progress=0.0)
        try:
            winner = download_model_raced(model_name, cache, on_progress=_on_tqdm)
            logger.info("ONNX model %s fetched from %s", model_name, winner)
            mark_model_downloaded(model_name)
            try:
                self._set(status=OnnxDownloadStatus.LOADING)
                _build_text_embedding(model_name)
            except ImportError:
                pass
        finally:
            stop.set()
            watcher.join(timeout=2.0)


class OnnxDepsInstallStatus(StrEnum):
    IDLE = "idle"
    PREPARING = "preparing"
    INSTALLING = "installing"
    VERIFYING = "verifying"
    DONE = "done"
    FAILED = "failed"


@dataclass(frozen=True)
class OnnxDepsInstallState:
    status: OnnxDepsInstallStatus = OnnxDepsInstallStatus.IDLE
    progress: float = 0.0
    stage: str = ""
    detail: str = ""
    error: str | None = None
    task_id: str = ""
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {**asdict(self), "status": self.status.value}


# Send only known activity names to the dashboard. Installer output may
# contain private package indexes, credentials and local filesystem paths.
_INSTALL_PROGRESS = {
    "collecting": 0.25,
    "resolved": 0.35,
    "downloading": 0.45,
    "prepared": 0.65,
    "installing": 0.75,
    "installed": 0.85,
}


class OnnxDepsInstallManager:
    """One background install per server process, with immutable polling snapshots."""

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._state = OnnxDepsInstallState()
        self._task: asyncio.Task[None] | None = None

    @property
    def state(self) -> OnnxDepsInstallState:
        return self._state

    def _stage(self, status: OnnxDepsInstallStatus, progress: float) -> None:
        self._state = OnnxDepsInstallState(
            status=status, stage=status.value, progress=progress, task_id=self._state.task_id
        )

    async def start_install(self) -> OnnxDepsInstallState:
        async with self._lock:
            if self._task is not None and not self._task.done():
                return self._state
            try:
                ready = await asyncio.to_thread(local_embedding_deps_available)
            except (ImportError, OSError, RuntimeError):
                # A broken native import also needs the repair path.
                ready = False
            self._state = OnnxDepsInstallState(task_id=uuid.uuid4().hex)
            if ready:
                self._stage(OnnxDepsInstallStatus.DONE, 1.0)
            else:
                self._stage(OnnxDepsInstallStatus.PREPARING, 0.10)
                self._task = asyncio.create_task(self._run())
            return self._state

    def _advance(self, progress: float, detail: str) -> None:
        if self._state.status == OnnxDepsInstallStatus.INSTALLING:
            self._state = replace(
                self._state,
                progress=max(self._state.progress, progress),
                detail=detail,
                updated_at=time.time(),
            )

    @staticmethod
    def _prepare() -> None:
        _purge_failed_imports()
        _check_windows_runtime()
        if not (find_uv_binary() or pip_importable() or find_spec("ensurepip")):
            raise RuntimeError("No Python package installer is available.")

    @staticmethod
    def _verify() -> None:
        _reset_embedding_cache()
        _check_windows_runtime(refresh=True)
        if not local_embedding_deps_available():
            raise RuntimeError("Local embedding components could not be loaded.")

    async def _run(self) -> None:
        loop = asyncio.get_running_loop()

        def on_progress(line: str) -> None:
            words = line.lower().split()
            if words[:1] == ["successfully"]:
                words = words[1:]
            if words and words[0] in _INSTALL_PROGRESS:
                loop.call_soon_threadsafe(self._advance, _INSTALL_PROGRESS[words[0]], words[0])

        try:
            await asyncio.to_thread(self._prepare)
            self._stage(OnnxDepsInstallStatus.INSTALLING, 0.20)
            install = loop.run_in_executor(
                None,
                partial(
                    install_packages,
                    _LOCAL_EMBEDDING_SPEC,
                    is_satisfied=_check_install,
                    import_modules=("fastembed", "huggingface_hub"),
                    timeout=300,
                    on_progress=on_progress,
                ),
            )
            while not install.done():
                await asyncio.wait([install], timeout=2)
                if not install.done() and self._state.progress < 0.80:
                    self._advance(min(0.80, self._state.progress + 0.01), self._state.detail)
            await install
            self._stage(OnnxDepsInstallStatus.VERIFYING, 0.90)
            await asyncio.to_thread(self._verify)
            self._stage(OnnxDepsInstallStatus.DONE, 1.0)
        except Exception:
            logger.exception("Local embedding dependency installation failed")
            await asyncio.to_thread(_reset_embedding_cache)
            error = (
                "Could not load local embedding components. Restart the server and retry."
                if self._state.status == OnnxDepsInstallStatus.VERIFYING
                else "Could not install local embedding components. Check the network and server logs, then retry."
            )
            self._state = replace(
                self._state,
                status=OnnxDepsInstallStatus.FAILED,
                progress=0.0,
                detail="",
                error=error,
                updated_at=time.time(),
            )


DOWNLOAD_MANAGER = OnnxDownloadManager()
DEPS_INSTALL_MANAGER = OnnxDepsInstallManager()
