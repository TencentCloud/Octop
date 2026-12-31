import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { loadSavedConnectors } from "@/pages/Chat/utils/chatStorage";
import type { OctopAgent } from "@/context/AgentContext";
import LiveControlPanel from "./LiveControlPanel";
import type { LiveControlState } from "./useLiveControl";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { exists: () => false },
  }),
}));

const expert = { agent_id: "a1", name: "Aide" } as OctopAgent;

function state(row: Partial<LiveControlState> = {}): LiveControlState {
  return {
    phase: "idle",
    experts: [expert],
    expert,
    selectExpert: vi.fn(),
    cloudOffline: false,
    link: { busy: false, error: "", reconnect: vi.fn() },
    setup: {
      loading: false,
      need: null,
      connectors: [],
      busy: false,
      error: "",
      outdated: false,
      fix: vi.fn(),
      refresh: vi.fn(),
    },
    threadId: "t1",
    turn: { instruction: "", steps: [], reply: "", error: "" },
    bootError: null,
    ask: null,
    approval: null,
    resolveHitl: vi.fn(),
    canSend: true,
    running: false,
    submit: vi.fn(() => true),
    stop: vi.fn(),
    startNew: vi.fn(),
    voice: {
      available: true,
      recording: false,
      transcribing: false,
      toggle: vi.fn(),
      heard: "",
    },
    notice: "",
    dismissNotice: vi.fn(),
    ...row,
  };
}

const input = () => screen.getByLabelText("liveControl.inputLabel");

describe("LiveControlPanel", () => {
  it("sends on Enter but not while an input method is composing", () => {
    const current = state();
    const onSent = vi.fn();
    render(
      <LiveControlPanel
        state={current}
        onClose={vi.fn()}
        onOpen={vi.fn()}
        onSent={onSent}
      />,
    );
    fireEvent.change(input(), { target: { value: "打开" } });
    fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
    expect(current.submit).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(current.submit).toHaveBeenCalledWith("打开");
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(input()).toHaveValue("");
  });

  it("stops a running task on Esc and hides only when nothing runs", () => {
    const running = state({ phase: "working", running: true });
    const onClose = vi.fn();
    const { rerender } = render(
      <LiveControlPanel state={running} onClose={onClose} onOpen={vi.fn()} />,
    );
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(running.stop).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <LiveControlPanel state={state()} onClose={onClose} onOpen={vi.fn()} />,
    );
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers the one-click fix when computer use is off", () => {
    const base = state();
    const setup = { ...base.setup, need: "connector" as const };
    render(
      <LiveControlPanel
        state={state({ phase: "setup", canSend: false, setup })}
        onClose={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "liveControl.setup.connectorAction" }),
    );
    expect(setup.fix).toHaveBeenCalledTimes(1);
    expect(input()).toBeDisabled();
  });

  it("carries live control connectors into chat storage when opening chat", () => {
    localStorage.clear();
    const onOpen = vi.fn();
    const base = state();
    render(
      <LiveControlPanel
        state={state({
          threadId: "thr_live",
          setup: {
            ...base.setup,
            connectors: ["open-computer-use__1", "github__1"],
          },
        })}
        onClose={vi.fn()}
        onOpen={onOpen}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "liveControl.openChat" }),
    );
    expect(onOpen).toHaveBeenCalledWith("/chat/a1/thr_live");
    expect(loadSavedConnectors("a1")).toEqual([
      "open-computer-use__1",
      "github__1",
    ]);
  });
});
