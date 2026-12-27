import { describe, expect, it } from "vitest";
import {
  groupPresets,
  isEmbeddingLaneProvider,
  isLocalOllamaProvider,
  isLocalProviderRow,
  isOllamaProviderRow,
  isOllamaRuntimeUrl,
  isOnnxProviderRow,
  looksLikeOllamaProvider,
} from "./presetUtils";

describe("isOnnxProviderRow", () => {
  it("matches the onboard ONNX placeholder key or exact name", () => {
    expect(isOnnxProviderRow({ name: "anything", api_key: "onnx" })).toBe(true);
    expect(isOnnxProviderRow({ name: "ONNX (Local)" })).toBe(true);
    expect(isOnnxProviderRow({ name: "  ONNX (Local)  " })).toBe(true);
    expect(
      isOnnxProviderRow({ name: "My ONNX Cloud Proxy", api_key: "sk-x" }),
    ).toBe(false);
  });
});

describe("isEmbeddingLaneProvider", () => {
  it("includes ONNX, purpose=embedding, and all-embedding model lists", () => {
    expect(isEmbeddingLaneProvider({ name: "ONNX (Local)" })).toBe(true);
    expect(
      isEmbeddingLaneProvider({
        name: "Embed API",
        purpose: "embedding",
        models: [],
      }),
    ).toBe(true);
    expect(
      isEmbeddingLaneProvider({
        name: "legacy-embed",
        models: [{ embedding: true }, { task: "embedding" }],
      }),
    ).toBe(true);
    expect(
      isEmbeddingLaneProvider({
        name: "mixed",
        models: [{ embedding: true }, { id: "gpt-4o" }],
      }),
    ).toBe(false);
  });
});

describe("isOllamaProviderRow", () => {
  it("matches onboard identity only — not a coincidental Ollama URL", () => {
    expect(isOllamaProviderRow({ name: "anything", api_key: "ollama" })).toBe(
      true,
    );
    expect(isOllamaProviderRow({ name: "Ollama (Local)" })).toBe(true);
    expect(isOllamaProviderRow({ name: "  ollama (local)  " })).toBe(true);
    expect(
      isOllamaProviderRow({
        name: "home-ollama",
        api_key: "sk-x",
        base_url: "http://127.0.0.1:11434",
      }),
    ).toBe(false);
    expect(
      isOllamaProviderRow({
        name: "docker-ollama",
        api_key: "sk-x",
        base_url: "http://ollama:11434",
      }),
    ).toBe(false);
  });

  it("does not treat custom local OpenAI-compat providers as onboard Ollama", () => {
    expect(
      isOllamaProviderRow({
        name: "my-local-llm",
        api_key: "sk-local",
        base_url: "http://127.0.0.1:8000/v1",
      }),
    ).toBe(false);
    expect(
      isLocalProviderRow({
        name: "lm-studio",
        api_key: "lm-studio",
        base_url: "http://localhost:1234/v1",
      }),
    ).toBe(false);
    expect(
      isLocalProviderRow({
        name: "company-ollama",
        api_key: "sk-x",
        base_url: "http://192.168.1.10:11434",
      }),
    ).toBe(false);
  });
});

describe("looksLikeOllamaProvider", () => {
  it("keeps URL hints for the Ollama management UI", () => {
    expect(isOllamaRuntimeUrl("http://127.0.0.1:11434")).toBe(true);
    expect(isOllamaRuntimeUrl("http://ollama")).toBe(true);
    expect(isOllamaRuntimeUrl("http://host/qwen11434")).toBe(false);
    expect(isOllamaRuntimeUrl("https://ollama.com/v1")).toBe(false);
    expect(
      looksLikeOllamaProvider({
        name: "company-ollama",
        api_key: "sk-x",
        base_url: "http://192.168.1.10:11434",
      }),
    ).toBe(true);
    expect(
      looksLikeOllamaProvider({
        name: "my-local-llm",
        api_key: "sk-local",
        base_url: "http://127.0.0.1:8000/v1",
      }),
    ).toBe(false);
  });
});

describe("isLocalOllamaProvider", () => {
  it("matches local and sidecar Ollama hosts only", () => {
    expect(
      isLocalOllamaProvider({
        name: "Ollama (Local)",
        api_key: "ollama",
        base_url: "",
      }),
    ).toBe(true);
    expect(
      isLocalOllamaProvider({
        name: "Ollama (Local)",
        api_key: "ollama",
        base_url: "http://127.0.0.1:11434/v1",
      }),
    ).toBe(true);
    expect(
      isLocalOllamaProvider({
        name: "local-ollama",
        base_url: "http://localhost:11434/v1",
      }),
    ).toBe(true);
    expect(
      isLocalOllamaProvider({
        name: "ipv6-ollama",
        base_url: "http://[::1]:11434/v1",
      }),
    ).toBe(true);
    expect(
      isLocalOllamaProvider({
        name: "docker-ollama",
        base_url: "http://ollama:11434/v1",
      }),
    ).toBe(true);
    expect(
      isLocalOllamaProvider({
        name: "company-ollama",
        api_key: "sk-x",
        base_url: "http://192.168.1.10:11434/v1",
      }),
    ).toBe(false);
    expect(
      isLocalOllamaProvider({
        name: "Ollama (Local)",
        api_key: "ollama",
        base_url: "http://192.168.1.10:11434/v1",
      }),
    ).toBe(false);
    expect(
      isLocalOllamaProvider({
        name: "anything",
        api_key: "ollama",
        base_url: "https://ollama.example.com:11434/v1",
      }),
    ).toBe(false);
    expect(
      isLocalOllamaProvider({
        name: "ONNX (Local)",
        api_key: "onnx",
        base_url: "",
      }),
    ).toBe(false);
    expect(
      isLocalOllamaProvider({
        name: "my-local-llm",
        api_key: "sk-local",
        base_url: "http://127.0.0.1:8000/v1",
      }),
    ).toBe(false);
  });
});

describe("groupPresets", () => {
  it("groups iflytek as a brand group even with a single variant", () => {
    const result = groupPresets([
      {
        id: "iflytek-astron-token-plan",
        name: "iFlytek Astron Token Plan",
        provider_group: "iflytek",
        provider_group_name: "iFlytek Astron",
        provider_variant: "token_plan",
        protocol: "openai",
        base_url: "https://maas-token-api.cn-huabei-1.xf-yun.com/v2",
        models: [],
      },
    ]);
    expect(result.grouped).toHaveLength(1);
    expect(result.grouped[0].groupKey).toBe("iflytek");
    expect(result.grouped[0].groupName).toBe("iFlytek Astron");
    expect(result.ungrouped).toHaveLength(0);
  });
});
