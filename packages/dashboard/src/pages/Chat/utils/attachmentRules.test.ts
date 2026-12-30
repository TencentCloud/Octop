import { describe, expect, it } from "vitest";
import {
  buildFolderTreeSummary,
  classifyClipboardPaste,
  estimateInlinePayloadBytes,
  isAnimatedGifBuffer,
  isSvgFile,
  LONG_TEXT_PASTE_THRESHOLD,
  middleTruncateFilename,
  modelSupportsVision,
  nextSequentialName,
  resolveAttachmentDelivery,
  TEXT_INLINE_MAX_BYTES,
} from "./attachmentRules";
import type { ChatAttachment } from "../hooks/sseHelpers";

function makeGifBuffer(frameCount: number): ArrayBuffer {
  const bytes: number[] = [
    // Header: GIF89a
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61,
    // Logical screen descriptor (1x1, no GCT)
    0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  ];
  for (let i = 0; i < frameCount; i += 1) {
    bytes.push(
      0x2c, // Image Descriptor
      0x00,
      0x00,
      0x00,
      0x00,
      0x01,
      0x00,
      0x01,
      0x00,
      0x00,
      0x02, // LZW min code size
      0x02,
      0x44,
      0x01, // 1 sub-block
      0x00, // terminator
    );
  }
  bytes.push(0x3b); // trailer
  return new Uint8Array(bytes).buffer;
}

describe("attachmentRules", () => {
  it("middle-truncates long filenames while preserving extension", () => {
    const name = "ci-failure-pipeline-report-1042.log";
    const truncated = middleTruncateFilename(name, 22);
    expect(truncated).toContain("…");
    expect(truncated.endsWith(".log")).toBe(true);
    expect(truncated.length).toBeLessThanOrEqual(22);
    expect(middleTruncateFilename("short.txt", 22)).toBe("short.txt");
  });

  it("detects animated GIFs with 2+ frames and leaves static GIFs false", () => {
    expect(isAnimatedGifBuffer(makeGifBuffer(1))).toBe(false);
    expect(isAnimatedGifBuffer(makeGifBuffer(2))).toBe(true);
    expect(isAnimatedGifBuffer(new Uint8Array([1, 2, 3]).buffer)).toBe(false);
  });

  it("keeps SVG in the vision image channel when vision is supported", () => {
    expect(isSvgFile("diagram.svg", "image/svg+xml")).toBe(true);
    expect(isSvgFile("LOGO.SVG", "")).toBe(true);
    expect(isSvgFile("photo.png", "image/png")).toBe(false);
    const delivery = resolveAttachmentDelivery(
      {
        url: "/a",
        filename: "diagram.svg",
        mediaType: "image/svg+xml",
        kind: "image",
        size: 500,
      },
      { visionSupported: true },
    );
    expect(delivery.deliveryMode).toBe("image");
  });

  it("classifies clipboard paste priority properly", () => {
    const makeDt = (init: {
      files?: File[];
      plain?: string;
      html?: string;
      uriList?: string;
    }) =>
      ({
        items: (init.files ?? []).map((f) => ({
          kind: "file",
          getAsFile: () => f,
        })),
        files: init.files ?? [],
        getData: (type: string) => {
          if (type === "text/plain") return init.plain ?? "";
          if (type === "text/html") return init.html ?? "";
          if (type === "text/uri-list") return init.uriList ?? "";
          return "";
        },
      }) as unknown as DataTransfer;

    // 1. File manager copied file overrides thumbnail/filename text
    const pdf = new File(["pdf"], "spec.pdf", { type: "application/pdf" });
    const thumb = new File(["png"], "thumb.png", { type: "image/png" });
    expect(
      classifyClipboardPaste(makeDt({ files: [pdf, thumb], plain: "spec.pdf" }))
        .kind,
    ).toBe("files");

    // 2. Spreadsheet with preview image stays text
    const sheetImg = new File(["png"], "image.png", { type: "image/png" });
    expect(
      classifyClipboardPaste(
        makeDt({
          files: [sheetImg],
          plain: "A\tB\n1\t2",
          html: "<table><tr><td>A</td></tr></table>",
        }),
      ).kind,
    ).toBe("text");

    // 3. Pure image paste
    expect(
      classifyClipboardPaste(makeDt({ files: [sheetImg], plain: "" })).kind,
    ).toBe("images");

    // 4. Long text (>10,000 chars) becomes long_text
    const longText = "x".repeat(LONG_TEXT_PASTE_THRESHOLD + 1);
    expect(classifyClipboardPaste(makeDt({ plain: longText }))).toEqual({
      kind: "long_text",
      text: longText,
    });
  });

  it("generates sequential names", () => {
    const existing: ChatAttachment[] = [
      { url: "", filename: "图片 1.png", kind: "image" },
      { url: "", filename: "粘贴的文本 1", kind: "pasted_text" },
    ];
    expect(nextSequentialName(existing, "图片", ".png")).toBe("图片 2.png");
    expect(nextSequentialName(existing, "粘贴的文本")).toBe("粘贴的文本 2");
  });

  it("computes inline payload excluding folders, animated GIFs, and fallback images", () => {
    const atts: ChatAttachment[] = [
      { url: "", kind: "image", size: 3000, deliveryMode: "image" },
      {
        url: "",
        kind: "image",
        size: 9_000_000,
        isAnimatedGif: true,
        deliveryMode: "file_link",
      },
      {
        url: "",
        kind: "image",
        size: 5_000_000,
        deliveryMode: "image_fallback_file",
      },
      { url: "", kind: "folder", size: 9_000_000, deliveryMode: "folder_link" },
      {
        url: "",
        kind: "file",
        size: 1000,
        inlineContent: "a".repeat(1000),
        deliveryMode: "inline_text",
      },
      {
        url: "",
        kind: "file",
        size: TEXT_INLINE_MAX_BYTES + 100,
        deliveryMode: "file_link",
      },
    ];
    expect(estimateInlinePayloadBytes("hi", atts, true)).toBe(2 + 4000 + 1000);
    expect(estimateInlinePayloadBytes("hi", atts, false)).toBe(2 + 1000);
  });

  it("checks model vision capability and formats folder tree summary", () => {
    expect(
      modelSupportsVision({
        provider_id: 1,
        provider_name: "p",
        provider_kind: "openai",
        model: "text-only-llm",
        name: "Text Only",
        input: ["text"],
      }),
    ).toBe(false);
    expect(
      modelSupportsVision({
        provider_id: 1,
        provider_name: "p",
        provider_kind: "openai",
        model: "gpt-4o",
        name: "GPT-4o",
        input: ["text", "image"],
      }),
    ).toBe(true);
    const tree = buildFolderTreeSummary("my-proj", ["b.ts", "src/a.ts"]);
    expect(tree).toBe("my-proj/\n  b.ts\n  src/a.ts");
  });
});
