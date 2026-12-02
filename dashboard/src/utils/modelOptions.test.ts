import { describe, expect, it } from "vitest";
import {
  modelNameLabel,
  modelOptionValue,
  modelRefLabel,
  readAllowedModelRefs,
} from "./modelOptions";

describe("modelRefLabel", () => {
  it("uses the picker label so two vendors of the same model stay distinct", () => {
    const models = [
      { provider_name: "Huawei", model: "deepseek-v3", name: "DeepSeek V3" },
      { provider_name: "Tencent", model: "deepseek-v3", name: "DeepSeek V3" },
    ];
    expect(modelRefLabel("Huawei/deepseek-v3", models)).toBe(
      "Huawei / DeepSeek V3",
    );
    expect(modelRefLabel("Tencent/deepseek-v3", models)).toBe(
      "Tencent / DeepSeek V3",
    );
  });

  it("prefers provider_display_name for display while preserving provider_name in option values", () => {
    const models = [
      {
        provider_name: "openai-prod",
        provider_display_name: "Corporate OpenAI",
        model: "gpt-4o",
        name: "GPT-4o",
      },
    ];
    expect(modelOptionValue(models[0])).toBe("openai-prod/gpt-4o");
    expect(modelRefLabel("openai-prod/gpt-4o", models)).toBe(
      "Corporate OpenAI / GPT-4o",
    );
  });

  it("keeps the provider when the catalog entry is missing", () => {
    expect(modelRefLabel("Huawei/deepseek-v3")).toBe("Huawei / deepseek-v3");
  });
});

describe("modelNameLabel", () => {
  it("drops the provider for the composer chip", () => {
    const models = [
      { provider_name: "Huawei", model: "deepseek-v3", name: "DeepSeek V3" },
    ];
    expect(modelNameLabel("Huawei/deepseek-v3", models)).toBe("DeepSeek V3");
    expect(modelNameLabel("Huawei/deepseek-v3")).toBe("deepseek-v3");
  });
});

describe("readAllowedModelRefs", () => {
  it("trims refs, drops invalid entries, and deduplicates", () => {
    expect(
      readAllowedModelRefs({
        models: ["openai/gpt-4o", " openai/gpt-4o ", "", "bad", 3],
      }),
    ).toEqual(["openai/gpt-4o"]);
  });

  it("returns an empty list for missing or malformed config", () => {
    expect(readAllowedModelRefs(undefined)).toEqual([]);
    expect(readAllowedModelRefs({ models: "openai/gpt-4o" })).toEqual([]);
  });
});
