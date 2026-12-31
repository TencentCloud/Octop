import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { OctopUser } from "@/api/modules/auth";
import type { OctopAgent } from "@/stores/agentData";
import { useChatCatalogs } from "./useChatCatalogs";

const { request, message } = vi.hoisted(() => ({
  request: vi.fn(),
  message: { warning: vi.fn(), error: vi.fn() },
}));
vi.mock("@/api/request", () => ({ request }));
vi.mock("@octop/ui", () => ({ message }));

const agent = { agent_id: "a", state: "running", is_owner: true } as OctopAgent;
const user = { id: 1, role: "user" } as OctopUser;
const paths = () => request.mock.calls.map(([path]) => path);

beforeEach(() => {
  request.mockReset().mockResolvedValue([]);
  vi.clearAllMocks();
});

it("skips teams, stopped agents, disconnected bridges and incomplete selections", () => {
  const view = renderHook(
    ({ row, loading }) => useChatCatalogs(row, user, loading),
    { initialProps: { row: { ...agent, kind: "team" }, loading: false } },
  );
  view.rerender({ row: { ...agent, state: "stopped" }, loading: false });
  view.rerender({
    row: { ...agent, bridge_disconnected: true },
    loading: false,
  });
  view.rerender({ row: agent, loading: true });
  expect(request).not.toHaveBeenCalled();
});

it("waits for a successful skills response even when the catalog is empty", async () => {
  let finish!: (rows: unknown[]) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  request.mockResolvedValueOnce([{ slug: "review" }]);
  const view = renderHook(() => useChatCatalogs({ ...agent }, user, false));
  view.rerender();
  expect(paths()).toEqual(["/agents/a/skills"]);
  await act(async () => finish([]));
  await waitFor(() => {
    expect(paths()).toEqual(["/agents/a/skills", "/agents/a/subagents"]);
    expect(view.result.current.chatSubagents).toEqual([{ slug: "review" }]);
  });
  for (const [, options] of request.mock.calls) {
    expect(options.headers["X-Octop-Agent-Id"]).toBe("a");
  }
});

it("does not retry a failed cold start through the subagents endpoint", async () => {
  request.mockRejectedValueOnce(new Error("startup failed"));
  const view = renderHook(() => useChatCatalogs(agent, user, false));
  await waitFor(() => expect(message.error).toHaveBeenCalledOnce());
  view.rerender();
  expect(paths()).toEqual(["/agents/a/skills"]);
});

it("keeps shared skills and only reads subagents for an owner or admin", async () => {
  const shared = { ...agent, is_owner: false, is_shared: true };
  request.mockResolvedValueOnce([
    { name: "good", kind: "package", display_name: "Good" },
    { name: "bad", corrupt: true },
  ]);
  const view = renderHook((viewer) => useChatCatalogs(shared, viewer, false), {
    initialProps: user,
  });
  await waitFor(() =>
    expect(view.result.current.chatSkills).toEqual([
      expect.objectContaining({
        slug: "good",
        kind: "package",
        displayName: "Good",
      }),
    ]),
  );
  expect(message.warning).toHaveBeenCalledOnce();
  expect(paths()).toEqual(["/agents/a/skills"]);
  view.rerender({ ...user, role: "admin" });
  await waitFor(() =>
    expect(paths()).toEqual(["/agents/a/skills", "/agents/a/subagents"]),
  );
});

it("discards late skills and subagents across expert, user and bridge changes", async () => {
  let finishSkills!: (rows: unknown[]) => void;
  let finishSubagents!: (rows: unknown[]) => void;
  request
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishSkills = resolve;
      }),
    )
    .mockResolvedValueOnce([{ name: "new" }])
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishSubagents = resolve;
      }),
    );
  const view = renderHook(
    ({ row, viewer }) => useChatCatalogs(row, viewer, false),
    { initialProps: { row: agent, viewer: user } },
  );
  const row = { ...agent, agent_id: "b", bridge_connection_id: "one" };
  view.rerender({ row, viewer: user });
  await waitFor(() =>
    expect(paths()).toEqual([
      "/agents/a/skills",
      "/agents/b/skills",
      "/agents/b/subagents",
    ]),
  );
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => finishSkills([{ name: "old", corrupt: true }]));
  expect(message.warning).not.toHaveBeenCalled();
  expect(view.result.current.chatSkills[0].slug).toBe("new");
  const viewer = { ...user, id: 2 };
  view.rerender({ row, viewer });
  expect(view.result.current.chatSkills).toEqual([]);
  expect(request.mock.calls[2][1].signal.aborted).toBe(true);
  await act(async () => finishSubagents([{ slug: "stale" }]));
  expect(view.result.current.chatSubagents).toEqual([]);
  await waitFor(() => expect(paths()).toHaveLength(5));
  view.rerender({ row: { ...row, bridge_connection_id: "two" }, viewer });
  await waitFor(() => expect(paths()).toHaveLength(7));
  expect(view.result.current.chatSubagents).toEqual([]);
});
