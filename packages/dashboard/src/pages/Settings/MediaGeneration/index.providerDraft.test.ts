import { describe, expect, it } from "vitest";

import {
  buildProviderDraft,
  providerRequiresApiKey,
  trimmedFormString,
  validateMediaBaseUrl,
  type MediaProviderDraft,
} from "./index";
import { draftSettings, normalizeProviderPreset } from "./mediaProviderDraft";
import type {
  MediaGenerationSettings,
  MediaProviderPreset,
} from "@/api/modules/mediaGeneration";

function provider(
  overrides: Partial<MediaProviderDraft> = {},
): MediaProviderDraft {
  return {
    id: "volcengine-default",
    provider: "volcengine",
    display_name: "Volcengine",
    enabled: true,
    base_url: "https://ark.example.test/api/v3",
    image_enabled: true,
    video_enabled: true,
    three_d_enabled: false,
    image_model: "doubao-seedream-3-0-t2i",
    video_model: "doubao-seedance-1-0-pro",
    three_d_model: "",
    api_key_set: false,
    configured: false,
    api_key: "",
    ...overrides,
  };
}

describe("trimmedFormString", () => {
  it("trims a string the form supplied", () => {
    expect(trimmedFormString("  seedream  ")).toBe("seedream");
  });

  it("returns an empty string for anything the form did not supply", () => {
    expect(trimmedFormString(undefined)).toBe("");
    expect(trimmedFormString(null)).toBe("");
    expect(trimmedFormString(120)).toBe("");
    expect(trimmedFormString({ value: "x" })).toBe("");
  });
});

describe("buildProviderDraft", () => {
  it("keeps the configured model when its input is unmounted", () => {
    // "启用生图工具"/"启用生视频工具" switched off: the model Form.Items
    // unmount, so `validateFields()` does not return them. The preserved store
    // value must still reach the draft — this is the shape that used to throw
    // on `values.image_model.trim()` and leave every modal button inert.
    const validated = {
      provider: "volcengine" as const,
      display_name: "Volcengine",
      base_url: "https://ark.example.test/api/v3",
      api_key: "",
      image_enabled: false,
      video_enabled: false,
    };
    const stored = {
      ...validated,
      image_model: "doubao-seedream-3-0-t2i",
      video_model: "doubao-seedance-1-0-pro",
    };

    const draft = buildProviderDraft(provider(), validated, stored);

    expect(draft.image_model).toBe("doubao-seedream-3-0-t2i");
    expect(draft.video_model).toBe("doubao-seedance-1-0-pro");
    expect(draft.image_enabled).toBe(false);
    expect(draft.video_enabled).toBe(false);
  });

  it("prefers a mounted model input over the preserved value", () => {
    const validated = {
      display_name: "Volcengine",
      base_url: "https://ark.example.test/api/v3",
      api_key: "  sk-live  ",
      image_enabled: true,
      video_enabled: true,
      image_model: "  doubao-seedream-4-0  ",
      video_model: "doubao-seedance-1-0-pro",
    };

    const draft = buildProviderDraft(provider(), validated, {
      ...validated,
      image_model: "stale",
    });

    expect(draft.image_model).toBe("doubao-seedream-4-0");
    expect(draft.api_key).toBe("sk-live");
  });

  it("falls back to an empty model when neither source has one", () => {
    // The exact pre-fix crash: neither `validateFields()` nor the store knows
    // the field, and `.trim()` on `undefined` threw inside a `catch {}` that
    // returned null, so the modal looked unresponsive.
    const validated = {
      display_name: "Volcengine",
      base_url: "https://ark.example.test/api/v3",
      api_key: "",
      image_enabled: false,
      video_enabled: false,
    };

    const draft = buildProviderDraft(
      provider({ image_model: "", video_model: "" }),
      validated,
      validated,
    );

    expect(draft.image_model).toBe("");
    expect(draft.video_model).toBe("");
    expect(draft.display_name).toBe("Volcengine");
  });

  it("keeps the configured 3D model when its tool switch is off", () => {
    const validated = {
      provider: "tencent-tokenhub" as const,
      display_name: "Tencent Cloud TokenHub",
      base_url: "https://tokenhub.tencentmaas.com/v1",
      api_key: "",
      image_enabled: true,
      video_enabled: true,
      three_d_enabled: false,
      image_model: "hy-image-v3.5-preview",
      video_model: "hy-video-v1.5",
    };
    const stored = {
      ...validated,
      three_d_model: "hy-3d-3.6",
    };

    const draft = buildProviderDraft(
      provider({
        id: "tencent-tokenhub-default",
        provider: "tencent-tokenhub",
        three_d_enabled: true,
        three_d_model: "hy-3d-3.6",
      }),
      validated,
      stored,
    );

    expect(draft.three_d_enabled).toBe(false);
    expect(draft.three_d_model).toBe("hy-3d-3.6");
  });

  it("keeps the provider identity that is not part of the form", () => {
    const draft = buildProviderDraft(
      provider({ id: "openai-default", provider: "openai", enabled: false }),
      { display_name: "OpenAI" },
      {},
    );

    expect(draft.id).toBe("openai-default");
    expect(draft.provider).toBe("openai");
    expect(draft.enabled).toBe(false);
  });

  it("allows openai-compatible providers to omit an API key while cloud providers require one", () => {
    expect(providerRequiresApiKey("openai-compatible")).toBe(false);
    expect(providerRequiresApiKey("volcengine")).toBe(true);
    expect(
      providerRequiresApiKey("openai-compatible", {
        provider: "openai-compatible",
        display_name: "OpenAI Compatible",
        base_url: "https://api.openai.com/v1",
        image_models: ["gpt-image-1"],
        video_models: [],
        three_d_models: [],
        requires_api_key: false,
        allow_http: true,
      }),
    ).toBe(false);
  });

  it("validates base URLs according to allowHttp while allowing single-label hosts", () => {
    expect(validateMediaBaseUrl("http://vllm-omni:8000/v1", true)).toBe(true);
    expect(validateMediaBaseUrl("http://localhost:8000/v1", true)).toBe(true);
    expect(validateMediaBaseUrl("http://127.0.0.1:8000/v1", true)).toBe(true);
    expect(validateMediaBaseUrl("https://api.openai.com/v1", false)).toBe(true);
    expect(validateMediaBaseUrl("http://127.0.0.1:8000/v1", false)).toBe(false);
    expect(validateMediaBaseUrl("ftp://example.com/v1", true)).toBe(false);
    expect(validateMediaBaseUrl("not a url", true)).toBe(false);
  });

  it("preserves clear_api_key when api_key is blank and ignores it when a new key is entered", () => {
    const base = provider({
      id: "compat-default",
      provider: "openai-compatible",
      api_key_set: true,
    });
    const cleared = buildProviderDraft(
      base,
      {
        display_name: "Compat",
        base_url: "http://127.0.0.1:8000/v1",
        api_key: "",
      },
      { clear_api_key: true },
    );
    expect(cleared.clear_api_key).toBe(true);

    const replaced = buildProviderDraft(
      base,
      {
        display_name: "Compat",
        base_url: "https://api.openai.com/v1",
        api_key: "sk-new-key",
      },
      { clear_api_key: true },
    );
    expect(replaced.clear_api_key).toBe(false);
    expect(replaced.api_key).toBe("sk-new-key");
  });

  it("reads enabled flags from stored values when validating a subset of fields", () => {
    const draft = buildProviderDraft(
      provider({ image_enabled: true, video_enabled: true }),
      {
        display_name: "Compat",
        base_url: "http://127.0.0.1:8000/v1",
        api_key: "",
      },
      {
        image_enabled: false,
        video_enabled: true,
        video_model: "wan2.2-t2v",
      },
    );

    expect(draft.image_enabled).toBe(false);
    expect(draft.video_enabled).toBe(true);
    expect(draft.video_model).toBe("wan2.2-t2v");
  });
});

