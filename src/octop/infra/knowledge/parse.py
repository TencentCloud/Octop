"""Text extraction for the document types accepted by knowledge bases."""

from __future__ import annotations

import csv
import io
import json
import logging
import re
from collections.abc import Iterable
from html.parser import HTMLParser
from pathlib import Path
from typing import TYPE_CHECKING, Any
from zipfile import ZipFile

from octop.infra.knowledge.ocr import OCR_IMAGE_SUFFIXES

if TYPE_CHECKING:
    from octop.infra.knowledge.ocr import OcrExtractor

logger = logging.getLogger(__name__)

_PLAIN_TEXT_SUFFIXES = {
    ".md",
    ".markdown",
    ".txt",
    ".rst",
    ".yaml",
    ".yml",
    ".jsonl",
}
_DOCX_FALLBACK_TAG = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
_DOCX_HTML_TYPES = {"application/xhtml+xml", "text/html"}
_DOCX_MAIN_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
_MAX_OOXML_BYTES = 150 * 1024 * 1024
_MAX_ALT_CHUNK_DEPTH = 4
_PDF_GLYPH_GARBAGE_RE = re.compile(r"(?:/G[0-9A-Fa-f]{2,}){2,}|\(cid:\d+\)")
_PDF_GARBLED_CHAR_RE = re.compile(r"[\ufffd\ue000-\uf8ff]")


def _is_garbled_pdf_page(text: str) -> bool:
    """Return ``True`` when extracted PDF text is mostly glyph-encoding garbage."""
    compact = "".join(text.split())
    if not compact:
        return False
    glyph_chars = sum(len(match.group(0)) for match in _PDF_GLYPH_GARBAGE_RE.finditer(compact))
    if glyph_chars > 0 and glyph_chars / len(compact) >= 0.3:
        return True
    pua_chars = len(_PDF_GARBLED_CHAR_RE.findall(compact))
    return pua_chars > 0 and pua_chars / len(compact) >= 0.4


def _parse_pdf(
    path: Path,
    *,
    ocr: OcrExtractor | None = None,
    pdf_parse_mode: str = "auto_per_page",
) -> str:
    if pdf_parse_mode not in {"auto_per_page", "text_only", "force_ocr"}:
        raise ValueError(f"unsupported pdf_parse_mode: {pdf_parse_mode}")
    if pdf_parse_mode == "force_ocr":
        if ocr is None:
            raise RuntimeError("knowledge OCR is not enabled")
        return ocr(path)

    from pypdf import PdfReader

    page_texts = [page.extract_text() or "" for page in PdfReader(path).pages]
    if pdf_parse_mode == "text_only":
        return "\n".join(page_texts)

    # auto_per_page: evaluate usability per page so scanned or garbled pages
    # fall back to OCR without skipping the rest of the document.
    clean_pages: dict[int, str] = {}
    ocr_needed: list[int] = []
    for index, raw in enumerate(page_texts):
        if not raw.strip() or _is_garbled_pdf_page(raw):
            ocr_needed.append(index)
        else:
            clean_pages[index] = raw

    if not ocr_needed:
        return "\n".join(page_texts)

    if ocr is None:
        return "\n".join(clean_pages[i] for i in range(len(page_texts)) if i in clean_pages)

    if not clean_pages:
        return ocr(path)

    per_page = getattr(ocr, "extract_pages", None)
    if callable(per_page):
        ocr_pages: dict[int, str] = per_page(path, ocr_needed)
        merged: list[str] = []
        for index in range(len(page_texts)):
            if index in clean_pages:
                merged.append(clean_pages[index])
            elif ocr_pages.get(index, "").strip():
                merged.append(ocr_pages[index])
        return "\n".join(merged)

    # Legacy plain-callable OCR stub without per-page support: OCR the whole PDF.
    fallback = ocr(path)
    if fallback.strip():
        return fallback
    return "\n".join(clean_pages[i] for i in range(len(page_texts)) if i in clean_pages)


def parse_document(
    path: Path,
    *,
    ocr: OcrExtractor | None = None,
    pdf_parse_mode: str = "auto_per_page",
) -> str:
    """Extract searchable text from a supported local document."""
    suffix = path.suffix.lower()
    if suffix in OCR_IMAGE_SUFFIXES:
        if ocr is None:
            raise RuntimeError("knowledge OCR is not enabled")
        return ocr(path)
    if suffix in _PLAIN_TEXT_SUFFIXES:
        return _read_text(path)
    if suffix == ".json":
        return _parse_json(path)
    if suffix in {".html", ".htm"}:
        return _parse_html(path)
    if suffix == ".csv":
        return _parse_delimited(path, delimiter=",")
    if suffix == ".tsv":
        return _parse_delimited(path, delimiter="\t")
    if suffix == ".pdf":
        return _parse_pdf(path, ocr=ocr, pdf_parse_mode=pdf_parse_mode)
    if suffix in {".docx", ".pptx", ".xlsx", ".xlsm"}:
        budget = _OoxmlBudget()
        budget.check(path)
        if suffix == ".docx":
            return _parse_docx(path, budget)
        if suffix == ".pptx":
            return _parse_pptx(path)
        return _parse_xlsx(path)
    if suffix in {".wps", ".doc"}:
        from octop.infra.utils.anydoc_convert import extract_markdown_file

        text = extract_markdown_file(path)
        if not text.strip():
            raise ValueError(f"failed to extract text from {suffix} document")
        return text
    if suffix == ".xls":
        return _parse_xls(path)
    raise ValueError(f"unsupported knowledge document extension: {suffix or '(none)'}")


