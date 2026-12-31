"""Images attached to an ``octop code`` turn.

A pasted path, or the image on the clipboard, is copied under the expert
directory. File tools can read that copy; the original clipboard path sits
outside the project and they cannot.
"""

from __future__ import annotations

import base64
import os
import re
import select
import subprocess
import sys
import tempfile
import time
import uuid
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from rich.text import Text

MAX_IMAGES = 4
MAX_SOURCE_BYTES = 20 * 1024 * 1024
MAX_MODEL_BYTES = 2 * 1024 * 1024
_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp"}
_MODEL_MIME = {"image/png", "image/jpeg", "image/gif", "image/webp"}
_EXT = r"(?:png|jpe?g|gif|webp|bmp)"
_IMAGE_ROOT = r"(?:[a-z]:[\\/]|~|/)"
_PATH = re.compile(
    rf"file://[^\s'\"]+\.{_EXT}"
    rf"|['\"](?P<quoted>{_IMAGE_ROOT}[^'\"]+\.{_EXT})['\"]"
    rf"|(?P<bare>{_IMAGE_ROOT}[^\n'\"]+?\.{_EXT})",
    re.IGNORECASE,
)
_LINE_PATH = re.compile(rf"^\s*['\"]?(?P<path>.+\.{_EXT})['\"]?\s*$", re.IGNORECASE)
MARKER = re.compile(r"\[image ([0-9a-f]{8}) ([^\]\n]+)\]")
_CLIP_TIMEOUT = 2
_CELL = (9, 18)
_PROTOCOL: str | None = None
_NEXT_IMAGE_ID = 1
_KITTY_CHUNK = 4096
_MAX_COLS = 60
_MAX_ROWS = 18


@dataclass(frozen=True)
class Attachment:
    """One image copied into the expert directory for this session."""

    token: str
    name: str
    path: Path
    mime: str
    data: bytes

    @property
    def marker(self) -> str:
        return f"[image {self.token} {self.name}]"


def safe_name(name: str) -> str:
    base = Path(name).name.strip() or "image.png"
    cleaned = re.sub(r"[^\w.\-]+", "_", base, flags=re.ASCII).strip("._") or "image"
    suffix = Path(cleaned).suffix.lower()
    if suffix not in _SUFFIXES:
        cleaned += ".png"
        suffix = ".png"
    stem = cleaned[: -len(suffix)] or "image"
    return stem[: 80 - len(suffix)] + suffix


def fit_image(data: bytes) -> tuple[bytes, str]:
    """Return image bytes the model can take, shrinking only when needed."""
    from PIL import Image

    if len(data) > MAX_SOURCE_BYTES:
        raise ValueError("image is too large")
    try:
        opened = Image.open(BytesIO(data))
    except Image.DecompressionBombError as exc:
        raise ValueError("image is too large") from exc
    with opened:
        try:
            opened.load()
        except Image.DecompressionBombError as exc:
            raise ValueError("image is too large") from exc
        fmt = (opened.format or "PNG").upper()
        mime = Image.MIME.get(fmt, "image/png")
        if len(data) <= MAX_MODEL_BYTES and mime in _MODEL_MIME:
            return data, mime
        image = opened.convert("RGB")
    image.thumbnail((1568, 1568))
    quality = 85
    while quality >= 40:
        buf = BytesIO()
        image.save(buf, format="JPEG", quality=quality)
        out = buf.getvalue()
        if len(out) <= MAX_MODEL_BYTES:
            return out, "image/jpeg"
        quality -= 15
    raise ValueError("image is too large")


def store_image(expert_home: Path, data: bytes, name: str) -> Attachment:
    """Copy *data* into ``code-attachments`` and return the stored image."""
    fitted, mime = fit_image(data)
    token = uuid.uuid4().hex[:8]
    filename = safe_name(name)
    if mime == "image/jpeg" and Path(filename).suffix.lower() not in {".jpg", ".jpeg"}:
        filename = f"{Path(filename).stem}.jpg"
    folder = expert_home / "code-attachments"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{token}-{filename}"
    path.write_bytes(fitted)
    return Attachment(token, filename, path, mime, fitted)


