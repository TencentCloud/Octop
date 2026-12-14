import { beforeEach, describe, expect, it, vi } from "vitest";

const { request, requestUpload } = vi.hoisted(() => ({
  request: vi.fn(),
  requestUpload: vi.fn(),
}));

vi.mock("../request", () => ({
  request,
  requestUpload,
  getAuthToken: () => "",
}));

import { themesApi } from "./themes";

beforeEach(() => {
  request.mockClear();
  requestUpload.mockClear();
});

describe("themesApi.upload", () => {
  it("posts the ZIP as multipart form data", () => {
    const file = new File(["zip"], "theme.zip", { type: "application/zip" });

    themesApi.upload(file);

    // request() sends a JSON Content-Type, which drops the file (HTTP 422).
    expect(request).not.toHaveBeenCalled();
    expect(requestUpload).toHaveBeenCalledOnce();
    const [path, body] = requestUpload.mock.calls[0];
    expect(path).toBe("/admin/themes/upload");
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get("file")).toBe(file);
  });
});