_TEXT_ENCODINGS = ("utf-8-sig", "gb18030")


def _read_text(path: Path) -> str:
    """Decode a knowledge text file, preferring UTF-8 then GB18030 (GBK).

    ``errors='replace'`` on UTF-8 used to swallow GBK Windows documents as
    mojibake, so retrieval never saw the original Chinese text.
    """
    data = path.read_bytes()
    for encoding in _TEXT_ENCODINGS:
        try:
            text = data.decode(encoding)
        except UnicodeDecodeError:
            continue
        else:
            return text.replace("\r\n", "\n").replace("\r", "\n")
    return data.decode("utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n")


def _parse_json(path: Path) -> str:
    raw = _read_text(path)
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return raw
    return json.dumps(parsed, ensure_ascii=False, indent=2)


class _OoxmlBudget:
    """Check uncompressed ZIP sizes before opening each package, including embedded Word files."""

    def __init__(self) -> None:
        self.remaining = _MAX_OOXML_BYTES

    def check(self, source: Path | io.BytesIO) -> None:
        with ZipFile(source) as archive:
            self.remaining -= sum(entry.file_size for entry in archive.infolist())
        if self.remaining < 0:
            raise ValueError("OOXML uncompressed size exceeds the document limit")


def _parse_pptx(path: Path) -> str:
    from pptx import Presentation
    from pptx.shapes.group import GroupShape

    def shape_texts(shapes: Iterable[Any]) -> Iterable[str]:
        for shape in shapes:
            if isinstance(shape, GroupShape):
                yield from shape_texts(shape.shapes)
            elif shape.has_table:
                for row in shape.table.rows:
                    if line := "\t".join(cell.text for cell in row.cells).strip():
                        yield line
            elif text := getattr(shape, "text", ""):
                yield text

    lines: list[str] = []
    for slide in Presentation(str(path)).slides:
        lines.extend(shape_texts(slide.shapes))
        if slide.has_notes_slide:
            notes = slide.notes_slide.notes_text_frame
            if notes is not None and notes.text:
                lines.append(notes.text)
    return "\n".join(lines)


def _parse_docx(path: Path, budget: _OoxmlBudget) -> str:
    from docx import Document

    document = Document(str(path))
    return _docx_body_text(document.element.body, document.part, budget, depth=0)


def _docx_body_text(body: Any, part: Any, budget: _OoxmlBudget, depth: int) -> str:
    """Collect every ``w:p`` and ``w:altChunk`` in a body, in document order.

    ``Document.paragraphs`` only lists ``w:p`` children of ``w:body``, so text inside
    tables, content controls (``w:sdt``), revision wrappers (``w:ins``), and text boxes
    is silently dropped. ``mc:Fallback`` duplicates its ``mc:Choice`` sibling, so its
    paragraphs are skipped.
    """
    from docx.oxml.ns import qn

    alt_chunk_tag = qn("w:altChunk")
    lines: list[str] = []
    for element in body.iter(qn("w:p"), alt_chunk_tag):
        if next(element.iterancestors(_DOCX_FALLBACK_TAG), None) is not None:
            continue
        if element.tag == alt_chunk_tag:
            lines.append(_docx_alt_chunk_text(element, part, budget, depth))
        else:
            lines.append(element.text)
    return "\n".join(lines)


def _docx_alt_chunk_text(element: Any, part: Any, budget: _OoxmlBudget, depth: int) -> str:
    """Expand a ``w:altChunk`` reference the way Word does when opening the file.

    Converters keep the bulk of the text in an embedded HTML or Word part and leave
    only a stub in ``document.xml``; unexpanded, that body is lost.
    """
    from docx.oxml.ns import qn

    chunk = part.related_parts.get(element.get(qn("r:id")) or "")
    if chunk is None:
        return ""
    content_type = str(chunk.content_type)
    blob: bytes = chunk.blob
    if content_type in _DOCX_HTML_TYPES:
        return _html_text(blob.decode("utf-8-sig", errors="replace"))
    if content_type == "text/plain":
        return blob.decode("utf-8-sig", errors="replace")
    if content_type == _DOCX_MAIN_TYPE:
        from docx import Document

        if depth >= _MAX_ALT_CHUNK_DEPTH:
            raise ValueError("DOCX altChunk nesting exceeds the depth limit")
        source = io.BytesIO(blob)
        budget.check(source)
        nested = Document(source)
        return _docx_body_text(nested.element.body, nested.part, budget, depth + 1)
    return ""


