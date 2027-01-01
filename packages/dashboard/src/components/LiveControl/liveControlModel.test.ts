import { describe, expect, it } from "vitest";
import type { ComputerUseStatus } from "@/api/modules/computerUse";
import type { ConnectorInstance } from "@/api/modules/connectors";
import type { OctopAgent } from "@/context/AgentContext";
import type { ChatMessage } from "@/pages/Chat/hooks/sseHelpers";
import {
  acceleratorFromKey,
  acceleratorLabel,
  liveControlExperts,
  liveTurn,
  pickExpert,
  setupNeed,
  transcriptDelta,
  turnConnectors,
} from "./liveControlModel";

const message = (row: Partial<ChatMessage>): ChatMessage => ({
  id: Math.random().toString(36),
  role: "assistant",
  content: "",
  timestamp: 0,
  ...row,
});

const status = (row: Partial<ComputerUseStatus>): ComputerUseStatus => ({
  platform: "linux",
  installed: true,
  ready: true,
  missing_permissions: [],
  ...row,
});

const connector = (row: Partial<ConnectorInstance>): ConnectorInstance =>
  ({
    instance_id: "1",
    kind: "open-computer-use",
    display_name: "",
    status: "active",
    mcp_server_name: "open-computer-use__1",
    has_credentials: true,
    owner_user_id: 1,
    ...row,
  }) as ConnectorInstance;

describe("transcriptDelta", () => {
  it("returns only the sentence that was not sent yet", () => {
    expect(transcriptDelta("", "打开浏览器。")).toBe("打开浏览器。");
    expect(transcriptDelta("打开浏览器。", "打开浏览器。搜索天气。")).toBe(
      "搜索天气。",
    );
  });

  it("does not repeat a sentence when recognition only revises it", () => {
    expect(transcriptDelta("打开浏览七", "打开浏览器")).toBe("");
    expect(transcriptDelta("打开浏览七", "打开浏览器，搜索天气")).toBe(
      "搜索天气",
    );
  });
});

describe("liveTurn", () => {
  it("starts at the last request and keeps corrections in the same turn", () => {
    const turn = liveTurn(
      [
        message({ role: "user", content: "earlier" }),
        message({ content: "old reply" }),
        message({ role: "user", content: "open the editor" }),
        message({
          toolData: {
            name: "open-computer-use__1_click",
            arguments: '{"app":"gedit"}',
            output: "ok",
          },
        }),
        message({ role: "user", content: "not that one", steer: true }),
        message({
          toolData: {
            name: "open-computer-use__1_type_text",
            arguments: '{"app":',
          },
        }),
      ],
      true,
    );
    expect(turn.answered).toBe(false);
    expect(turn.instruction).toBe("not that one");
    expect(turn.steps.map((step) => [step.app, step.running])).toEqual([
      ["gedit", false],
      [null, true],
    ]);
    expect(turn.reply).toBe("");
  });

  it("does not leave an unfinished step spinning after Stop", () => {
    const turn = liveTurn(
      [
        message({ role: "user", content: "go" }),
        message({ toolData: { name: "click" } }),
      ],
      false,
    );
    expect(turn.steps[0].running).toBe(false);
    expect(turn.answered).toBe(false);
  });

  it("treats a failed tool call as a failed step, not a failed turn", () => {
    const failed = message({
      content: "lost focus",
      errorInfo: { code: "tool_error" },
      toolData: { name: "type_text", output: "lost focus" },
    });
    const turn = liveTurn(
      [message({ role: "user", content: "go" }), failed],
      true,
    );
    expect(turn.error).toBe("");
    expect(turn.steps[0].failed).toBe(true);
  });

  it("drops an error the turn recovered from", () => {
    const error = message({
      content: "model busy",
      errorInfo: { code: "stream_error" },
    });
    const user = message({ role: "user", content: "go" });
    expect(liveTurn([user, error], false).error).toBe("model busy");
    expect(
      liveTurn([user, error, message({ content: "done" })], false).error,
    ).toBe("");
  });
});

describe("setup", () => {
  it("reports the first missing piece in the order it has to be fixed", () => {
    expect(setupNeed(status({ installed: false }), [])).toBe("runtime");
    expect(
      setupNeed(status({ missing_permissions: ["accessibility"] }), []),
    ).toBe("macPermissions");
    expect(
      setupNeed(
        status({ missing_components: ["desktop", "at-spi2-core"] }),
        [],
      ),
    ).toBe("desktop");
    expect(setupNeed(status({}), [connector({ status: "disabled" })])).toBe(
      "connector",
    );
    expect(setupNeed(status({}), [connector({})])).toBeNull();
  });

  it("keeps connectors that chat turns on by default", () => {
    expect(
      turnConnectors([
        connector({}),
        connector({ kind: "a", mcp_server_name: "a", default_open: true }),
        connector({ kind: "b", mcp_server_name: "b" }),
      ]),
    ).toEqual(["open-computer-use__1", "a"]);
  });
});

describe("experts", () => {
  const agent = (id: string, row: Partial<OctopAgent> = {}) =>
    ({ agent_id: id, is_owner: true, ...row }) as OctopAgent;

  it("leaves out experts that cannot operate the desktop on show", () => {
    const agents = [
      agent("solo"),
      agent("team", { kind: "team" }),
      agent("cli", { kind: "managed" }),
      agent("remote", { bridge: true }),
    ];
    const list = liveControlExperts(agents, false);
    expect(list.map((item) => item.agent_id)).toEqual(["solo"]);
    expect(pickExpert(list, "team", null)).toBe("solo");
    expect(pickExpert([], "team")).toBeNull();
    expect(
      liveControlExperts(agents, true).map((item) => item.agent_id),
    ).toEqual(["solo", "remote"]);
  });
});

describe("shortcut", () => {
  const key = (code: string, mods: Partial<KeyboardEvent> = {}) =>
    acceleratorFromKey({
      code,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      ...mods,
    });

  it("needs a modifier that typing does not use", () => {
    expect(key("Space", { altKey: true, shiftKey: true })).toBe(
      "Alt+Shift+Space",
    );
    expect(key("KeyK", { metaKey: true })).toBe("Super+K");
    expect(key("F8")).toBe("F8");
    expect(key("KeyK", { shiftKey: true })).toBeNull();
    expect(key("ShiftLeft", { shiftKey: true })).toBeNull();
  });

  it("reads like the keys on the user's keyboard", () => {
    expect(acceleratorLabel("Alt+Shift+Space", true)).toBe("⌥ ⇧ Space");
    expect(acceleratorLabel("Control+K", false)).toBe("Ctrl + K");
    expect(acceleratorLabel("", false)).toBe("");
  });
});
