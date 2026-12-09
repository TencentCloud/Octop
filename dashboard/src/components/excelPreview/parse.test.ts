import { afterEach, expect, it, vi } from "vitest";
vi.mock("./model", () => ({ EXCEL_UNSUPPORTED_FEATURES: [] }));
import { parseExcel } from "./parse";

afterEach(() => vi.unstubAllGlobals());

it("transfers a copy and retains the caller's workbook buffer", async () => {
  let received: Uint8Array | undefined;
  class ParserWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    terminate = vi.fn();
    postMessage(
      payload: { bytes: Uint8Array<ArrayBuffer> },
      transfer: Transferable[],
    ) {
      const message = structuredClone(payload, { transfer });
      received = message.bytes;
      queueMicrotask(
        () =>
          this.onmessage?.({
            data: {
              ok: true,
              value: {
                sheets: [{ name: "Sheet1", celldata: [] }],
                missingResults: 0,
                unsupportedFeatures: [],
              },
            },
          }),
      );
    }
  }
  vi.stubGlobal("Worker", ParserWorker);
  const bytes = new Uint8Array([1, 2, 3]);
  await parseExcel(
    bytes,
    "xlsx",
    { maxBytes: 100, maxCells: 100, timeoutMs: 1000 },
    new AbortController().signal,
  );
  expect(Array.from(bytes)).toEqual([1, 2, 3]);
  expect(Array.from(received!)).toEqual([1, 2, 3]);
  expect(received!.buffer).not.toBe(bytes.buffer);
});