def load_marker(expert_home: Path, token: str, name: str) -> Attachment | None:
    if "/" in name or "\\" in name or name in {".", ".."}:
        return None
    folder = (expert_home / "code-attachments").resolve()
    path = (folder / f"{token}-{name}").resolve()
    if path.parent != folder or not path.is_file():
        return None
    try:
        if path.stat().st_size > MAX_SOURCE_BYTES:
            return None
        data, mime = fit_image(path.read_bytes())
    except (OSError, ValueError):
        return None
    return Attachment(token, name, path, mime, data)


def resolve_image(raw: str, project: Path) -> Path | None:
    """Return an existing image file for *raw*, or ``None``."""
    text = raw.strip().strip("'\"")
    if text.startswith("file:"):
        parsed = urlparse(text)
        text = unquote(parsed.path)
    path = Path(text).expanduser()
    if not path.is_absolute():
        path = project / path
    try:
        path = path.resolve()
    except (OSError, ValueError, RuntimeError):
        return None
    if path.suffix.lower() not in _SUFFIXES or not path.is_file():
        return None
    return path


def image_paths(text: str, project: Path) -> list[str]:
    """Image paths mentioned in *text*, in the order they appear."""
    found: list[str] = []
    seen: set[str] = set()

    def add(raw: str) -> None:
        path = resolve_image(raw, project)
        if path is None:
            return
        key = str(path)
        if key not in seen:
            seen.add(key)
            found.append(raw)

    for match in _PATH.finditer(text):
        add(match.group("quoted") or match.group("bare") or match.group(0))
    for line in text.splitlines():
        whole = _LINE_PATH.fullmatch(line)
        if whole and not whole.group("path").startswith(("/", "~", "file:")):
            add(whole.group("path"))
    return found


def draft_paths(text: str, *, project: Path, expert_home: Path) -> tuple[str, str | None]:
    """Copy image paths in *text* into the expert directory and leave a marker."""
    problem: str | None = None
    kept = len(MARKER.findall(text))
    for raw in sorted(image_paths(text, project), key=len, reverse=True):
        path = resolve_image(raw, project)
        if path is None:
            continue
        if kept >= MAX_IMAGES:
            problem = "image_limit"
            text = text.replace(raw, "")
            continue
        try:
            if path.stat().st_size > MAX_SOURCE_BYTES:
                raise ValueError("image is too large")
            item = store_image(expert_home, path.read_bytes(), path.name)
        except (OSError, ValueError):
            problem = problem or "image_unreadable"
            text = text.replace(raw, "")
            continue
        for quoted in (f'"{raw}"', f"'{raw}'"):
            if quoted in text:
                raw = quoted
                break
        text = text.replace(raw, item.marker)
        kept += 1
    return text, problem


def take_images(
    text: str, *, project: Path, expert_home: Path, limit: int = MAX_IMAGES
) -> tuple[str, list[Attachment], str | None]:
    """Collect stored images named in *text*, and copy any path still left.

    Returns the text with those references removed, the images, and a problem
    key when an image was skipped (``image_limit``, ``image_unreadable`` or
    ``image_missing``).
    """
    text, problem = draft_paths(text, project=project, expert_home=expert_home)
    images: list[Attachment] = []

    def drop_marker(match: re.Match[str]) -> str:
        nonlocal problem
        item = load_marker(expert_home, match.group(1), match.group(2))
        if item is None:
            problem = problem or "image_missing"
            return ""
        if len(images) >= limit:
            problem = "image_limit"
            return ""
        if all(existing.token != item.token for existing in images):
            images.append(item)
        return ""

    cleaned = MARKER.sub(drop_marker, text)
    cleaned = "\n".join(line.rstrip() for line in cleaned.splitlines()).strip()
    return cleaned, images, problem


def model_content(text: str, images: list[Attachment]) -> str | list[dict[str, Any]]:
    """User content for the model: plain text, or text plus image blocks."""
    if not images:
        return text
    lines = [text] if text else []
    lines.extend(f"Image: {item.path}" for item in images)
    blocks: list[dict[str, Any]] = [{"type": "text", "text": "\n".join(lines)}]
    for item in images:
        encoded = base64.b64encode(item.data).decode("ascii")
        blocks.append(
            {"type": "image_url", "image_url": {"url": f"data:{item.mime};base64,{encoded}"}}
        )
    return blocks


