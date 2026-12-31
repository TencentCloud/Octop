"""Unit tests for supported knowledge-document parsers."""

from __future__ import annotations

import io
import re
import zipfile
from collections.abc import Callable
from pathlib import Path

import pytest

from octop.infra.knowledge import parse
from octop.infra.knowledge.parse import parse_document

_DOCX_NAMESPACES = (
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
    'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" '
    'xmlns:v="urn:schemas-microsoft-com:vml"'
)
_DOCX_MAIN_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_ALT_CHUNK_RELATIONSHIP = (
    '<Relationship Id="rId99" Target="../{name}" '
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk"/>'
)


def _docx_paragraph(text: str) -> str:
    return f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>"


def _docx_with_body(
    path: Path, body_xml: str, *, alt_chunk: tuple[str, str, bytes] | None = None
) -> Path:
    """Write a .docx whose ``w:body`` holds *body_xml* verbatim.

    *alt_chunk* is ``(part_name, content_type, blob)`` for a part related as ``rId99``,
    matching what converters emit for ``<w:altChunk r:id="rId99"/>``.
    """
    from docx import Document

    Document().save(path)
    document = f"<w:document {_DOCX_NAMESPACES}><w:body>{body_xml}</w:body></w:document>".encode()
    with zipfile.ZipFile(path) as source:
        entries = [(info.filename, source.read(info.filename)) for info in source.infolist()]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as target:
        for name, data in entries:
            if name == "word/document.xml":
                data = document
            elif alt_chunk is not None and name == "word/_rels/document.xml.rels":
                relationship = _ALT_CHUNK_RELATIONSHIP.format(name=alt_chunk[0])
                data = data.replace(
                    b"</Relationships>", relationship.encode() + b"</Relationships>"
                )
            elif alt_chunk is not None and name == "[Content_Types].xml":
                override = f'<Override PartName="/{alt_chunk[0]}" ContentType="{alt_chunk[1]}"/>'
                data = data.replace(b"</Types>", override.encode() + b"</Types>")
            target.writestr(name, data)
        if alt_chunk is not None:
            target.writestr(alt_chunk[0], alt_chunk[2])
    path.write_bytes(buffer.getvalue())
    return path


def test_parse_plain_text_and_markdown(tmp_path: Path) -> None:
    text = tmp_path / "notes.txt"
    markdown = tmp_path / "readme.md"
    text.write_text("plain notes", encoding="utf-8")
    markdown.write_text("# Heading\n\nbody", encoding="utf-8")

    assert parse_document(text) == "plain notes"
    assert parse_document(markdown) == "# Heading\n\nbody"


def test_parse_gbk_plain_text_without_mojibake(tmp_path: Path) -> None:
    path = tmp_path / "notes.txt"
    path.write_bytes("知识库编码检测".encode("gbk"))
    assert parse_document(path) == "知识库编码检测"


def test_parse_utf8_plain_text_still_preferred(tmp_path: Path) -> None:
    path = tmp_path / "notes.txt"
    path.write_text("café", encoding="utf-8")
    assert parse_document(path) == "café"


def test_parse_pdf_docx_and_pptx(tmp_path: Path) -> None:
    from docx import Document
    from pptx import Presentation
    from pypdf import PdfWriter

    pdf = tmp_path / "empty.pdf"
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    with pdf.open("wb") as output:
        writer.write(output)

    docx = tmp_path / "notes.docx"
    document = Document()
    document.add_paragraph("Word notes")
    document.save(docx)

    pptx = tmp_path / "slides.pptx"
    presentation = Presentation()
    presentation.slides.add_slide(presentation.slide_layouts[0]).shapes.title.text = "Slide title"
    presentation.save(pptx)

    assert parse_document(pdf) == ""
    assert parse_document(docx) == "Word notes"
    assert parse_document(pptx) == "Slide title"


def test_parse_pptx_includes_tables_nested_groups_and_notes(tmp_path: Path) -> None:
    from pptx import Presentation
    from pptx.util import Inches

    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    box = (Inches(1), Inches(1), Inches(3), Inches(1))
    table = slide.shapes.add_table(1, 2, *box).table
    table.cell(0, 0).text = "product"
    table.cell(0, 1).text = "Octop"
    group = slide.shapes.add_group_shape().shapes.add_group_shape()
    group.shapes.add_textbox(*box).text = "nested caption"
    slide.notes_slide.notes_text_frame.text = "speaker notes"
    path = tmp_path / "details.pptx"
    presentation.save(path)

    assert parse_document(path) == "product\tOctop\nnested caption\nspeaker notes"


