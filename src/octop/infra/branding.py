"""Instance branding. Only normalized, bounded PNGs cross the publication boundary."""

from __future__ import annotations

import base64
import hashlib
import json
from functools import lru_cache
from io import BytesIO
from typing import Literal, Protocol
from zipfile import ZipFile

from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from octop.infra.errors import ErrorCode, OctopError

MAX_BYTES = 2 * 1024 * 1024
_META = "branding"
_ORIGINALS = "branding.sources"
_SLOTS = ("mark", "light", "dark")
ImageSlot = Literal["mark", "light", "dark", "apple", "pwa", "maskable"]


class Settings(Protocol):
    def get(self, key: str) -> str | None: ...
    def set_many(self, values: dict[str, str]) -> None: ...


class Branding(BaseModel):
    show_version: bool = True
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


def _encode(image: Image.Image, fmt: str = "PNG") -> bytes:
    output = BytesIO()
    image.save(output, format=fmt)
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
            valid_ratio = width == height if mark else 2 * height <= width <= 5 * height
            if not valid_ratio:
                ratio = "1:1" if mark else "2:1–5:1"
                raise _invalid(slot, f"{slot} {width} × {height} px, expected {ratio}")
            image = oriented.convert("RGBA")
            image.info.clear()
            if not image.getbbox():
                raise ValueError
            image.thumbnail((1024, 1024 if mark else 384), Image.Resampling.LANCZOS)
            normalized = _encode(image)
            # Bound even incompressible artwork without rejecting an otherwise valid upload.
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
) -> Branding:
    if not reset and not uploads and not clear and use_mark is None:
        view = read_branding(repo).model_copy(update={"show_version": show_version})
        repo.set_many({_META: view.model_dump_json()})
        return view

    sources = {} if reset else _sources(repo)
    for name in clear:
        sources.pop(name, None)
    for name, data in uploads.items():
        sources[name] = _b64(_normalize(data, slot=name))
    if use_mark is None:
        use_mark = not reset and read_branding(repo).use_mark

    images = dict.fromkeys((*_SLOTS, "apple", "pwa", "maskable"), "")
    view = Branding(show_version=show_version)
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


def _svg(png: bytes) -> bytes:
    with Image.open(BytesIO(png)) as image:
        width, height = image.size
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'viewBox="0 0 {width} {height}" width="{width}" height="{height}">'
        f'<image width="{width}" height="{height}" xlink:href="data:image/png;base64,{_b64(png)}"/>'
        "</svg>"
    ).encode()


def export_branding(repo: Settings) -> bytes:
    sources = _sources(repo)
    if not sources:
        raise OctopError(ErrorCode.NOT_FOUND, "No custom logo")
    view = read_branding(repo)

    def image_for(slot: ImageSlot) -> bytes | None:
        name = view.resolve(slot)
        return base64.b64decode(sources[name]) if name and name in sources else None

    return _archive(image_for("mark"), image_for("light"), image_for("dark"))


@lru_cache(maxsize=1)
def _archive(mark: bytes | None, light: bytes | None, dark: bytes | None) -> bytes:
    """Mirror tracked source paths only. No user-supplied names or SVG markup."""
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        public = "dashboard/public/"
        renderer = "desktop/src/renderer/src/assets/"
        for prefix in (public, renderer):
            if light:
                archive.writestr(prefix + "logo_horizontal_dark.png", light)
            if dark:
                archive.writestr(prefix + "logo_horizontal_white.png", dark)
        if light:
            archive.writestr("docs/assets/octop-logo.svg", _svg(light))
        if mark:
            _write_icons(archive, mark)
    return output.getvalue()


def _write_icons(archive: ZipFile, mark: bytes) -> None:
    with Image.open(BytesIO(mark)) as image:
        public = "dashboard/public/"
        svg = _svg(mark)
        for name in ("favico", "logo_mark", "logo_vertical_dark", "logo_vertical_white"):
            archive.writestr(f"{public}{name}.svg", svg)
        for name in ("dashboard", "octop"):
            archive.writestr(f"dashboard/src/assets/channels/{name}.svg", svg)
        archive.writestr("desktop/src/renderer/src/assets/octop-mark.svg", svg)
        icons = {n: _encode(_square(image, n)) for n in (64, 192, 256, 512)}
        archive.writestr(public + "apple-touch-icon.png", _encode(_square(image, 180, opaque=True)))
        for size in (192, 512):
            archive.writestr(f"{public}pwa-{size}.png", icons[size])
        archive.writestr("desktop/src/resources/icon.png", icons[512])
        archive.writestr("desktop/src/resources/icon.ico", _encode(_square(image, 256), "ICO"))
        archive.writestr("desktop/src/resources/icon.icns", _encode(_square(image, 1024), "ICNS"))
        archive.writestr(
            "src/octop/infra/control/desktop/scripts/linux/v1.0/start-menu.png", icons[192]
        )
        for host in ("docker", "native"):
            archive.writestr(f"fnos/{host}/ICON.PNG", icons[512])
            archive.writestr(f"fnos/{host}/ICON_256.PNG", icons[256])
            for size in (64, 256):
                archive.writestr(f"fnos/{host}/app/ui/images/icon_{size}.png", icons[size])