def detect_protocol() -> str | None:
    """Kitty or iTerm2 inline images, or None when the terminal cannot draw them."""
    if os.environ.get("TMUX") or os.environ.get("TERM", "").lower().startswith(("tmux", "screen")):
        return None
    program = os.environ.get("TERM_PROGRAM", "").lower()
    term = os.environ.get("TERM", "").lower()
    if program in {"rex", "kitty", "ghostty", "wezterm", "herdr", "warpterminal"}:
        return "kitty"
    if os.environ.get("KITTY_WINDOW_ID") or os.environ.get("WEZTERM_PANE"):
        return "kitty"
    if os.environ.get("GHOSTTY_RESOURCES_DIR") or "ghostty" in term:
        return "kitty"
    if program == "iterm.app" or os.environ.get("ITERM_SESSION_ID"):
        return "iterm2"
    return None


def enable_graphics() -> str | None:
    """Turn on inline images for this process. Call once, before the screen starts."""
    global _PROTOCOL
    _PROTOCOL = detect_protocol()
    return _PROTOCOL


def graphics_protocol() -> str | None:
    return _PROTOCOL


def remember_cell_size(size: tuple[int, int]) -> None:
    global _CELL
    width, height = size
    if width > 0 and height > 0:
        _CELL = (width, height)


def cell_size() -> tuple[int, int]:
    return _CELL


def ask_cell_size(timeout: float = 0.2) -> tuple[int, int]:
    """Ask the terminal for one cell's pixel size. Falls back to 9×18."""
    if sys.platform == "win32" or not sys.stdin.isatty() or not sys.stdout.isatty():
        return _CELL
    import termios
    import tty

    fd = sys.stdin.fileno()
    saved = termios.tcgetattr(fd)
    reply = b""
    try:
        tty.setcbreak(fd)
        sys.stdout.write("\x1b[16t")
        sys.stdout.flush()
        deadline = time.monotonic() + timeout
        while b"t" not in reply:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([fd], [], [], left)[0]:
                break
            reply += os.read(fd, 64)
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, saved)
    match = re.search(rb"\[6;(\d+);(\d+)t", reply)
    if match is None:
        return _CELL
    return int(match.group(2)), int(match.group(1))


def next_image_id() -> int:
    global _NEXT_IMAGE_ID
    image_id = _NEXT_IMAGE_ID
    _NEXT_IMAGE_ID += 1
    return image_id


def png_bytes(data: bytes) -> bytes:
    """PNG bytes. Kitty graphics accepts PNG only."""
    from PIL import Image

    with Image.open(BytesIO(data)) as opened:
        if (opened.format or "").upper() == "PNG":
            return data
        buf = BytesIO()
        opened.save(buf, format="PNG")
        return buf.getvalue()


def image_size(data: bytes) -> tuple[int, int]:
    from PIL import Image

    with Image.open(BytesIO(data)) as opened:
        return opened.size


def image_cells(data: bytes, *, max_cols: int = _MAX_COLS) -> tuple[int, int]:
    """Columns and rows that keep the image's aspect ratio in terminal cells."""
    from PIL import Image

    with Image.open(BytesIO(data)) as opened:
        width, height = opened.size
    cell_w, cell_h = _CELL
    cols = max(1, min(max_cols, _MAX_COLS))
    rows = max(1, round((height / max(width, 1)) * cols * cell_w / cell_h))
    if rows > _MAX_ROWS:
        rows = _MAX_ROWS
        cols = max(1, min(cols, round((width / max(height, 1)) * rows * cell_h / cell_w)))
    return cols, rows


def kitty_transmit(image_id: int, data: bytes) -> str:
    """Upload a PNG without displaying it."""
    payload = base64.b64encode(data).decode("ascii")
    return _kitty_chunks(f"a=t,f=100,i={image_id},q=2", payload)


