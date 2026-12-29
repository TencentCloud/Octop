"""Image attachment edges: spaced paths, quotes, size, and marker names."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from octop.code.images import draft_paths, load_marker, safe_name, store_image


def _png() -> bytes:
    buf = BytesIO()
    Image.new("RGB", (4, 4), (20, 40, 80)).save(buf, format="PNG")
    return buf.getvalue()


def test_bare_absolute_image_path_may_contain_spaces(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    shot = tmp_path / "my shot.png"
    shot.write_bytes(_png())
    text, problem = draft_paths(f"{shot} look", project=project, expert_home=home)
    assert problem is None
    assert str(shot) not in text
    assert "look" in text
    assert "my_shot.png" in text or "shot.png" in text


def test_windows_drive_paths_are_extracted_with_the_drive(tmp_path: Path) -> None:
    from octop.code.images import image_paths

    for path in (r"D:\shots\my shot.png", "D:/shots/my shot.png"):
        with patch("octop.code.images.resolve_image", return_value=tmp_path / "shot.png"):
            assert image_paths(f"describe {path} please", tmp_path) == [path]
            assert image_paths(f'describe "{path}" please', tmp_path) == [path]


def test_quoted_image_path_does_not_leave_quotes(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    shot = tmp_path / "shot.png"
    shot.write_bytes(_png())
    text, problem = draft_paths(f'"{shot}"', project=project, expert_home=home)
    assert problem is None
    assert '"' not in text
    assert "'" not in text


def test_oversized_image_is_rejected_before_decode(tmp_path: Path) -> None:
    project = tmp_path / "proj"
    home = tmp_path / "expert"
    project.mkdir()
    home.mkdir()
    shot = tmp_path / "huge.png"
    shot.write_bytes(b"x" * (20 * 1024 * 1024 + 1))
    text, problem = draft_paths(str(shot), project=project, expert_home=home)
    assert problem == "image_unreadable"
    assert str(shot) not in text
    assert not (home / "code-attachments").exists() or not any(
        (home / "code-attachments").iterdir()
    )


def test_marker_name_cannot_escape_attachments(tmp_path: Path) -> None:
    home = tmp_path / "expert"
    nested = home / "code-attachments" / "abcd1234-x"
    nested.mkdir(parents=True)
    secret = home / "secret.png"
    secret.write_bytes(_png())
    escaped = load_marker(home, "abcd1234", "x/../../../secret.png")
    assert escaped is None


def test_safe_name_keeps_the_suffix() -> None:
    name = safe_name("a" * 77 + ".png")
    assert name.endswith(".png")
    assert len(name) <= 80


def test_stored_marker_still_loads(tmp_path: Path) -> None:
    home = tmp_path / "expert"
    home.mkdir()
    item = store_image(home, _png(), "shot.png")
    loaded = load_marker(home, item.token, item.name)
    assert loaded is not None
    assert loaded.data
