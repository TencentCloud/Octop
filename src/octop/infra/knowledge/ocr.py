"""Optional OCR backends for knowledge-base images and scanned PDFs."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
import threading
from collections.abc import Collection, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from langchain_core.messages import HumanMessage

from octop.infra.agents.providers.model_flags import is_chat_eligible_model, is_vision_model
from octop.infra.agents.providers.probe import build_probe_chat_model
from octop.infra.knowledge.gate import docker_full_image_hint
from octop.infra.knowledge.provider_missing import KnowledgeProviderMissing, stale_reason
from octop.infra.utils.llm_text import llm_text_content
from octop.infra.utils.runtime_packages import PackageInstallSpec, install_packages

logger = logging.getLogger(__name__)

OCR_IMAGE_SUFFIXES = frozenset({".png", ".jpg", ".jpeg", ".webp"})

_ENABLED_KEY = "knowledge_ocr_enabled"
_BACKEND_KEY = "knowledge_ocr_backend"
_MODEL_KEY = "knowledge_ocr_model"
_PROVIDER_ID_KEY = "knowledge_ocr_provider_id"
_LOCAL_PACKAGES = (
    "rapidocr>=3.4,<4",
    "onnxruntime>=1.17",
    "pymupdf>=1.24",
    "shapely>=2.2.0",
)
_LOCAL_SPEC = PackageInstallSpec(packages=_LOCAL_PACKAGES)
_PDF_SPEC = PackageInstallSpec(packages=("pymupdf>=1.24",))
_deps_lock = threading.Lock()
_ocr_deps: dict[bool, bool] = {}
_OCR_PROMPT = (
    "Transcribe all visible text in this image exactly. Preserve reading order, headings, "
    "lists, and table rows. Return only the transcription, without commentary."
)

# A remote vision model that never received the image answers with a refusal such as
# "No image was attached. Please upload an image.". That is not source text: indexing it
# poisons the knowledge base and still marks the document ready. Refusals are short and
# addressed to the caller, so require both a short answer and a refusal phrasing; a real
# page that merely mentions uploading an image stays well above the length bound.
_OCR_REFUSAL_MAX_CHARS = 400
_OCR_REFUSAL_RE = re.compile(
    r"no image (?:was |is |has been )?(?:attached|provided|found|received|included)"
    r"|(?:don'?t|do not|can'?t|cannot|unable to|didn'?t) "
    r"(?:see|find|detect|receive|locate)[^.\n]{0,30}(?:image|picture|photo|scan|attachment)"
    r"|please (?:attach|upload|provide|send|share)[^.\n]{0,40}"
    r"(?:image|picture|photo|scan|attachment|file)"
    r"|未(?:收到|看到|检测到|获取到)[^。\n]{0,10}(?:图片|图像|照片|附件)"
    r"|请(?:上传|提供|重新上传|发送)[^。\n]{0,10}(?:图片|图像|照片|附件|文件)",
    re.IGNORECASE,
)


def _is_no_image_refusal(text: str) -> bool:
    """Return ``True`` when OCR output is the model asking for an image, not a transcription."""
    stripped = text.strip()
    if not stripped or len(stripped) > _OCR_REFUSAL_MAX_CHARS:
        return False
    return _OCR_REFUSAL_RE.search(stripped) is not None


_local_engine: Any | None = None
_local_engine_lock = threading.Lock()


class OcrExtractor(Protocol):
    def __call__(self, path: Path) -> str: ...


@dataclass(frozen=True)
class OcrConfig:
    enabled: bool
    backend: str
    model: str
    provider_id: str


def _as_bool(value: str | None) -> bool:
    if value is None:
        return False
    try:
        decoded: Any = json.loads(value)
    except json.JSONDecodeError:
        decoded = value
    if isinstance(decoded, bool):
        return decoded
    return str(decoded).strip().lower() == "true"


def load_ocr_config(settings_get: Any) -> OcrConfig:
    backend = (settings_get(_BACKEND_KEY) or "onnx").strip().lower()
    return OcrConfig(
        enabled=_as_bool(settings_get(_ENABLED_KEY)),
        backend=backend if backend in {"onnx", "remote"} else "onnx",
        model=(settings_get(_MODEL_KEY) or "").strip(),
        provider_id=(settings_get(_PROVIDER_ID_KEY) or "").strip(),
    )


def _probe_ocr_deps(*, local: bool) -> bool:
    try:
        import pymupdf  # noqa: F401

        if local:
            import rapidocr  # noqa: F401
    except ImportError:
        return False
    return True


def _ocr_deps_available(*, local: bool) -> bool:
    with _deps_lock:
        if local not in _ocr_deps:
            _ocr_deps[local] = _probe_ocr_deps(local=local)
        return _ocr_deps[local]


def _reset_ocr_deps_cache() -> None:
    with _deps_lock:
        _ocr_deps.clear()


def local_ocr_deps_available() -> bool:
    return _ocr_deps_available(local=True)


def pdf_ocr_deps_available() -> bool:
    return _ocr_deps_available(local=False)


def ensure_ocr_deps(*, backend: str) -> str:
    local = backend == "onnx"
    available = local_ocr_deps_available if local else pdf_ocr_deps_available
    if available():
        return "ready"
    try:
        outcome = install_packages(
            _LOCAL_SPEC if local else _PDF_SPEC,
            timeout=180,
            is_satisfied=lambda: _probe_ocr_deps(local=local),
            import_modules=("rapidocr", "onnxruntime", "pymupdf") if local else ("pymupdf",),
        )
    finally:
        # Both probes depend on pymupdf, even when installing only the PDF extra.
        _reset_ocr_deps_cache()
    if not available():
        label = "Local" if local else "PDF"
        raise RuntimeError(f"{label} OCR components were installed but could not be loaded")
    return outcome


async def ensure_ocr_deps_async(*, backend: str) -> str:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, lambda: ensure_ocr_deps(backend=backend))


def _provider_for_config(provider_repo: Any, config: OcrConfig) -> Any | None:
    if provider_repo is None or not config.provider_id.isdigit():
        return None
    return provider_repo.get(int(config.provider_id))


def _remote_ready(provider: Any | None, model_id: str) -> bool:
    if not (provider and provider.enabled and provider.api_key and provider.base_url and model_id):
        return False
    return any(
        str(model.get("id") or "").strip() == model_id
        and is_chat_eligible_model(
            model,
            provider_name=provider.name,
            provider_api_key=provider.api_key,
        )
        and is_vision_model(model)
        for model in provider.get_models()
    )


def get_ocr_capability(
    settings_get: Any, provider_repo: Any = None, *, probe_local_deps: bool = True
) -> dict[str, Any]:
    config = load_ocr_config(settings_get)
    provider = _provider_for_config(provider_repo, config)
    local = config.backend == "onnx"
    if probe_local_deps or (local and config.enabled):
        deps_available = local_ocr_deps_available() if local else pdf_ocr_deps_available()
    else:
        # Catalog callers only need active OCR readiness. Reuse prior probes
        # without importing optional packages or caching a negative result.
        with _deps_lock:
            deps_available = _ocr_deps.get(local, False)
    provider_ready = _remote_ready(provider, config.model)
    prerequisites_ok = deps_available if local else provider_ready
    payload = {
        "enabled": config.enabled,
        "backend": config.backend,
        "model": config.model,
        "provider_id": config.provider_id,
        "prerequisites_ok": prerequisites_ok,
        "usable": config.enabled and prerequisites_ok,
        "checks": {
            "deps_available": deps_available,
            "provider_ready": provider_ready,
        },
    }
    if config.backend == "remote":
        missing = stale_reason(provider_repo, config.provider_id)
        if missing:
            payload["stale_reason"] = missing
    return payload


def warn_if_local_ocr_deps_missing(settings_get: Any, provider_repo: Any = None) -> None:
    """Log when persisted local OCR cannot import its runtime after a recreate."""
    capability = get_ocr_capability(settings_get, provider_repo, probe_local_deps=False)
    if not capability["enabled"] or capability["backend"] != "onnx":
        return
    if capability["checks"]["deps_available"]:
        return
    logger.warning(
        "Knowledge OCR is enabled with the local backend, but its Python packages "
        "are not importable. Use an image built with the knowledge-ocr extra; "
        "packages installed into the container writable layer are discarded on recreate.%s",
        docker_full_image_hint(),
    )


def set_ocr_settings(
    settings_set: Any,
    *,
    enabled: bool,
    backend: str | None,
    model: str | None,
    provider_id: str | None,
    provider_repo: Any = None,
) -> None:
    config = validate_ocr_settings(
        enabled=enabled,
        backend=backend,
        model=model,
        provider_id=provider_id,
        provider_repo=provider_repo,
    )
    settings_set(_ENABLED_KEY, "true" if enabled else "false")
    settings_set(_BACKEND_KEY, config.backend)
    settings_set(_MODEL_KEY, config.model if config.backend == "remote" else "rapidocr")
    settings_set(_PROVIDER_ID_KEY, config.provider_id if config.backend == "remote" else "")


def validate_ocr_settings(
    *,
    enabled: bool,
    backend: str | None,
    model: str | None,
    provider_id: str | None,
    provider_repo: Any = None,
) -> OcrConfig:
    selected_backend = (backend or "onnx").strip().lower()
    if selected_backend not in {"onnx", "remote"}:
        raise ValueError("knowledge OCR backend must be onnx or remote")
    selected_model = (model or "").strip()
    selected_provider_id = (provider_id or "").strip()
    if enabled and selected_backend == "onnx" and not local_ocr_deps_available():
        raise RuntimeError("knowledge local OCR prerequisites are not satisfied")
    if enabled and selected_backend == "remote":
        config = OcrConfig(True, selected_backend, selected_model, selected_provider_id)
        provider = _provider_for_config(provider_repo, config)
        if provider is None:
            raise KnowledgeProviderMissing("ocr", selected_provider_id, selected_model)
        if not _remote_ready(provider, selected_model):
            raise ValueError("knowledge remote OCR provider is not ready")
    return OcrConfig(enabled, selected_backend, selected_model, selected_provider_id)


_MAX_PDF_RENDER_EDGE = 2400


class _OptionalOcr:
    def __init__(self, services: Any) -> None:
        self._services = services

    def __call__(self, path: Path) -> str:
        return require_ocr_extractor(self._services)(path)

    def extract_pages(self, path: Path, page_indices: Collection[int]) -> dict[int, str]:
        extractor = require_ocr_extractor(self._services)
        per_page = getattr(extractor, "extract_pages", None)
        if callable(per_page):
            result: dict[int, str] = per_page(path, page_indices)
            return result
        text = extractor(path)
        return {min(page_indices): text} if page_indices and text else {}


def require_ocr_extractor(services: Any) -> OcrExtractor:
    config = load_ocr_config(services.settings_repo.get)
    if not config.enabled:
        raise RuntimeError("knowledge OCR is not enabled")
    if config.backend == "onnx":
        if not local_ocr_deps_available():
            raise RuntimeError("knowledge local OCR prerequisites are not satisfied")
        return _LocalOcr()
    provider = _provider_for_config(services.provider_repo, config)
    if not _remote_ready(provider, config.model):
        raise RuntimeError("knowledge remote OCR provider is not ready")
    return _RemoteOcr(provider, config.model)


def optional_ocr_extractor(services: Any) -> OcrExtractor | None:
    if not load_ocr_config(services.settings_repo.get).enabled:
        return None
    return _OptionalOcr(services)


def _render_pdf_page_png(page: Any, pymupdf_api: Any) -> bytes:
    scale = 2.0
    rect = getattr(page, "rect", None)
    longest = max(float(getattr(rect, "width", 0.0)), float(getattr(rect, "height", 0.0)))
    if longest > 0 and longest * scale > _MAX_PDF_RENDER_EDGE:
        scale = _MAX_PDF_RENDER_EDGE / longest
    return bytes(
        page.get_pixmap(matrix=pymupdf_api.Matrix(scale, scale), alpha=False).tobytes("png")
    )


def _pdf_image_inputs(
    path: Path, page_indices: Collection[int] | None = None
) -> Iterator[tuple[int, bytes, str]]:
    import pymupdf

    pymupdf_api: Any = pymupdf
    wanted = set(page_indices) if page_indices is not None else None
    document = pymupdf_api.open(path)
    try:
        for index, page in enumerate(document):
            if wanted is not None and index not in wanted:
                continue
            yield index, _render_pdf_page_png(page, pymupdf_api), "image/png"
    finally:
        document.close()


def _image_inputs(path: Path) -> Iterator[tuple[bytes, str]]:
    if path.suffix.lower() != ".pdf":
        media_type = {
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
        }.get(path.suffix.lower(), "image/png")
        yield path.read_bytes(), media_type
        return

    for _index, data, media_type in _pdf_image_inputs(path):
        yield data, media_type


def _rapidocr_engine() -> Any:
    global _local_engine
    with _local_engine_lock:
        if _local_engine is None:
            from rapidocr import RapidOCR

            _local_engine = RapidOCR()
        return _local_engine


def _extract_local_image(engine: Any, data: bytes) -> str:
    with _local_engine_lock:
        result = engine(data)
    text = getattr(result, "txts", None)
    if isinstance(text, (list, tuple)):
        return "\n".join(str(line) for line in text if str(line).strip())
    return str(text or "").strip()


def _extract_local(path: Path) -> str:
    engine = _rapidocr_engine()
    parts: list[str] = []
    for data, _media_type in _image_inputs(path):
        page_text = _extract_local_image(engine, data)
        if page_text:
            parts.append(page_text)
    return "\n\n".join(parts)


class _LocalOcr:
    def __call__(self, path: Path) -> str:
        return _extract_local(path)

    def extract_pages(self, path: Path, page_indices: Collection[int]) -> dict[int, str]:
        if not page_indices:
            return {}
        engine = _rapidocr_engine()
        results: dict[int, str] = {}
        for index, data, _media_type in _pdf_image_inputs(path, page_indices):
            page_text = _extract_local_image(engine, data)
            if page_text:
                results[index] = page_text
        return results


class _RemoteOcr:
    def __init__(self, provider: Any, model_id: str) -> None:
        self._model = build_probe_chat_model(provider, model_id=model_id)

    def _transcribe_image(self, path: Path, data: bytes, media_type: str) -> str:
        encoded = base64.b64encode(data).decode("ascii")
        message = HumanMessage(
            content=[
                {"type": "text", "text": _OCR_PROMPT},
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{media_type};base64,{encoded}"},
                },
            ]
        )
        text = llm_text_content(self._model.invoke([message]))
        if not text:
            return ""
        if _is_no_image_refusal(text):
            # Indexing a refusal would mark the document ready with junk chunks; an empty
            # result instead fails the document with "no extractable text".
            logger.warning(
                "remote OCR returned a no-image refusal for %s; treating the page as empty",
                path.name,
            )
            return ""
        return text

    def __call__(self, path: Path) -> str:
        parts: list[str] = []
        for data, media_type in _image_inputs(path):
            text = self._transcribe_image(path, data, media_type)
            if text:
                parts.append(text)
        return "\n\n".join(parts)

    def extract_pages(self, path: Path, page_indices: Collection[int]) -> dict[int, str]:
        if not page_indices:
            return {}
        results: dict[int, str] = {}
        for index, data, media_type in _pdf_image_inputs(path, page_indices):
            text = self._transcribe_image(path, data, media_type)
            if text:
                results[index] = text
        return results
