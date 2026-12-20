import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "@octop/ui";
import { beforeEach, expect, it, vi } from "vitest";
import { request } from "@/api/request";
import type { ProviderPreset, ProviderRow } from "../../useProviders";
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

function renderCard(
  preset: ProviderPreset,
  catalog = true,
  provider: ProviderRow | null = null,
) {
  const onSaved = vi.fn();
  render(
    <App>
      <LocalServiceCard
        catalog={catalog}
        preset={preset}
        provider={provider}
        onSaved={onSaved}
        isHover={false}
        onMouseEnter={vi.fn()}
        onMouseLeave={vi.fn()}
      />
    </App>,
  );
  return onSaved;
}

beforeEach(() => {
  vi.mocked(request).mockReset();
});

it.each([true, false])(
  "omits the ONNX service switch (catalog=%s)",
  async (catalog) => {
    vi.mocked(request).mockResolvedValue({
      enabled: true,
      ready: true,
      deps_available: true,
      presets: [],
    });
    renderCard(onnxPreset, catalog);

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
  },
);

it.each([true, false])(
  "keeps the Ollama service switch (catalog=%s)",
  async (catalog) => {
    vi.mocked(request).mockResolvedValue({ enabled: true, running: true });
    renderCard(ollamaPreset, catalog);

    await waitFor(() => {
      expect(screen.getByRole("switch")).toBeChecked();
    });
    expect(request).toHaveBeenCalledWith("/ollama-models/service");
  },
);

it("refreshes the ONNX dependency hint after download and saves only the provider model", async () => {
  const model = { ...onnxPreset.models[0], enabled: false, embedding: true };
  let downloaded = false;
  vi.mocked(request).mockImplementation(async (path) => {
    switch (path) {
      case "/onnx-models/status":
        return {
          enabled: false,
          deps_available: downloaded,
          local_models: downloaded ? [model.id] : [],
        };
      case "/onnx-models/catalog":
        return [model];
      case `/onnx-models/models/${encodeURIComponent(model.id)}/meta`:
        return { size_gb: 0.5 };
      case "/onnx-models/download":
        return { status: "downloading", model_name: model.id };
      case "/onnx-models/download-status":
        downloaded = true;
        return { status: "done", model_name: model.id, progress: 1 };
      case "/admin/providers/10":
        return {};
      default:
        throw new Error(`Unexpected request to ${path}`);
    }
  });
  const onSaved = renderCard(onnxPreset, true, {
    id: 10,
    name: onnxPreset.name,
    kind: onnxPreset.protocol,
    base_url: null,
    api_key: "onnx",
    enabled: false,
    purpose: "embedding",
    note: null,
    models: [model],
  });

  fireEvent.click(await screen.findByText("models.onnxDepsPending"));
  fireEvent.click(await screen.findByTitle("models.localDownloadModel"));
  fireEvent.click(await screen.findByText("models.localDownloadModel"));

  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(screen.queryByText("models.onnxDepsPending")).toBeNull();
  const writes = vi
    .mocked(request)
    .mock.calls.filter(([, options]) => options?.method);
  expect(writes.map(([path, options]) => [path, options?.method])).toEqual([
    ["/onnx-models/download", "POST"],
    ["/admin/providers/10", "PATCH"],
  ]);
  expect(JSON.parse(writes[1][1]!.body as string)).toEqual({
    model: model.id,
    models: [{ ...model, enabled: true }],
  });
});