def _parse_html(path: Path) -> str:
    return _html_text(_read_text(path))


def _html_text(raw: str) -> str:
    parser = _HTMLTextParser()
    parser.feed(raw)
    parser.close()
    lines = [" ".join(line.split()) for line in parser.text().splitlines()]
    return "\n".join(line for line in lines if line)


class _HTMLTextParser(HTMLParser):
    _SKIP = frozenset({"script", "style", "noscript", "template"})
    _BLOCK = frozenset(
        {
            "p",
            "div",
            "br",
            "li",
            "tr",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "article",
            "section",
            "header",
            "footer",
            "blockquote",
            "pre",
            "table",
            "ul",
            "ol",
        }
    )

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, _attrs: list[tuple[str, str | None]]) -> None:
        if tag in self._SKIP:
            self._skip += 1
            return
        if not self._skip and tag in self._BLOCK:
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self._SKIP:
            if self._skip:
                self._skip -= 1
            return
        if not self._skip and tag in self._BLOCK:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self._skip and data:
            self._parts.append(data)

    def text(self) -> str:
        return "".join(self._parts)


def _stringify_cell(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).replace("\t", " ").replace("\n", " ").strip()


def _trim_row(cells: list[str]) -> list[str]:
    while cells and cells[-1] == "":
        cells.pop()
    return cells


def _sheet_text(title: str, rows: Iterable[Iterable[object]]) -> str:
    lines = [f"# {title}"]
    has_cells = False
    for raw in rows:
        cells = _trim_row([_stringify_cell(cell) for cell in raw])
        if not cells:
            continue
        has_cells = True
        lines.append("\t".join(cells))
    if not has_cells:
        return ""
    return "\n".join(lines)


def _parse_delimited(path: Path, *, delimiter: str) -> str:
    reader = csv.reader(io.StringIO(_read_text(path), newline=""), delimiter=delimiter)
    return _sheet_text(path.stem, reader)


def _parse_xlsx(path: Path) -> str:
    from openpyxl.reader.excel import ExcelReader

    class _Reader(ExcelReader):  # type: ignore[misc]
        # Some exporters write non-ISO dates into docProps/core.xml; openpyxl then
        # rejects the whole workbook although the metadata is irrelevant here.
        def read_properties(self) -> None:
            try:
                super().read_properties()
            except (ValueError, TypeError) as exc:
                logger.warning("ignoring invalid xlsx document properties in %s: %s", path, exc)

    reader = _Reader(path, read_only=True, data_only=True)
    reader.read()
    workbook = reader.wb
    try:
        parts: list[str] = []
        for sheet in workbook.worksheets:
            # Infer each row's width from stored cells. A formatted cell in XFD
            # would otherwise pad every missing row to 16,384 columns.
            sheet.reset_dimensions()
            text = _sheet_text(str(sheet.title), sheet.iter_rows(values_only=True))
            if text:
                parts.append(text)
        return "\n\n".join(parts)
    finally:
        workbook.close()


def _parse_xls(path: Path) -> str:
    from octop.infra.knowledge.spreadsheetml import looks_like_xml, read_sheets

    with path.open("rb") as stream:
        prefix = stream.read(1024)
    if looks_like_xml(prefix):
        xml_parts = [_sheet_text(title, rows) for title, rows in read_sheets(path)]
        return "\n\n".join(part for part in xml_parts if part)

    import xlrd

    book = xlrd.open_workbook(str(path), formatting_info=False)
    parts: list[str] = []
    for sheet in book.sheets():
        rows: list[list[object]] = []
        for row_idx in range(sheet.nrows):
            rows.append(
                [
                    _xlrd_cell_value(book, sheet.cell(row_idx, col_idx))
                    for col_idx in range(sheet.ncols)
                ]
            )
        text = _sheet_text(sheet.name, rows)
        if text:
            parts.append(text)
    return "\n\n".join(parts)


def _xlrd_cell_value(book: object, cell: object) -> object:
    import xlrd

    ctype = getattr(cell, "ctype", xlrd.XL_CELL_EMPTY)
    value = getattr(cell, "value", None)
    if ctype in {xlrd.XL_CELL_EMPTY, xlrd.XL_CELL_BLANK, xlrd.XL_CELL_ERROR}:
        return None
    if ctype == xlrd.XL_CELL_DATE:
        datemode = int(getattr(book, "datemode", 0))
        try:
            return xlrd.xldate_as_datetime(value, datemode).isoformat(sep=" ", timespec="seconds")
        except (OSError, OverflowError, TypeError, ValueError):
            return value
    return value
