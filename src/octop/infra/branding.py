"""Instance branding. Only normalized, bounded PNGs cross the publication boundary."""

from __future__ import annotations

import base64
import hashlib
import json
from io import BytesIO
from typing import Literal, Protocol

from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from octop.infra.errors import ErrorCode, OctopError

MAX_BYTES = 2 * 1024 * 1024
MAX_PAGE_TITLE_LENGTH = 64
_WORDMARK_SIZE = (753, 289)  # Both built-in logo_horizontal_*.png canvases.
_META = "branding"
_ORIGINALS = "branding.sources"
_SLOTS = ("mark", "light", "dark")
ImageSlot = Literal["mark", "light", "dark", "apple", "pwa", "maskable"]


class Settings(Protocol):
    def get(self, key: str) -> str | None: ...
    def set_many(self, values: dict[str, str]) -> None: ...


class Branding(BaseModel):
    show_version: bool = True
    page_title: str = Field(default="", max_length=MAX_PAGE_TITLE_LENGTH)
    revision: str = Field(default="", pattern=r"^(?:[0-9a-f]{20})?$")
    mark: bool = False
    light: bool = False
    dark: bool = False
    use_mark: bool = False

    def resolve(self, slot: ImageSlot) -> ImageSlot | None:
        if slot in ("light", "dark"):
            if (slot == "light" and self.light) or (slot == "dark" and self.dark):
                return slot
            return "mark" if self.mark and self.use_mark else None
        return slot if self.mark else None


def read_branding(repo: Settings | None) -> Branding:
    raw = repo.get(_META) if repo else None
    view = Branding.model_validate_json(raw) if raw else Branding()
    # Older revisions always included a main logo, even without a mark flag.
    if view.revision and "mark" not in view.model_fields_set:
        view.mark = True
    return view


def _invalid(slot: str, detail: str) -> OctopError:
    return OctopError(
        ErrorCode.APP_CONFIG_INVALID, detail, details={"detail": detail, "slot": slot}
    )


def _encode(image: Image.Image) -> bytes:
    output = BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def _square(image: Image.Image, size: int, *, inset: int = 0, opaque: bool = False) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), "white" if opaque else (0, 0, 0, 0))
    edge = size - 2 * inset
    fitted = ImageOps.contain(image, (edge, edge), Image.Resampling.LANCZOS)
    canvas.alpha_composite(fitted, ((size - fitted.width) // 2, (size - fitted.height) // 2))
    return canvas


def _normalize(data: bytes, *, slot: str) -> bytes:
    if len(data) > MAX_BYTES:
        raise _invalid(slot, "Logo > 2 MiB")
    try:
        with Image.open(BytesIO(data), formats=("PNG", "JPEG", "WEBP")) as source:
            if max(source.size) > 4096 or getattr(source, "is_animated", False):
                raise ValueError
            oriented = ImageOps.exif_transpose(source)
            width, height = oriented.size
            mark = slot == "mark"
            target = (1024, 1024) if mark else _WORDMARK_SIZE
            valid_ratio = width * target[1] == height * target[0]
            if not valid_ratio:
                ratio = "1:1" if mark else f"{target[0]}:{target[1]}"
                raise _invalid(slot, f"{slot} {width} × {height} px, expected {ratio}")
            image = oriented.convert("RGBA")
            image.info.clear()
            if not image.getbbox():
                raise ValueError
            image.thumbnail(target, Image.Resampling.LANCZOS)
            normalized = _encode(image)
            # Keep the exact wordmark frame even for noisy artwork over the desktop cache limit.
            if not mark and len(normalized) > 512 * 1024:
                return _encode(image.quantize(method=Image.Quantize.FASTOCTREE))
            while len(normalized) > 512 * 1024:
                image.thumbnail((image.width * 3 // 4, max(1, image.height * 3 // 4)))
                normalized = _encode(image)
            return normalized
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise _invalid(slot, "Logo (static PNG / JPEG / WebP, ≤ 4096 × 4096)") from exc


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _sources(repo: Settings) -> dict[str, str]:
    return dict(json.loads(repo.get(_ORIGINALS) or "{}"))


def save_branding(
    repo: Settings,
    *,
    show_version: bool,
    uploads: dict[str, bytes],
    clear: list[str],
    reset: bool,
    use_mark: bool | None = None,
    page_title: str | None = None,
) -> Branding:
    current = read_branding(repo)
    title = current.page_title if page_title is None else page_title.strip()
    if len(title) > MAX_PAGE_TITLE_LENGTH or any(ord(c) < 32 for c in title):
        raise _invalid(
            "page_title",
            f"Page title must be one line of at most {MAX_PAGE_TITLE_LENGTH} characters",
        )
    if not reset and not uploads and not clear and use_mark is None:
        view = current.model_copy(update={"show_version": show_version, "page_title": title})
        repo.set_many({_META: view.model_dump_json()})
        return view

    sources = {} if reset else _sources(repo)
    for name in clear:
        sources.pop(name, None)
    for name, data in uploads.items():
        sources[name] = _b64(_normalize(data, slot=name))
    if use_mark is None:
        use_mark = not reset and current.use_mark

    images = dict.fromkeys((*_SLOTS, "apple", "pwa", "maskable"), "")
    view = Branding(show_version=show_version, page_title=title)
    originals = json.dumps(sources, sort_keys=True)
    if sources:
        view.mark = "mark" in sources
        view.light = "light" in sources
        view.dark = "dark" in sources
        view.use_mark = use_mark and view.mark and not (view.light and view.dark)
        revision = originals + ("+mark" if view.use_mark else "")
        view.revision = hashlib.sha256(revision.encode()).hexdigest()[:20]
    if view.mark:
        with Image.open(BytesIO(base64.b64decode(sources["mark"]))) as mark:
            images["mark"] = _b64(_encode(_square(mark, 192)))
            images["apple"] = _b64(_encode(_square(mark, 180, opaque=True)))
            images["pwa"] = _b64(_encode(_square(mark, 512)))
            images["maskable"] = _b64(_encode(_square(mark, 512, inset=112, opaque=True)))
    for name in ("light", "dark"):
        images[name] = sources.get(name, "")
    # A single transaction publishes all renditions. Reads of the public view
    # never deserialize the original uploads or any other settings.
    repo.set_many(
        {
            _META: view.model_dump_json(),
            _ORIGINALS: originals,
            **{f"branding.image.{name}": value for name, value in images.items()},
        }
    )
    return view


def read_image(repo: Settings | None, slot: ImageSlot) -> bytes:
    raw = repo.get(f"branding.image.{slot}") if repo else None
    if not raw:
        raise OctopError(ErrorCode.NOT_FOUND, "No custom logo")
    return base64.b64decode(raw)