@pytest.mark.parametrize("suffix", [".docx", ".pptx", ".xlsx", ".xlsm"])
def test_ooxml_rejects_total_uncompressed_size_before_parsing(
    tmp_path, monkeypatch, suffix
) -> None:
    monkeypatch.setattr(parse, "_MAX_OOXML_BYTES", 1024)
    path = tmp_path / f"large{suffix}"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("one.xml", b"x" * 600)
        archive.writestr("two.xml", b"y" * 600)
    assert path.stat().st_size < 1024
    with pytest.raises(ValueError, match="uncompressed size"):
        parse_document(path)


def test_parse_docx_reads_tables_content_controls_and_revisions(tmp_path: Path) -> None:
    body = (
        _docx_paragraph("发布说明")
        + "<w:p/>"
        + f"<w:tbl><w:tr><w:tc>{_docx_paragraph('第一章 总则')}</w:tc></w:tr></w:tbl>"
        + f"<w:sdt><w:sdtContent>{_docx_paragraph('第一条 为了规范')}</w:sdtContent></w:sdt>"
        + '<w:ins w:id="1" w:author="u" w:date="2026-08-27T00:00:00Z">'
        + f"{_docx_paragraph('第二条 本办法适用于')}</w:ins>"
    )
    path = _docx_with_body(tmp_path / "nested.docx", body)

    assert parse_document(path) == "发布说明\n\n第一章 总则\n第一条 为了规范\n第二条 本办法适用于"


def test_parse_docx_reads_text_box_once(tmp_path: Path) -> None:
    text_box = f"<w:txbxContent>{_docx_paragraph('文本框内容')}</w:txbxContent>"
    body = _docx_paragraph("正文段落") + (
        "<w:p><w:r><mc:AlternateContent>"
        f'<mc:Choice Requires="wps"><wps:txbx>{text_box}</wps:txbx></mc:Choice>'
        f"<mc:Fallback><v:textbox>{text_box}</v:textbox></mc:Fallback>"
        "</mc:AlternateContent></w:r></w:p>"
    )
    path = _docx_with_body(tmp_path / "textbox.docx", body)

    assert parse_document(path) == "正文段落\n\n文本框内容"


def test_parse_docx_expands_html_alt_chunk(tmp_path: Path) -> None:
    chunk = "<html><body><p>第一章 总则</p><p>第一条 为了规范</p></body></html>".encode()
    path = _docx_with_body(
        tmp_path / "html_chunk.docx",
        _docx_paragraph("发布说明") + '<w:altChunk r:id="rId99"/>',
        alt_chunk=("chunk.xhtml", "application/xhtml+xml", chunk),
    )

    assert parse_document(path) == "发布说明\n第一章 总则\n第一条 为了规范"


def test_parse_docx_expands_word_alt_chunk(tmp_path: Path) -> None:
    nested = _docx_with_body(tmp_path / "nested.docx", _docx_paragraph("嵌套正文"))
    path = _docx_with_body(
        tmp_path / "word_chunk.docx",
        _docx_paragraph("发布说明") + '<w:altChunk r:id="rId99"/>',
        alt_chunk=("chunk.docx", _DOCX_MAIN_TYPE, nested.read_bytes()),
    )

    assert parse_document(path) == "发布说明\n嵌套正文"


def test_docx_alt_chunks_share_the_outer_byte_budget(tmp_path, monkeypatch) -> None:
    nested = _docx_with_body(tmp_path / "nested.docx", _docx_paragraph("inner"))
    outer = _docx_with_body(
        tmp_path / "outer.docx",
        '<w:altChunk r:id="rId99"/>',
        alt_chunk=("chunk.docx", _DOCX_MAIN_TYPE, nested.read_bytes()),
    )
    with zipfile.ZipFile(outer) as archive:
        monkeypatch.setattr(parse, "_MAX_OOXML_BYTES", sum(i.file_size for i in archive.infolist()))
    with pytest.raises(ValueError, match="uncompressed size"):
        parse_document(outer)


