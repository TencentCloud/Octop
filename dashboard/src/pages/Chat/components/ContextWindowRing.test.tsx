import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContextUsageBreakdown } from "../../../api/modules/octopThreads";
import ContextWindowRing from "./ContextWindowRing";

const contextUsage = vi.hoisted(() => vi.fn());

vi.mock("../../../api/modules/octopThreads", () => ({
  octopThreadsApi: { contextUsage },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { percent: number }) =>
      key === "chat.contextWindow.breakdownPercent"
        ? `Panel ${options?.percent}%`
        : key,
  }),
}));

const HINT = 94_824;
const MAX = 128_000;
const COMPACTED = 16_543;

function breakdown(used: number, max = MAX): ContextUsageBreakdown {
  return {
    max_tokens: max,
    used_tokens: used,
    segments: [{ key: "conversation", tokens: used }],
  };
}

function deferred() {
  let resolve!: (value: ContextUsageBreakdown) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<ContextUsageBreakdown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Props = ComponentProps<typeof ContextWindowRing>;

function renderRing(overrides: Partial<Props> = {}) {
  let props: Props = {
    usedTokens: HINT,
    maxTokens: MAX,
    agentId: "agent-1",
    threadId: "thread-1",
    isStreaming: true,
    ...overrides,
  };
  const view = render(<ContextWindowRing {...props} />);
  return (changes: Partial<Props>) => {
    props = { ...props, ...changes };
    view.rerender(<ContextWindowRing {...props} />);
  };
}

function ringPct() {
  return screen.getByRole("progressbar").getAttribute("aria-valuenow");
}

function toggleDetails() {
  fireEvent.click(screen.getByRole("progressbar"));
}

describe("ContextWindowRing after compaction", () => {
  beforeEach(() => {
    contextUsage.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("updates the ring without opening details and reuses the compacted snapshot", async () => {
    // /compact changes the snapshot without publishing new model usage.
    contextUsage.mockResolvedValue(breakdown(COMPACTED));
    const update = renderRing();
    expect(ringPct()).toBe("74");
    expect(contextUsage).not.toHaveBeenCalled();

    update({ isStreaming: false });
    await waitFor(() => expect(ringPct()).toBe("13"));
    toggleDetails();
    expect(await screen.findByText("Panel 13%")).toBeInTheDocument();
    expect(contextUsage).toHaveBeenCalledTimes(1);
  });

  it("uses a fresh snapshot when opening the mobile drawer after an idle mount", async () => {
    // Ant Design measures the scrollbar via a pseudo-element unsupported by jsdom.
    const getStyle = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) =>
      getStyle(element),
    );

    // The user may open an already compacted thread with an old usage stamp.
    contextUsage.mockResolvedValue(breakdown(55_040));
    renderRing({ isMobile: true, isStreaming: false, usedTokens: MAX });
    const ring = screen.getByRole("button");
    expect(ring).toHaveTextContent("100");
    expect(contextUsage).not.toHaveBeenCalled();
    fireEvent.click(ring);
    expect(await screen.findByText("Panel 43%")).toBeInTheDocument();
    expect(ring).toHaveTextContent("43");
  });

  it("refreshes an already open panel even within the cache TTL", async () => {
    contextUsage
      .mockResolvedValueOnce(breakdown(HINT))
      .mockResolvedValueOnce(breakdown(COMPACTED));
    const update = renderRing();
    toggleDetails();
    expect(await screen.findByText("~95k")).toBeInTheDocument();
    expect(screen.getByText("Panel 74%")).toBeInTheDocument();

    update({ isStreaming: false });
    expect(await screen.findByText("Panel 13%")).toBeInTheDocument();
    expect(ringPct()).toBe("13");
  });

  it("uses the new stream's usage and window size for both displays", async () => {
    contextUsage.mockResolvedValue(breakdown(70_400, 256_000));
    const update = renderRing();
    toggleDetails();
    await waitFor(() => expect(ringPct()).toBe("28"));

    update({ usedTokens: 80_000 });
    expect(ringPct()).toBe("63");
    expect(screen.getByText("Panel 63%")).toBeInTheDocument();
  });

  it("uses new usage directly after a normal turn without fetching a snapshot", () => {
    const update = renderRing();
    update({ usedTokens: 80_000 });
    update({ isStreaming: false });
    expect(ringPct()).toBe("63");
    expect(contextUsage).not.toHaveBeenCalled();
  });

  it("keeps a new model call when a previous turn's snapshot arrives late", async () => {
    const pending = deferred();
    contextUsage.mockReturnValueOnce(pending.promise);
    const update = renderRing();
    update({ isStreaming: false });
    update({ isStreaming: true, usedTokens: 80_000 });
    await act(async () => {
      pending.resolve(breakdown(COMPACTED));
    });
    expect(ringPct()).toBe("63");
  });

  it.each(["resolves", "rejects"])(
    "ignores an older refresh that %s last",
    async (outcome) => {
      const older = deferred();
      const newer = deferred();
      contextUsage
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(newer.promise);

      const update = renderRing({ usedTokens: MAX });
      update({ isStreaming: false });
      update({ isStreaming: true });
      update({ isStreaming: false });
      expect(contextUsage).toHaveBeenCalledTimes(2);

      await act(async () => {
        newer.resolve(breakdown(70_400));
      });
      expect(ringPct()).toBe("55");

      await act(async () => {
        if (outcome === "rejects") older.reject(new Error("offline"));
        else older.resolve(breakdown(MAX));
      });
      expect(ringPct()).toBe("55");
    },
  );

  it("does not refresh the wrong thread or accept a late snapshot after switching", async () => {
    const pending = deferred();
    contextUsage.mockReturnValueOnce(pending.promise);
    const update = renderRing();
    toggleDetails();
    update({ threadId: "thread-2", isStreaming: false });
    await act(async () => {
      pending.resolve(breakdown(COMPACTED));
    });
    expect(contextUsage).toHaveBeenCalledTimes(1);
    expect(ringPct()).toBe("74");
  });

  it("retries on open after a failed refresh even with a cached snapshot", async () => {
    contextUsage
      .mockResolvedValueOnce(breakdown(HINT))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(breakdown(COMPACTED));
    const update = renderRing();
    toggleDetails();
    expect(await screen.findByText("~95k")).toBeInTheDocument();
    toggleDetails();

    await act(async () => update({ isStreaming: false }));
    expect(ringPct()).toBe("74");
    toggleDetails();
    await waitFor(() => expect(ringPct()).toBe("13"));
    expect(contextUsage).toHaveBeenCalledTimes(3);
  });

  it("keeps live usage when the server has no snapshot", async () => {
    contextUsage.mockResolvedValue(breakdown(0));
    const update = renderRing();
    await act(async () => update({ isStreaming: false }));
    expect(ringPct()).toBe("74");
  });
});
