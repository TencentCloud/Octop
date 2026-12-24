import { beforeEach, describe, expect, it, vi } from "vitest";

const { request, requestUpload, getAuthToken } = vi.hoisted(() => ({
  request: vi.fn(),
  requestUpload: vi.fn(),
  getAuthToken: vi.fn(() => ""),
}));

vi.mock("../request", () => ({
  request,
  requestUpload,
  getAuthToken,
}));

import { themesApi } from "./themes";

beforeEach(() => {
  request.mockClear();
  requestUpload.mockClear();
});

describe("themesApi.upload", () => {
  it("posts the zip through requestUpload with a file field", () => {
    const file = new File(["zip"], "theme.zip", { type: "application/zip" });

    themesApi.upload(file);

    expect(request).not.toHaveBeenCalled();
    expect(requestUpload).toHaveBeenCalledOnce();
    const [path, body] = requestUpload.mock.calls[0] as [string, FormData];
    expect(path).toBe("/admin/themes/upload");
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("file")).toBe(file);
  });
});
