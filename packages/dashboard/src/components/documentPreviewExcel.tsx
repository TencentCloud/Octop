import { clamp, sumBy } from "es-toolkit";
import { Button, Image, Tabs } from "@octop/ui";
import { ArrowDownToLine } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface ExcelSheetData {
  name: string;
  /** First row is header; remaining rows are body cells as strings. */
  matrix: string[][];
}

export interface ExcelMediaItem {
  name: string;
  /** ``data:image/...;base64,...`` */
  dataUrl: string;
}

interface ExcelColumn {
  key: string;
  title: string;
  width: number;
  isImageCol: boolean;
  /** Absorb leftover table width so blank columns stay narrow. */
  flexible: boolean;
}

export interface ExcelTableModel {
  columns: ExcelColumn[];
  /** Body rows only; each ``cells`` array is padded to ``columns.length``. */
  rows: { key: string; rowIndex: number; cells: string[] }[];
  scrollX: number;
}

export const EXCEL_MAX_COLS = 40;
export const EXCEL_MAX_ROWS = 500;

const XLSX_HINT_CLASS = "m-0 flex-auto min-w-0 text-xs text-muted-foreground";

function cellLooksLikeImageRef(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (/DISPIMG/i.test(v)) return true;
  if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(v)) return true;
  if (/^image\./i.test(v)) return true;
  return false;
}

function columnLooksLikeImage(title: string): boolean {
  return /截图|设计稿|图片|image|screenshot|photo|附图|缩略图|draft/i.test(
    title,
  );
}

/** Drop leading/trailing columns that have no header and no cell values. */
function trimEmptyMatrixColumns(matrix: string[][]): string[][] {
  if (matrix.length === 0) return matrix;
  const colCount = Math.max(0, ...matrix.map((row) => row.length));
  if (colCount === 0) return matrix;

  const colHasContent = Array.from({ length: colCount }, (_, index) =>
    matrix.some((row) => (row[index] ?? "").trim().length > 0),
  );
  let start = 0;
  while (start < colCount && !colHasContent[start]) start += 1;
  let end = colCount - 1;
  while (end >= start && !colHasContent[end]) end -= 1;
  if (start === 0 && end === colCount - 1) return matrix;
  if (start > end) return matrix.map(() => [] as string[]);
  return matrix.map((row) => row.slice(start, end + 1));
}

function mimeForMediaName(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "bmp") return "image/bmp";
  return "application/octet-stream";
}

export async function extractXlsxMediaDataUrls(
  buf: ArrayBuffer,
): Promise<ExcelMediaItem[]> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buf);
  const paths = Object.keys(zip.files)
    .filter((path) => path.startsWith("xl/media/") && !zip.files[path]?.dir)
    .sort();
  const items: ExcelMediaItem[] = [];
  for (const path of paths) {
    const entry = zip.files[path];
    if (!entry) continue;
    const name = path.split("/").pop() || path;
    const mime = mimeForMediaName(name);
    if (!mime.startsWith("image/")) continue;
    const base64 = await entry.async("base64");
    items.push({ name, dataUrl: `data:${mime};base64,${base64}` });
  }
  return items;
}

/**
 * Read a sheet cell-by-cell over ``!ref`` so every row has the same column
 * count (SheetJS ``sheet_to_json`` can drop leading empties / jagged rows).
 */
export function sheetToMatrix(
  xlsx: typeof import("xlsx"),
  sheet: import("xlsx").WorkSheet,
): string[][] {
  const ref = sheet["!ref"];
  if (!ref) return [];
  const range = xlsx.utils.decode_range(ref);
  const endRow = Math.min(range.e.r, range.s.r + EXCEL_MAX_ROWS);
  const endCol = Math.min(range.e.c, range.s.c + EXCEL_MAX_COLS - 1);
  const matrix: string[][] = [];
  for (let row = range.s.r; row <= endRow; row += 1) {
    const cells: string[] = [];
    for (let col = range.s.c; col <= endCol; col += 1) {
      const addr = xlsx.utils.encode_cell({ r: row, c: col });
      const cell = sheet[addr];
      cells.push(cell == null ? "" : String(xlsx.utils.format_cell(cell)));
    }
    matrix.push(cells);
  }
  return matrix;
}

