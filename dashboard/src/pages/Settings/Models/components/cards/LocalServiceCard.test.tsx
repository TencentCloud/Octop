import { render, screen, waitFor } from "@testing-library/react";
import { App } from "antd";
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "@/api/request";
import type { ProviderPreset } from "../../useProviders";
import { LocalServiceCard } from "./LocalServiceCard";

vi.mock("@/api/request", () => ({ request: vi.fn() }));

const onnxPreset: ProviderPreset = {
  id: "onnx",
  name: "ONNX (Local)",
  base_url: "",
  protocol: "openai",
  api_key_prefix: "",
  models: [{ id: "BAAI/bge-small-zh-v1.5", name: "bge-small-zh" }],
};

const ollamaPreset: ProviderPreset = {
  id: "ollama",
  name: "Ollama (Local)",
  base_url: "http://127.0.0.1:11434",
  protocol: "openai",
  api_key_prefix: "",
  models: [],
};

function renderCard(preset: ProviderPreset) {
  render(
    <App>
      <LocalServiceCard
        catalog
        preset={preset}
        provider={null}
        onSaved={vi.fn()}
        isHover={false}
        onMouseEnter={vi.fn()}
        onMouseLeave={vi.fn()}
      />
    </App>,
  );
}

beforeEach(() => {
  vi.mocked(request).mockReset();
});

it("does not offer an ONNX service switch", async () => {
  vi.mocked(request).mockResolvedValue({
    enabled: true,
    ready: true,
    deps_available: true,
    presets: [],
  });
  renderCard(onnxPreset);

  expect(screen.getByText("ONNX (Local)")).toBeInTheDocument();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByText("models.localServiceOn")).toBeNull();
  expect(screen.queryByText("models.localServiceOff")).toBeNull();
  expect(screen.queryByText("models.localServiceRunning")).toBeNull();

  await waitFor(() => {
    expect(request).toHaveBeenCalledWith("/onnx-models/status");
  });
  expect(
    vi
      .mocked(request)
      .mock.calls.some((call) =>
        String(call[0]).includes("/onnx-models/config"),
      ),
  ).toBe(false);
});

it("keeps the Ollama service switch", async () => {
  vi.mocked(request).mockResolvedValue({ enabled: false, running: false });
  renderCard(ollamaPreset);

  expect(screen.getByRole("switch")).toBeInTheDocument();
  await waitFor(() => {
    expect(request).toHaveBeenCalledWith("/ollama-models/service");
  });
});