def kitty_place(
    image_id: int,
    *,
    columns: int,
    rows: int,
    source: tuple[int, int, int, int] | None = None,
    placement: int = 1,
) -> str:
    """Display an uploaded image at the cursor. ``source`` is ``x, y, w, h`` pixels.

    The same image and placement id replace the previous placement, so a moved
    or resized preview does not leave the old picture on screen.
    """
    params = [f"a=p,i={image_id},p={placement},c={columns},r={rows},C=1,q=2"]
    if source is not None:
        x, y, width, height = source
        params.append(f"x={x},y={y},w={width},h={height}")
    return f"\x1b_G{','.join(params)}\x1b\\"


def kitty_delete(image_id: int) -> str:
    return f"\x1b_Ga=d,d=I,i={image_id},q=2\x1b\\"


def kitty_unplace(image_id: int) -> str:
    """Remove this image's placements and keep the uploaded pixels."""
    return f"\x1b_Ga=d,d=i,i={image_id},q=2\x1b\\"


def iterm_image(data: bytes, *, columns: int, rows: int) -> str:
    payload = base64.b64encode(data).decode("ascii")
    return (
        f"\x1b]1337;File=inline=1;width={columns};height={rows};preserveAspectRatio=1:{payload}\x07"
    )


def _kitty_chunks(controls: str, payload: str) -> str:
    if len(payload) <= _KITTY_CHUNK:
        return f"\x1b_G{controls};{payload}\x1b\\"
    chunks: list[str] = []
    offset = 0
    first = True
    while offset < len(payload):
        piece = payload[offset : offset + _KITTY_CHUNK]
        last = offset + _KITTY_CHUNK >= len(payload)
        if first:
            chunks.append(f"\x1b_G{controls},m=1;{piece}\x1b\\")
            first = False
        elif last:
            chunks.append(f"\x1b_Gm=0;{piece}\x1b\\")
        else:
            chunks.append(f"\x1b_Gm=1;{piece}\x1b\\")
        offset += _KITTY_CHUNK
    return "".join(chunks)


def preview(data: bytes, *, columns: int = 64, rows: int = 16) -> Text:
    """A colour preview. Each cell is two pixels, drawn with a half block."""
    from PIL import Image

    with Image.open(BytesIO(data)) as opened:
        image = opened.convert("RGB")
    image.thumbnail((max(columns, 1), max(rows, 1) * 2))
    width, height = image.size
    if height % 2:
        padded = Image.new("RGB", (width, height + 1), image.getpixel((0, height - 1)))
        padded.paste(image, (0, 0))
        image = padded
        height += 1
    out = Text()
    for y in range(0, height, 2):
        if y:
            out.append("\n")
        for x in range(width):
            top = _rgb(image.getpixel((x, y)))
            bottom = _rgb(image.getpixel((x, y + 1)))
            out.append("▀", style=f"#{_hex(top)} on #{_hex(bottom)}")
    return out


def _rgb(pixel: object) -> tuple[int, int, int]:
    if isinstance(pixel, tuple) and len(pixel) >= 3:
        return int(pixel[0]), int(pixel[1]), int(pixel[2])
    raise ValueError("expected an RGB pixel")


def _hex(pixel: tuple[int, int, int]) -> str:
    return f"{pixel[0]:02x}{pixel[1]:02x}{pixel[2]:02x}"


def readable_failure(content: str, target: str) -> str:
    """One line of a tool error, with a long path cut down to the file name."""
    text = " ".join(content.split())
    if target:
        name = Path(target.rstrip("/")).name or target
        text = text.replace(target, name)
    return text


def message_text(message: Any) -> str:
    """Visible text of a chat message, without image bytes."""
    text = getattr(message, "text", None)
    content = getattr(message, "content", "")
    if isinstance(text, str) and (text or not isinstance(content, list)):
        return text
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("type") == "text":
                parts.append(str(block.get("text") or ""))
        return "\n".join(part for part in parts if part)
    return ""


