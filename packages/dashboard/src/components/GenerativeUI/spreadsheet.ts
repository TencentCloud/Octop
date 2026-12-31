import type { rows } from "./surface";
export type Records = ReturnType<typeof rows>;
export function filterRecords(data: Records, columns: string[], query: string) {
  const term = query.trim().toLowerCase();
  return data
    .map((row, index) => ({ row, index }))
    .filter(
      ({ row }) =>
        !term ||
        columns.some((key) =>
          String(row[key] ?? "")
            .toLowerCase()
            .includes(term),
        ),
    );
}

export async function readSheet(file: File, columns: string[]) {
  if (!file.size || file.size > 2_000_000 || !/\.(csv|xlsx)$/i.test(file.name))
    throw Error("file");
  const x = await import("xlsx");
  const book = x.read(await file.arrayBuffer(), {
    type: "array",
    sheets: 0,
    sheetRows: 502,
    cellFormula: false,
    cellHTML: false,
    codepage: 65001,
  });
  const sheet = book.Sheets[book.SheetNames[0]];
  const range = x.utils.decode_range(
    sheet["!fullref"] ?? sheet["!ref"] ?? "A1",
  );
  if (range.e.r > 500 || range.e.c > 15) throw Error("range");
  const [header, ...values] = x.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    blankrows: false,
    defval: null,
  });
  if (
    !header ||
    !values.length ||
    header.length !== columns.length ||
    !columns.every((key) => header.includes(key))
  )
    throw Error("header");
  return values.map((row) =>
    Object.fromEntries(columns.map((key) => [key, row[header.indexOf(key)]])),
  );
}

export function exportCells(columns: string[], data: Records, csv: boolean) {
  return [columns, ...data.map((row) => columns.map((k) => row[k]))].map(
    (row) =>
      row.map((value) =>
        csv &&
        typeof value === "string" &&
        /^(?:\s*[=+@-]|[\t\r\n])/.test(value)
          ? "'" + value
          : value,
      ),
  );
}
export async function downloadSheet(
  columns: string[],
  data: Records,
  format: "xlsx" | "csv",
) {
  const x = await import("xlsx");
  const book = x.utils.book_new();
  x.utils.book_append_sheet(
    book,
    x.utils.aoa_to_sheet(exportCells(columns, data, format === "csv")),
  );
  x.writeFile(book, "data." + format);
}