def test_docx_alt_chunk_depth_is_bounded(tmp_path: Path) -> None:
    path = _docx_with_body(tmp_path / "leaf.docx", _docx_paragraph("inner"))
    for level in range(5):
        path = _docx_with_body(
            tmp_path / f"level{level}.docx",
            '<w:altChunk r:id="rId99"/>',
            alt_chunk=("chunk.docx", _DOCX_MAIN_TYPE, path.read_bytes()),
        )
        if level == 3:
            assert parse_document(path) == "inner"
    with pytest.raises(ValueError, match="altChunk.*depth"):
        parse_document(path)


@pytest.mark.parametrize(("suffix", "delimiter"), [(".csv", ","), (".tsv", "\t")])
def test_parse_delimited_preserves_quoted_line_breaks(tmp_path, suffix, delimiter) -> None:
    path = tmp_path / f"notes{suffix}"
    path.write_bytes(f'1{delimiter}"line one\r\nline two"{delimiter}end\r\n'.encode())
    assert parse_document(path) == "# notes\n1\tline one line two\tend"


def test_parse_csv_xlsx_and_xls(tmp_path: Path) -> None:
    import xlwt
    from openpyxl import Workbook

    csv_path = tmp_path / "sales.csv"
    csv_path.write_text("item,qty\napple,2\n", encoding="utf-8")

    tsv_path = tmp_path / "sales.tsv"
    tsv_path.write_text("item\tqty\napple\t2\n", encoding="utf-8")

    xlsx = tmp_path / "sales.xlsx"
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.title = "Q1"
    sheet.append(["item", "qty"])
    sheet.append(["apple", 2])
    extra = workbook.create_sheet("Q2")
    extra.append(["item", "qty"])
    extra.append(["pear", 3])
    workbook.save(xlsx)

    xlsm = tmp_path / "sales.xlsm"
    workbook.save(xlsm)

    xls = tmp_path / "sales.xls"
    book = xlwt.Workbook()
    q1 = book.add_sheet("Q1")
    q1.write(0, 0, "item")
    q1.write(0, 1, "qty")
    q1.write(1, 0, "apple")
    q1.write(1, 1, 2)
    book.save(str(xls))

    expected_xlsx = "# Q1\nitem\tqty\napple\t2\n\n# Q2\nitem\tqty\npear\t3"
    assert parse_document(csv_path) == "# sales\nitem\tqty\napple\t2"
    assert parse_document(tsv_path) == "# sales\nitem\tqty\napple\t2"
    assert parse_document(xlsx) == expected_xlsx
    assert parse_document(xlsm) == expected_xlsx
    assert parse_document(xls) == "# Q1\nitem\tqty\napple\t2"


def _rewrite_xlsx_member(path: Path, member: str, rewrite: Callable[[bytes], bytes]) -> None:
    with zipfile.ZipFile(path) as source:
        items = [(info, source.read(info)) for info in source.infolist()]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as target:
        for info, data in items:
            target.writestr(info, rewrite(data) if info.filename == member else data)


