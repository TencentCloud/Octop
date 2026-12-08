from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from unittest.mock import AsyncMock, Mock

from octop.infra.office_preview import convert
from octop.infra.office_preview.limits import MAX_OUTPUT_BYTES
from octop.infra.office_preview.runtime import RuntimeProbe


async def test_output_read_is_capped_and_runs_outside_event_loop(
    monkeypatch, tmp_path: Path
) -> None:  # type: ignore[no-untyped-def]
    output = tmp_path / "output.pdf"
    output.write_bytes(b"%PDF-test")
    main_thread = threading.get_ident()

    def read(path: Path, max_bytes: int) -> bytes:
        assert threading.get_ident() != main_thread
        assert path == output
        assert max_bytes == MAX_OUTPUT_BYTES
        return b"%PDF-test"

    monkeypatch.setattr("octop.infra.office_preview.read.read_path_capped", read)
    proc = Mock(returncode=0, communicate=AsyncMock(return_value=(b'{"ok":true}', b"")))
    spawn = AsyncMock(return_value=proc)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    result = await convert.convert_with_helper(
        tmp_path / "input.docx", output, probe=RuntimeProbe(True, "node", "22.19.0", tmp_path, "ok")
    )
    assert result.pdf == b"%PDF-test"
