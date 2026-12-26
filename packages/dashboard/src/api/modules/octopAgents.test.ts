import { expect, it, vi } from "vitest";
import { request } from "../request";
import { octopAgentsApi } from "./octopAgents";

vi.mock("../request", () => ({ request: vi.fn() }));

it("skips per-agent bootstrap checks for both viewer and admin lists", async () => {
  await octopAgentsApi.list();
  await octopAgentsApi.list("all");
  expect(vi.mocked(request).mock.calls.map(([path]) => path)).toEqual([
    "/agents?include_bootstrap=false",
    "/agents?scope=all&include_bootstrap=false",
  ]);
});