def test_parse_xlsx_does_not_pad_sparse_rows_to_declared_width(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from openpyxl import Workbook

    from octop.infra.knowledge import parse

    xlsx = tmp_path / "sparse.xlsx"
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet["A1"] = "first"
    sheet["C4"] = "last"
    workbook.save(xlsx)
    _rewrite_xlsx_member(
        xlsx,
        "xl/worksheets/sheet1.xml",
        lambda data: data.replace(b"A1:C4", b"A1:XFD1048576"),
    )

    # Count cells reaching the formatter instead of asserting a wall-clock limit.
    widths: list[int] = []
    trim = parse._trim_row

    def record_width(cells: list[str]) -> list[str]:
        widths.append(len(cells))
        return trim(cells)

    monkeypatch.setattr(parse, "_trim_row", record_width)
    assert parse_document(xlsx) == "# Sheet\nfirst\n\t\tlast"
    assert max(widths) == 3


def test_parse_xlsx_preserves_last_column_and_underreported_cells(tmp_path: Path) -> None:
    from openpyxl import Workbook

    xlsx = tmp_path / "columns.xlsx"
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet["XFD1"] = "edge"
    workbook.create_sheet("Empty")
    extra = workbook.create_sheet("Extra")
    extra["A1"] = "first"
    extra["C2"] = "last"
    workbook.save(xlsx)
    _rewrite_xlsx_member(
        xlsx,
        "xl/worksheets/sheet3.xml",
        lambda data: data.replace(b"A1:C2", b"A1:A1"),
    )

    assert parse_document(xlsx) == "# Sheet\n" + "\t" * 16383 + "edge\n\n# Extra\nfirst\n\t\tlast"


def _single_cell_xlsx(path: Path) -> None:
    from openpyxl import Workbook

    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.title = "Q1"
    sheet.append([12.25])
    workbook.save(path)


def test_parse_xlsx_ignores_invalid_created_property(tmp_path: Path) -> None:
    xlsx = tmp_path / "ledger.xlsx"
    _single_cell_xlsx(xlsx)
    _rewrite_xlsx_member(
        xlsx,
        "docProps/core.xml",
        lambda data: re.sub(rb"(<dcterms:created[^>]*>)[^<]*", rb"\1ASUS", data),
    )
    with zipfile.ZipFile(xlsx) as archive:
        assert b">ASUS</dcterms:created>" in archive.read("docProps/core.xml")
    original = xlsx.read_bytes()

    assert parse_document(xlsx) == "# Q1\n12.25"
    assert xlsx.read_bytes() == original


@pytest.mark.parametrize(
    "rewrite",
    [
        lambda data: data[: len(data) // 2],
        lambda data: data.replace(b"<v>12.25</v>", b"<v>not-a-number</v>"),
    ],
    ids=["truncated-sheet-xml", "invalid-cell-value"],
)
def test_parse_xlsx_still_rejects_invalid_sheet(
    tmp_path: Path, rewrite: Callable[[bytes], bytes]
) -> None:
    xlsx = tmp_path / "broken.xlsx"
    _single_cell_xlsx(xlsx)
    _rewrite_xlsx_member(xlsx, "xl/worksheets/sheet1.xml", rewrite)

    with pytest.raises((SyntaxError, ValueError)):
        parse_document(xlsx)


def test_parse_html_json_and_plain_variants(tmp_path: Path) -> None:
    html = tmp_path / "page.html"
    html.write_text(
        "<html><head><style>p{color:red}</style></head>"
        "<body><h1>Title</h1><p>Hello <b>world</b></p>"
        "<script>alert(1)</script></body></html>",
        encoding="utf-8",
    )
    markdown = tmp_path / "notes.markdown"
    markdown.write_text("# Heading\n\nbody", encoding="utf-8")
    rst = tmp_path / "notes.rst"
    rst.write_text("Heading\n=======\n\nbody", encoding="utf-8")
    yaml_path = tmp_path / "config.yaml"
    yaml_path.write_text("name: octop\n", encoding="utf-8")
    json_path = tmp_path / "data.json"
    json_path.write_text('{"name":"octop","ok":true}', encoding="utf-8")
    jsonl = tmp_path / "rows.jsonl"
    jsonl.write_text('{"a":1}\n{"b":2}\n', encoding="utf-8")

    assert parse_document(html) == "Title\nHello world"
    assert parse_document(markdown) == "# Heading\n\nbody"
    assert parse_document(rst) == "Heading\n=======\n\nbody"
    assert parse_document(yaml_path) == "name: octop\n"
    assert parse_document(json_path) == '{\n  "name": "octop",\n  "ok": true\n}'
    assert parse_document(jsonl) == '{"a":1}\n{"b":2}\n'


def test_parse_rejects_unsupported_extension(tmp_path: Path) -> None:
    path = tmp_path / "unsupported.zip"
    path.write_bytes(b"not a document")

    with pytest.raises(ValueError, match="unsupported"):
        parse_document(path)


def test_parse_wps_routes_to_anydoc(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    path = tmp_path / "note.wps"
    path.write_bytes(b"not-a-real-ole-document")
    monkeypatch.setattr(
        "octop.infra.utils.anydoc_convert.extract_markdown_file",
        lambda _path: "# Title\n\nbody from anydoc",
    )
    assert parse_document(path) == "# Title\n\nbody from anydoc"


def test_parse_wps_raises_when_anydoc_returns_empty(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "empty.wps"
    path.write_bytes(b"not-a-real-ole-document")
    monkeypatch.setattr(
        "octop.infra.utils.anydoc_convert.extract_markdown_file",
        lambda _path: "   ",
    )
    with pytest.raises(ValueError, match="failed to extract"):
        parse_document(path)


def test_parse_pdf_auto_per_page_falls_back_on_garbled_and_blank_pages(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from types import SimpleNamespace

    pdf = tmp_path / "mixed.pdf"
    pdf.write_bytes(b"%PDF-1.4")
    pages = [
        SimpleNamespace(extract_text=lambda: "Chapter 1: Normal readable text."),
        SimpleNamespace(extract_text=lambda: "/G21/G22/G23/G24/G25"),
        SimpleNamespace(extract_text=lambda: ""),
    ]
    monkeypatch.setattr("pypdf.PdfReader", lambda _p: SimpleNamespace(pages=pages))

    ocr_pages_called: list[list[int]] = []

    class _PerPageOcr:
        def __call__(self, _path: Path) -> str:
            return "full-doc-ocr"

        def extract_pages(self, _path: Path, page_indices: list[int]) -> dict[int, str]:
            ocr_pages_called.append(list(page_indices))
            return {1: "Recovered glyph page", 2: "Scanned page 3"}

    result = parse_document(pdf, ocr=_PerPageOcr(), pdf_parse_mode="auto_per_page")
    assert ocr_pages_called == [[1, 2]]
    assert result == "Chapter 1: Normal readable text.\nRecovered glyph page\nScanned page 3"

    # text_only never invokes OCR
    ocr_pages_called.clear()
    text_only = parse_document(pdf, ocr=_PerPageOcr(), pdf_parse_mode="text_only")
    assert ocr_pages_called == []
    assert "/G21/G22" in text_only

    # force_ocr invokes full-doc OCR directly
    assert parse_document(pdf, ocr=_PerPageOcr(), pdf_parse_mode="force_ocr") == "full-doc-ocr"

    # force_ocr without OCR enabled fails explicitly
    with pytest.raises(RuntimeError, match="OCR is not enabled"):
        parse_document(pdf, ocr=None, pdf_parse_mode="force_ocr")


def test_parse_pdf_all_garbled_triggers_plain_ocr_and_drops_garbage_without_ocr(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from types import SimpleNamespace

    pdf = tmp_path / "garbled.pdf"
    pdf.write_bytes(b"%PDF-1.4")
    pages = [
        SimpleNamespace(extract_text=lambda: "/G21/G22/G23/G24"),
        SimpleNamespace(extract_text=lambda: "(cid:12)(cid:13)(cid:14)(cid:15)"),
    ]
    monkeypatch.setattr("pypdf.PdfReader", lambda _p: SimpleNamespace(pages=pages))

    # Without OCR, garbled glyph layers are dropped instead of indexed as garbage.
    assert parse_document(pdf, ocr=None, pdf_parse_mode="auto_per_page") == ""

    # With a plain callable OCR stub, OCR is invoked instead of skipped.
    calls: list[Path] = []
    text = parse_document(
        pdf,
        ocr=lambda p: calls.append(p) or "Recovered OCR text",
        pdf_parse_mode="auto_per_page",
    )
    assert calls == [pdf]
    assert text == "Recovered OCR text"


def test_parse_pdf_does_not_misclassify_prose_mentioning_cid(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    from types import SimpleNamespace

    pdf = tmp_path / "article.pdf"
    pdf.write_bytes(b"%PDF-1.4")
    prose = (
        "This troubleshooting guide explains why some broken PDF fonts emit (cid:12) "
        "tokens when ToUnicode tables are missing from the document."
    )
    monkeypatch.setattr(
        "pypdf.PdfReader",
        lambda _p: SimpleNamespace(pages=[SimpleNamespace(extract_text=lambda: prose)]),
    )
    called = False

    def _fail_ocr(_p: Path) -> str:
        nonlocal called
        called = True
        return "should not run"

    assert parse_document(pdf, ocr=_fail_ocr, pdf_parse_mode="auto_per_page") == prose
    assert not called
