import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "@octop/ui";

import type {
  MediaGenerationSettings,
  MediaProviderPreset,
} from "@/api/modules/mediaGeneration";

vi.mock("@/utils/message", () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("@/api/modules/mediaGeneration", () => ({
  mediaGenerationApi: {
    get: vi.fn(),
    getPresets: vi.fn(),
    save: vi.fn(),
    test: vi.fn(),
    fetchModels: vi.fn(),
  },
}));

import { mediaGenerationApi } from "@/api/modules/mediaGeneration";
import { message } from "@/utils/message";
import { MediaGenerationSettingsPanel } from "./index";
import { MediaProviderCards } from "./MediaProviderCards";

const api = vi.mocked(mediaGenerationApi, true);
const mockedMessage = vi.mocked(message, true);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("<MediaGenerationSettingsPanel />", () => {
  it("renders legacy presets and settings missing three_d fields without crashing", async () => {
    const legacySettings = {
      enabled: false,
      providers: [],
      default_image_provider: null,
      default_video_provider: null,
      configured: false,
    } as unknown as MediaGenerationSettings;
    const legacyPresets = [
      {
        provider: "volcengine",
        display_name: "Volcengine",
        base_url: "https://ark.cn-beijing.volces.com/api/v3",
        image_models: ["doubao-seedream-3-0-t2i"],
        video_models: ["doubao-seedance-1-0-pro"],
      },
      {
        provider: "dashscope",
        display_name: "DashScope",
        base_url: "https://dashscope.aliyuncs.com/api/v1",
        image_models: ["wan2.2-t2i-flash"],
        video_models: ["wan2.2-t2v-plus"],
      },
    ] as unknown as MediaProviderPreset[];

    api.get.mockResolvedValue(legacySettings);
    api.getPresets.mockResolvedValue(legacyPresets);

    render(
      <App>
        <MediaGenerationSettingsPanel />
      </App>,
    );

    expect(await screen.findByText("Volcengine")).toBeInTheDocument();
    expect(screen.getByText("DashScope")).toBeInTheDocument();
    expect(screen.getByText("doubao-seedream-3-0-t2i")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Volcengine"));
    expect(
      await screen.findByDisplayValue(
        "https://ark.cn-beijing.volces.com/api/v3",
      ),
    ).toBeInTheDocument();
  });

  it("still renders 3D model info when three_d_models is present and tolerates missing three_d_models on fetchModels", async () => {
    api.get.mockResolvedValue({
      enabled: true,
      providers: [],
      default_image_provider: null,
      default_video_provider: null,
      default_three_d_provider: null,
      configured: false,
    });
    api.getPresets.mockResolvedValue([
      {
        provider: "tencent-tokenhub",
        display_name: "Tencent Cloud TokenHub",
        base_url: "https://tokenhub.tencentmaas.com/v1",
        image_models: ["hy-image-v3.5-preview"],
        video_models: ["hy-video-v1.5"],
        three_d_models: ["hy-3d-3.6"],
      },
    ]);
    api.fetchModels.mockResolvedValue({
      ok: true,
      image_models: ["hy-image-v3.5-preview"],
      video_models: ["hy-video-v1.5"],
      total_remote: 2,
    } as unknown as Awaited<ReturnType<typeof mediaGenerationApi.fetchModels>>);

    render(
      <App>
        <MediaGenerationSettingsPanel />
      </App>,
    );

    expect(
      await screen.findByText("Tencent Cloud TokenHub"),
    ).toBeInTheDocument();
    expect(screen.getByText("hy-3d-3.6")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Tencent Cloud TokenHub"));
    const apiKeyInput = await screen.findByPlaceholderText(
      "mediaGeneration.apiKeyPlaceholder",
    );
    fireEvent.change(apiKeyInput, { target: { value: "sk-test" } });
    fireEvent.click(screen.getByText("mediaGeneration.fetchModels"));

    await waitFor(() => {
      expect(api.fetchModels).toHaveBeenCalledOnce();
      expect(mockedMessage.success).toHaveBeenCalledWith(
        "mediaGeneration.fetchModelsSuccessNo3d",
      );
    });
  });
});

describe("<MediaProviderCards />", () => {
  it("guards unconfigured presets missing three_d_models directly", () => {
    const legacyPreset = {
      provider: "volcengine",
      display_name: "Volcengine",
      base_url: "https://ark.cn-beijing.volces.com/api/v3",
      image_models: ["doubao-seedream-3-0-t2i"],
      video_models: ["doubao-seedance-1-0-pro"],
    } as unknown as MediaProviderPreset;

    render(
      <MediaProviderCards
        config={{
          enabled: false,
          providers: [],
          default_image_provider: null,
          default_video_provider: null,
          default_three_d_provider: null,
          configured: false,
        }}
        presetMap={new Map([[legacyPreset.provider, legacyPreset]])}
        presetDisplayName={(preset) => preset.display_name}
        unconfiguredPresets={[legacyPreset]}
        saving={false}
        testing={null}
        openCreateModal={vi.fn()}
        openProviderModal={vi.fn()}
        handleToggleProvider={vi.fn()}
        handleDeleteProvider={vi.fn()}
        handleTest={vi.fn()}
      />,
    );

    expect(screen.getByText("Volcengine")).toBeInTheDocument();
    expect(screen.getByText("doubao-seedream-3-0-t2i")).toBeInTheDocument();
  });
});