export function buildExcelTable(
  sheet: ExcelSheetData,
  emptyColumnTitle: (n: number) => string,
): ExcelTableModel {
  const matrix = trimEmptyMatrixColumns(sheet.matrix);
  const header = matrix[0] ?? [];
  const body = matrix.slice(1);
  const colCount = Math.max(
    header.length,
    ...matrix.map((row) => row.length),
    1,
  );

  let imageCol = -1;
  for (let index = 0; index < colCount; index += 1) {
    if (columnLooksLikeImage((header[index] || "").trim())) {
      imageCol = index;
      break;
    }
  }
  if (imageCol < 0) {
    for (let index = 0; index < colCount; index += 1) {
      if (body.some((row) => cellLooksLikeImageRef(row[index] ?? ""))) {
        imageCol = index;
        break;
      }
    }
  }

  const columns: ExcelColumn[] = Array.from(
    { length: colCount },
    (_, index) => {
      const title = (header[index] || "").trim() || emptyColumnTitle(index + 1);
      const isImageCol = index === imageCol || columnLooksLikeImage(title);
      const hasBody = body.some((row) => (row[index] ?? "").trim().length > 0);
      let width: number;
      if (isImageCol) {
        width = 168;
      } else if (!hasBody) {
        width = clamp(title.length * 14, 72, 120);
      } else {
        const sampleLen = Math.max(
          title.length,
          ...body.slice(0, 40).map((row) => (row[index] ?? "").trim().length),
        );
        width = clamp(sampleLen * 12, 160, 360);
      }
      return {
        key: `c${index}`,
        title,
        width,
        isImageCol,
        flexible: false,
      };
    },
  );

  for (let index = columns.length - 1; index >= 0; index -= 1) {
    const col = columns[index];
    if (col && !col.isImageCol) {
      col.flexible = true;
      break;
    }
  }

  const rows = body.map((row, rowIndex) => ({
    key: String(rowIndex),
    rowIndex,
    cells: Array.from({ length: colCount }, (_, index) => row[index] ?? ""),
  }));

  const scrollX = sumBy(columns, (col) => col.width);
  return { columns, rows, scrollX };
}

function ExcelCellContent({
  text,
  isImageCol,
}: {
  text: string;
  isImageCol: boolean;
}) {
  if (cellLooksLikeImageRef(text) || (isImageCol && !text.trim())) {
    return (
      <span className="text-muted-foreground text-xs whitespace-nowrap">—</span>
    );
  }
  return text;
}

export function ExcelPreviewView({
  excelSheets,
  excelTab,
  setExcelTab,
  excelTruncated,
  excelMedia,
  activeTable,
  onDownload,
  handleDownload,
}: {
  excelSheets: ExcelSheetData[];
  excelTab: string;
  setExcelTab: (tab: string) => void;
  excelTruncated: boolean;
  excelMedia: ExcelMediaItem[];
  activeTable: ExcelTableModel | null;
  onDownload?: () => void | Promise<void>;
  handleDownload: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex-1 min-h-0 w-full overflow-hidden py-3 px-4 bg-card flex flex-col gap-2">
      {excelSheets.length > 1 ? (
        <Tabs
          size="small"
          activeKey={excelTab}
          onChange={setExcelTab}
          items={excelSheets.map((sheet, index) => ({
            key: String(index),
            label: sheet.name,
          }))}
        />
      ) : null}
      {excelTruncated ? (
        <div className="flex flex-none flex-wrap items-center gap-x-2 gap-y-1">
          <p className={XLSX_HINT_CLASS}>
            {t(
              "workspace.excelPreviewTruncated",
              "Preview shows the first {{rows}} rows and {{cols}} columns — download for the full sheet",
              { rows: EXCEL_MAX_ROWS, cols: EXCEL_MAX_COLS },
            )}
          </p>
          {onDownload ? (
            <Button
              size="small"
              type="link"
              icon={<ArrowDownToLine size={14} />}
              onClick={handleDownload}
            >
              {t("workspace.excelDownloadFull", "Download full file")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {activeTable ? (
        <div className="flex-1 min-h-0 w-full overflow-auto overscroll-contain scrollbar-gutter-stable border border-border rounded-md bg-card">
          <table
            className="octop-xlsx-table"
            style={{ minWidth: activeTable.scrollX }}
          >
            <colgroup>
              {activeTable.columns.map((col) => (
                <col
                  key={col.key}
                  style={
                    col.flexible
                      ? { minWidth: col.width }
                      : { width: col.width }
                  }
                />
              ))}
            </colgroup>
            <thead>
              <tr>
                {activeTable.columns.map((col) => (
                  <th key={col.key} title={col.title}>
                    {col.title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeTable.rows.map((row) => (
                <tr key={row.key}>
                  {activeTable.columns.map((col, colIndex) => {
                    const text = row.cells[colIndex] ?? "";
                    return (
                      <td
                        key={col.key}
                        className={
                          col.isImageCol
                            ? "w-42"
                            : "whitespace-pre-wrap wrap-break-word wrap-anywhere"
                        }
                        title={col.isImageCol ? undefined : text}
                      >
                        <ExcelCellContent
                          text={text}
                          isImageCol={col.isImageCol}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {excelMedia.length > 0 ? (
        <div className="flex-none flex flex-col gap-2 pt-2 pb-1">
          <p className={XLSX_HINT_CLASS}>
            {t("workspace.excelEmbeddedImages", "Embedded images")}
          </p>
          <Image.PreviewGroup>
            <div className="flex flex-wrap gap-2">
              {excelMedia.map((item) => (
                <Image
                  key={item.name}
                  src={item.dataUrl}
                  alt={item.name}
                  className="w-30 h-20 object-contain rounded border border-border bg-muted"
                />
              ))}
            </div>
          </Image.PreviewGroup>
        </div>
      ) : null}
    </div>
  );
}