describe("normalizeProviderPreset", () => {
  it("defaults missing model arrays from legacy server responses", () => {
    const legacyPreset = {
      provider: "volcengine",
      display_name: "Volcengine",
      base_url: "https://ark.example.test/api/v3",
      image_models: ["doubao-seedream-3-0-t2i"],
      video_models: ["doubao-seedance-1-0-pro"],
    } as unknown as MediaProviderPreset;

    expect(normalizeProviderPreset(legacyPreset)).toEqual({
      ...legacyPreset,
      three_d_models: [],
    });
  });

  it("handles presets where all model arrays are missing", () => {
    const partialPreset = {
      provider: "minimax",
      display_name: "MiniMax",
      base_url: "https://api.minimaxi.com/v1",
    } as unknown as MediaProviderPreset;

    expect(normalizeProviderPreset(partialPreset)).toEqual({
      ...partialPreset,
      image_models: [],
      video_models: [],
      three_d_models: [],
    });
  });
});

describe("draftSettings", () => {
  it("normalizes legacy settings missing 3D fields", () => {
    const legacySettings = {
      enabled: true,
      providers: [
        {
          id: "volcengine-default",
          provider: "volcengine",
          display_name: "Volcengine",
          enabled: true,
          base_url: "https://ark.example.test/api/v3",
          image_enabled: true,
          video_enabled: true,
          image_model: "doubao-seedream-3-0-t2i",
          video_model: "doubao-seedance-1-0-pro",
          api_key_set: true,
          configured: true,
        },
      ],
      default_image_provider: "volcengine-default",
      default_video_provider: "volcengine-default",
      configured: true,
    } as unknown as MediaGenerationSettings;

    const draft = draftSettings(legacySettings);

    expect(draft.default_three_d_provider).toBeNull();
    expect(draft.providers[0].three_d_enabled).toBe(false);
    expect(draft.providers[0].three_d_model).toBe("");
    expect(draft.providers[0].api_key).toBe("");
  });
});
