import { act, render, waitFor } from "@testing-library/react";
import { App } from "@octop/ui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderConfigModal } from "./ProviderConfigModal";

const request = vi.fn();
vi.mock("../../providerApi", () => ({
  fetchProviderModels: vi.fn(),
  testProviderDraft: vi.fn(),
}));
vi.mock("@/api/request", () => ({
  request: (...args: unknown[]) => request(...args),
}));

beforeEach(() => {
  vi.clearAllMocks();
  request.mockResolvedValue([]);
});

async function flushEffects() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("ProviderConfigModal Ollama locality", () => {
  it("does not query local /ollama-models for remote Ollama servers", async () => {
    render(
      <App>
        <ProviderConfigModal
          provider={{
            id: 2,
            name: "company-ollama",
            kind: "openai",
            base_url: "http://192.168.1.10:11434/v1",
            api_key: "sk-remote",
            note: null,
            enabled: true,
            models: [{ id: "qwen3:8b", name: "qwen3:8b", enabled: true }],
          }}
          open
          apiPrefix="/admin/providers"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </App>,
    );

    await flushEffects();
    expect(request).not.toHaveBeenCalledWith("/ollama-models");
    expect(request).not.toHaveBeenCalledWith("/ollama-models/download-status");
  });

  it("does not query local /ollama-models when preset Ollama points to a remote host", async () => {
    render(
      <App>
        <ProviderConfigModal
          provider={{
            id: 3,
            name: "Ollama (Local)",
            kind: "openai",
            base_url: "http://192.168.1.10:11434/v1",
            api_key: "ollama",
            note: null,
            enabled: true,
            models: [{ id: "qwen3:8b", name: "qwen3:8b", enabled: true }],
          }}
          open
          apiPrefix="/admin/providers"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </App>,
    );

    await flushEffects();
    expect(request).not.toHaveBeenCalledWith("/ollama-models");
    expect(request).not.toHaveBeenCalledWith("/ollama-models/download-status");
  });

  it("queries local /ollama-models for localhost Ollama providers", async () => {
    render(
      <App>
        <ProviderConfigModal
          provider={{
            id: 4,
            name: "Ollama (Local)",
            kind: "openai",
            base_url: "http://127.0.0.1:11434/v1",
            api_key: "ollama",
            note: null,
            enabled: true,
            models: [{ id: "qwen3:8b", name: "qwen3:8b", enabled: true }],
          }}
          open
          apiPrefix="/admin/providers"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </App>,
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith("/ollama-models");
    });
  });
});
