import { afterEach, expect, it } from "vitest";
import {
  getSnapshot,
  ingestHarnessChunk,
  removeSession,
} from "../pages/Chat/hooks/chatStore";
import { convertHistoryMessages } from "../pages/Chat/hooks/useChat";
import { splitAssistantTurn } from "../pages/Chat/utils/messageContent";
import { collectTurnToolMedia } from "./collectTurnToolMedia";

const SESSION = "parallel-file-deliveries";
const AGENT = "A1";
const TOOL = "send_file_to_user";

afterEach(() => removeSession(SESSION));

it("shows one card per file while parallel file deliveries stream and after reload", () => {
  const deliveries = [
    { id: "one", path: "outbound/one/report.pdf", filename: "report.pdf" },
    { id: "two", path: "outbound/two/report.pdf", filename: "report.pdf" },
    { id: "three", path: "outbound/notes.txt", filename: "notes.txt" },
  ];
  const history = deliveries.map(({ id, path, filename }) => ({
    id,
    role: "tool",
    content: [
      { type: "tool_result", id, name: TOOL },
      { type: "file", workspace_path: path, filename },
    ],
  }));

  for (const { id, path } of deliveries) {
    ingestHarnessChunk(
      SESSION,
      {
        type: "tool_call_chunk",
        id,
        name: TOOL,
        args: JSON.stringify({ path }),
      },
      AGENT,
    );
  }
  for (const { id, path, filename } of deliveries) {
    const url = `/api/agents/A1/workspace/download?path=${encodeURIComponent(
      path,
    )}`;
    // The server sends the attachment before the result for each open call.
    ingestHarnessChunk(
      SESSION,
      { type: "attachment", url, kind: "file", filename },
      AGENT,
    );
    ingestHarnessChunk(
      SESSION,
      {
        type: "tool_result",
        messages: [
          { tool_call_id: id, content: [{ type: "file", path, filename }] },
        ],
      },
      AGENT,
    );
  }

  const expected = [
    "/api/agents/A1/workspace/download?path=outbound%2Fnotes.txt",
    "/api/agents/A1/workspace/download?path=outbound%2Fone%2Freport.pdf",
    "/api/agents/A1/workspace/download?path=outbound%2Ftwo%2Freport.pdf",
  ];
  const fileUrls = (messages: ReturnType<typeof convertHistoryMessages>) =>
    collectTurnToolMedia(splitAssistantTurn(messages), AGENT)
      .files.map(({ url }) => url)
      .sort();

  expect(fileUrls(convertHistoryMessages(history, AGENT))).toEqual(expected);
  expect(fileUrls(getSnapshot(SESSION).messages)).toEqual(expected);
});

it("shows one image preview when a parallel tool receives another tool's attachment", () => {
  const name = "preview.png";
  const mime = "image/png";
  const image = {
    type: "image",
    filename: name,
    media_type: mime,
    base64: "aGVsbG8=",
  };
  const imageUrl = "data:image/png;base64,aGVsbG8=";
  for (const id of ["image-call", "other-call"]) {
    ingestHarnessChunk(
      SESSION,
      { type: "tool_call_chunk", id, name: TOOL, args: "{}" },
      AGENT,
    );
  }
  ingestHarnessChunk(
    SESSION,
    {
      type: "attachment",
      kind: "image",
      url: imageUrl,
      filename: name,
      mime_type: mime,
    },
    AGENT,
  );
  ingestHarnessChunk(
    SESSION,
    {
      type: "tool_result",
      messages: [{ tool_call_id: "image-call", content: [image] }],
    },
    AGENT,
  );
  ingestHarnessChunk(
    SESSION,
    {
      type: "tool_result",
      messages: [
        {
          tool_call_id: "other-call",
          content: [{ type: "text", text: "Done" }],
        },
      ],
    },
    AGENT,
  );
  const images = collectTurnToolMedia(
    splitAssistantTurn(getSnapshot(SESSION).messages),
    AGENT,
  ).images;
  expect(images.map(({ url }) => url)).toEqual([imageUrl]);
});

it("shows one video preview and preserves the download card", () => {
  const url = "/api/agents/A1/workspace/download?path=outbound%2Fclip.mp4";
  for (const id of ["clip-call", "pending-call"]) {
    ingestHarnessChunk(
      SESSION,
      { type: "tool_call_chunk", id, name: TOOL, args: "{}" },
      AGENT,
    );
  }
  ingestHarnessChunk(
    SESSION,
    {
      type: "attachment",
      kind: "video",
      url,
      preview_url: url,
      filename: "clip.mp4",
      mime_type: "video/mp4",
    },
    AGENT,
  );
  ingestHarnessChunk(
    SESSION,
    {
      type: "tool_result",
      messages: [
        {
          tool_call_id: "clip-call",
          content: [
            {
              type: "video",
              preview_url: url,
              filename: "clip.mp4",
              media_type: "video/mp4",
            },
          ],
        },
      ],
    },
    AGENT,
  );
  ingestHarnessChunk(
    SESSION,
    {
      type: "tool_result",
      messages: [
        {
          tool_call_id: "pending-call",
          content: [
            {
              type: "video",
              preview_url: url,
              filename: "clip.mp4",
              media_type: "video/mp4",
            },
          ],
        },
      ],
    },
    AGENT,
  );
  const media = collectTurnToolMedia(
    splitAssistantTurn(getSnapshot(SESSION).messages),
    AGENT,
  );
  expect(media.videos.map((video) => video.url)).toEqual([url]);
  expect(media.files).toEqual([{ url, filename: "clip.mp4" }]);
});
