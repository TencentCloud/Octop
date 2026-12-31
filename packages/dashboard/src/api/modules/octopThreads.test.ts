import { beforeEach, expect, it, vi } from "vitest";
import { octopThreadsApi } from "./octopThreads";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../request", () => ({ request }));

beforeEach(() => {
  request.mockReset();
});

it.each(["local", "bridge:peer:expert"])(
  "keeps session rebinding for %s",
  async (agent) => {
    const result = { session_key: "session", thread_id: "thread" };
    request.mockResolvedValue(result);
    expect(await octopThreadsApi.rebind(agent, "thread")).toEqual(result);
    expect(request).toHaveBeenCalledWith(
      `/agents/${encodeURIComponent(agent)}/session`,
      { method: "PATCH", body: JSON.stringify({ thread_id: "thread" }) },
    );
  },
);