def image_bytes(message: Any) -> bytes | None:
    """Image bytes carried by a tool result or a user message."""
    blocks: list[Any] = []
    content = getattr(message, "content", None)
    if isinstance(content, list):
        blocks.extend(content)
    extra = getattr(message, "content_blocks", None)
    if isinstance(extra, list):
        blocks.extend(extra)
    for block in blocks:
        raw = _block_bytes(block)
        if raw:
            return raw
    return None


def human_images(message: Any) -> list[bytes]:
    content = getattr(message, "content", None)
    if not isinstance(content, list):
        return []
    found: list[bytes] = []
    for block in content:
        raw = _block_bytes(block)
        if raw:
            found.append(raw)
    return found


def _block_bytes(block: Any) -> bytes | None:
    if not isinstance(block, dict):
        return None
    if block.get("type") == "image" and isinstance(block.get("base64"), str):
        return _decode(block["base64"])
    if block.get("type") != "image_url":
        return None
    url = block.get("image_url")
    address = url.get("url") if isinstance(url, dict) else url
    if not isinstance(address, str) or not address.startswith("data:image"):
        return None
    _, _, payload = address.partition(",")
    return _decode(payload)


def _decode(payload: str) -> bytes | None:
    try:
        return base64.b64decode(payload, validate=False)
    except (ValueError, TypeError):
        return None


def read_clipboard_image() -> tuple[bytes, str] | None:
    """Image bytes and a file name from the OS clipboard, if there is one."""
    if sys.platform == "darwin":
        return _mac_clipboard()
    if sys.platform.startswith("linux"):
        return _linux_clipboard()
    return None


def _mac_clipboard() -> tuple[bytes, str] | None:
    path = _mac_clipboard_file()
    if path is not None:
        try:
            return path.read_bytes(), path.name
        except OSError:
            return None
    for kind, suffix in (("PNGf", ".png"), ("JPEG", ".jpg"), ("TIFF", ".png")):
        data = _mac_clipboard_bytes(kind)
        if data:
            if kind == "TIFF":
                converted = _png_bytes(data)
                if converted is None:
                    continue
                data = converted
            return data, f"clipboard{suffix}"
    return None


def _mac_clipboard_file() -> Path | None:
    script = "try\nPOSIX path of (the clipboard as «class furl»)\nend try"
    raw = _osascript(script)
    if not raw:
        return None
    path = Path(raw.strip())
    if path.suffix.lower() in _SUFFIXES and path.is_file():
        return path
    return None


def _mac_clipboard_bytes(kind: str) -> bytes | None:
    with tempfile.TemporaryDirectory(prefix="octop-clip-") as folder:
        target = Path(folder) / "clip"
        script = (
            "try\n"
            f"set payload to the clipboard as «class {kind}»\n"
            f'set dest to POSIX file "{target}"\n'
            "set handle to open for access dest with write permission\n"
            "set eof of handle to 0\n"
            "write payload to handle\n"
            "close access handle\n"
            'return "ok"\n'
            "on error\n"
            "try\n"
            f'close access (POSIX file "{target}")\n'
            "end try\n"
            'return ""\n'
            "end try\n"
        )
        if _osascript(script) != "ok" or not target.is_file():
            return None
        data = target.read_bytes()
    return data or None


def _png_bytes(data: bytes) -> bytes | None:
    try:
        from PIL import Image

        with Image.open(BytesIO(data)) as image:
            buf = BytesIO()
            image.convert("RGB").save(buf, format="PNG")
            return buf.getvalue()
    except (OSError, ValueError):
        return None


def _linux_clipboard() -> tuple[bytes, str] | None:
    commands = (
        ["wl-paste", "--no-newline", "--type", "image/png"],
        ["xclip", "-selection", "clipboard", "-t", "image/png", "-o"],
    )
    for command in commands:
        try:
            done = subprocess.run(command, capture_output=True, timeout=_CLIP_TIMEOUT, check=False)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if done.returncode == 0 and done.stdout:
            return done.stdout, "clipboard.png"
    return None


def _osascript(script: str) -> str:
    try:
        done = subprocess.run(
            ["osascript", "-"],
            input=script,
            capture_output=True,
            text=True,
            timeout=_CLIP_TIMEOUT,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    if done.returncode != 0:
        return ""
    return done.stdout.strip()
