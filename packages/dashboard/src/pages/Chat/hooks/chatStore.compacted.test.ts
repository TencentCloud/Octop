import { afterEach, describe, expect, it } from "vitest";
import { parseHarnessChunk } from "@/utils/parseHarnessChunk";
import { getSnapshot, ingestHarnessChunk, removeSession } from "./chatStore";

const SESSION = "test-compacted-notice";

describe("compacted stream event", () => {
  afterEach(() => {
    removeSession(SESSION);
  });

  it("parses compacted SSE frames and appends an inline system notice once", () => {
    const parsed = parseHarnessChunk(
      'data: {"type":"compacted","summarized_count":14,"preserved_count":4,"file_path":"/.octop/history/t1.md","summary":"old turns"}',
    );
    expect(parsed).toEqual({
      type: "compacted",
      summarized_count: 14,
      preserved_count: 4,
      removed_tokens: undefined,
      summary: "old turns",
      file_path: "/.octop/history/t1.md",
      agent_id: undefined,
    });
    if (!parsed) throw new Error("expected parsed chunk");

    ingestHarnessChunk(SESSION, parsed);
    // Immediate duplicate must be ignored.
    ingestHarnessChunk(SESSION, parsed);

    const messages = getSnapshot(SESSION).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      role: "system",
      type: "compacted",
      status: "done",
      compaction: {
        summarizedCount: 14,
        preservedCount: 4,
        filePath: "/.octop/history/t1.md",
        summary: "old turns",
      },
    });
  });
});
