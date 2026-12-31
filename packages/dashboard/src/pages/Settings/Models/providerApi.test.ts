import { describe, expect, it, vi } from "vitest";
import { request } from "../../../api/request";
import { testProviderDraft } from "./providerApi";

vi.mock("../../../api/request", () => ({ request: vi.fn() }));

describe("testProviderDraft", () => {
  it("forwards an explicit rerank selection before the provider is saved", async () => {
    await testProviderDraft({
      name: "Xinference",
      kind: "openai",
      model_id: "cross-encoder",
      rerank: true,
    });
    const [url, init] = vi.mocked(request).mock.calls.at(-1)!;
    expect(url).toBe("/admin/providers/test-draft");
    expect(JSON.parse(init?.body as string)).toMatchObject({
      model_id: "cross-encoder",
      rerank: true,
      embedding: false,
    });
  });
});
