import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { ResolvedModel } from "@/api/types";
import ChatInputActionsRow from "./ChatInputActionsRow";

// `isSttAvailable()` runs at module load, so the browser APIs it probes must
// exist before this module graph is imported.
vi.hoisted(() => {
  vi.stubGlobal("MediaRecorder", class {});
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: () => Promise.resolve() },
    configurable: true,
  });
  return true;
});

vi.mock("./ContextWindowRing", () => ({
  default: () => <div data-testid="context-window-ring" />,
}));

const preferenceMocks = vi.hoisted(() => ({
  get: vi.fn().mockResolvedValue({
    preferred_model: null,
    locale: "en",
    remote_browser_bookmarks: [],
    model_reasoning: {},
  }),
  patch: vi.fn(),
}));

vi.mock("@/api/modules/preferences", () => ({
  preferencesApi: preferenceMocks,
}));

const models: ResolvedModel[] = [
  {
    provider_id: 1,
    provider_name: "Provider",
    provider_kind: "openai",
    model: "compact-model",
    name: "Compact Model",
    context_window: 128_000,
  },
];

const baseProps = {
  isMobile: false,
  isStreaming: false,
  canSend: false,
  text: "",
  polishing: false,
  uploading: false,
  recording: false,
  transcribing: false,
  availableModels: models,
  onModelChange: vi.fn(),
  onConversationModeChange: vi.fn(),
  onHitlPolicyChange: vi.fn(),
  slashPickerGroups: null,
  slashMenuItems: [],
  onSlashShortcutSelect: vi.fn(),
  onFileSelect: vi.fn(),
  onFolderSelect: vi.fn(),
  onNewChat: vi.fn(),
  onPolish: vi.fn(),
  onToggleVoice: vi.fn(),
  onCancel: vi.fn(),
  onSubmit: vi.fn(),
};

describe("ChatInputActionsRow plus menu", () => {
  it("hides preferred star buttons while keeping preferred hint on Auto", async () => {
    preferenceMocks.get.mockResolvedValue({
      preferred_model: "Provider/compact-model",
      locale: "en",
      remote_browser_bookmarks: [],
      model_reasoning: {},
    });

    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText("Model"));
    expect(
      await screen.findByText("chat.modelAutoPreferredHint"),
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText("models.setAsPreferred"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("models.clearPreferred"),
    ).not.toBeInTheDocument();
  });

  it("keeps approval, shortcuts, and attachments on the toolbar", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("composer-plus")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Model")).toBeInTheDocument();
    expect(
      screen.getByLabelText("chat.conversationMode.picker"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("hitl-policy-picker")).toBeInTheDocument();
    expect(screen.getByLabelText("快捷指令")).toBeInTheDocument();
    expect(screen.getByLabelText("Upload")).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Folder" })).toBeNull();
    expect(
      screen.queryByTestId("conversation-mode-picker"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("conversation-mode-hint"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("context-window-ring")).toBeInTheDocument();
  });

  it("hides context usage for a managed expert", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} managed />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("context-window-ring")).not.toBeInTheDocument();
    expect(screen.getByTestId("managed-approval-picker")).toBeInTheDocument();
    expect(screen.queryByTestId("hitl-policy-picker")).not.toBeInTheDocument();
  });

  it("keeps approval when the managed agent has no unattended mode", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          managed
          sessionMode="build"
          onSessionModeChange={() => undefined}
          sessionModes={[
            {
              id: "build",
              name_zh: "构建",
              name_en: "Build",
              hint_zh: "",
              hint_en: "",
            },
            {
              id: "plan",
              name_zh: "规划",
              name_en: "Plan",
              hint_zh: "",
              hint_en: "",
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("managed-approval-picker")).toBeInTheDocument();
    expect(
      screen.getByLabelText("chat.conversationMode.picker"),
    ).toBeInTheDocument();
  });

  it("hides approval when a session mode already skips it", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          managed
          sessionMode="default"
          onSessionModeChange={() => undefined}
          sessionModes={[
            {
              id: "default",
              name_zh: "默认",
              name_en: "Default",
              hint_zh: "",
              hint_en: "",
            },
            {
              id: "bypassPermissions",
              name_zh: "YOLO",
              name_en: "YOLO",
              hint_zh: "",
              hint_en: "",
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(
      screen.queryByTestId("managed-approval-picker"),
    ).not.toBeInTheDocument();
  });

  it("keeps connector and knowledge pickers for a managed expert", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          managed
          availableConnectors={[
            { mcp_server_name: "notes", label: "Notes", kind: "custom" },
          ]}
          selectedConnectors={[]}
          onConnectorsChange={() => undefined}
          availableKnowledgeBases={[
            {
              id: "kb1",
              owner_user_id: 1,
              name: "手册",
              description: "",
              default_open: false,
              shared: false,
              icon_name: "book",
              embedding_model: "",
              embedding_dim: 0,
              doc_count: 0,
              max_documents: 1,
              created_at: 0,
              updated_at: 0,
            },
          ]}
          selectedKnowledgeBaseIds={[]}
          onKnowledgeBaseIdsChange={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText("connectors.chatPicker")).toBeInTheDocument();
    expect(screen.getByLabelText("chat.knowledgePicker")).toBeInTheDocument();
    expect(screen.queryByLabelText("Model")).not.toBeInTheDocument();
  });

  it("keeps the expert picker for a managed expert", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          managed
          availableExperts={[
            {
              agent_id: "other",
              name: "分析师",
              description: "",
              avatar_url: null,
              kind: "expert",
            },
          ]}
          onInsertExpertMention={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByLabelText("chat.expertPicker")).toBeInTheDocument();
  });

  it("folds shortcut, upload, and polish into the plus menu when the composer is narrow", async () => {
    const rect = {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 40,
      right: 360,
      width: 360,
      height: 40,
      toJSON: () => ({}),
    } as DOMRect;
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(rect);
    const OriginalObserver = globalThis.ResizeObserver;
    class NarrowObserver {
      private readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe() {
        this.callback(
          [{ contentRect: { width: 360, height: 40 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }

      unobserve() {}

      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", NarrowObserver);
    try {
      const onFileSelect = vi.fn();
      render(
        <MemoryRouter>
          <ChatInputActionsRow {...baseProps} onFileSelect={onFileSelect} />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.queryByLabelText("快捷指令")).not.toBeInTheDocument();
      });
      expect(screen.queryByLabelText("Upload")).not.toBeInTheDocument();
      expect(screen.getByTestId("hitl-policy-picker")).toBeInTheDocument();
      expect(
        screen.queryByTestId("conversation-mode-hint"),
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId("composer-plus"));
      expect(
        await screen.findByText("chat.polish.tooltip"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByText("Upload"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Files" }));
      expect(onFileSelect).toHaveBeenCalledTimes(1);
    } finally {
      rectSpy.mockRestore();
      vi.stubGlobal("ResizeObserver", OriginalObserver);
    }
  });

  it("starts a folder upload from the toolbar", () => {
    const onFolderSelect = vi.fn();
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} onFolderSelect={onFolderSelect} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText("Upload"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Folder" }));
    expect(onFolderSelect).toHaveBeenCalledTimes(1);
  });

  it("starts a file upload from the same menu", () => {
    const onFileSelect = vi.fn();
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} onFileSelect={onFileSelect} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByLabelText("Upload"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Files" }));
    expect(onFileSelect).toHaveBeenCalledTimes(1);
  });

  it("shows a non-interactive Ask/Plan reminder in the toolbar gap", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} conversationMode="plan" />
      </MemoryRouter>,
    );

    const hint = screen.getByTestId("conversation-mode-hint");
    expect(hint).toHaveTextContent("chat.conversationMode.planReminder");
    expect(hint.parentElement).not.toHaveAttribute("data-compact");
    expect(hint.parentElement).not.toHaveClass("flex-wrap");
    expect(
      screen.queryByTestId("conversation-mode-picker"),
    ).not.toBeInTheDocument();
  });

  it("keeps the Ask/Plan reminder on mobile without a toolbar button", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} isMobile conversationMode="ask" />
      </MemoryRouter>,
    );

    const hint = screen.getByTestId("conversation-mode-hint");
    expect(hint).toHaveTextContent("chat.conversationMode.askReminder");
    expect(hint.parentElement).toHaveAttribute("data-compact", "true");
    expect(hint.parentElement).toHaveClass("flex-wrap");
    expect(
      screen.queryByTestId("conversation-mode-picker"),
    ).not.toBeInTheDocument();
  });

  it("hides the approval picker when HITL policy cannot be changed", () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow {...baseProps} onHitlPolicyChange={undefined} />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("hitl-policy-picker")).not.toBeInTheDocument();
    expect(screen.getByLabelText("快捷指令")).toBeInTheDocument();
  });

  it("opens a flyout beside the plus menu instead of a window drawer", async () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          availableConnectors={[]}
          onConnectorsChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("composer-plus"));

    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="menu-content"]'),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.queryByTestId("composer-plus-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Model"));

    const panel = await screen.findByTestId("composer-plus-panel");
    expect(panel.getAttribute("data-slot")).toBe("menu-sub-content");
    expect(panel.querySelector(".w-90")).not.toBeNull();
    expect(panel.querySelector("img")).not.toBeNull();
    expect(document.querySelector(".octop-drawer")).toBeNull();
    expect(
      document.querySelector('[data-slot="menu-content"]'),
    ).toBeInTheDocument();
    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search models")).toBeInTheDocument();
  });

  it("filters models from the plus-menu search box", async () => {
    const extraModels: ResolvedModel[] = [
      ...models,
      {
        provider_id: 2,
        provider_name: "Other",
        provider_kind: "openai",
        model: "other-model",
        name: "Other Model",
        context_window: 128_000,
      },
    ];
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          availableModels={extraModels}
          availableConnectors={[]}
          onConnectorsChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("composer-plus"));
    fireEvent.click(await screen.findByText("Model"));
    expect(await screen.findByText("Provider")).toBeInTheDocument();
    expect(screen.getByText("Compact Model")).toBeInTheDocument();
    expect(screen.getByText("Other")).toBeInTheDocument();
    expect(screen.getByText("Other Model")).toBeInTheDocument();
    expect(
      screen.queryByText("Provider / Compact Model"),
    ).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Search models"), {
      target: { value: "compact" },
    });
    expect(screen.getByText("Provider")).toBeInTheDocument();
    expect(screen.getByText("Compact Model")).toBeInTheDocument();
    expect(screen.queryByText("Other")).not.toBeInTheDocument();
    expect(screen.queryByText("Other Model")).not.toBeInTheDocument();
  });

  it("groups models by provider and keeps trigger label concise", async () => {
    const onModelChange = vi.fn();
    const groupedModels: ResolvedModel[] = [
      {
        provider_id: 1,
        provider_name: "ds-account",
        provider_display_name: "DeepSeek 账号",
        provider_kind: "deepseek",
        model: "deepseek-v4.1-flash",
        name: "DeepSeek-V4.1-Flash",
        context_window: 128_000,
      },
      {
        provider_id: 1,
        provider_name: "ds-account",
        provider_display_name: "DeepSeek 账号",
        provider_kind: "deepseek",
        model: "deepseek-v4-pro",
        name: "DeepSeek-V4-Pro",
        context_window: 128_000,
      },
      {
        provider_id: 2,
        provider_name: "ds-api",
        provider_display_name: "DeepSeek API",
        provider_kind: "deepseek",
        model: "deepseek-v4.1-flash",
        name: "DeepSeek-V4.1-Flash",
        context_window: 128_000,
      },
    ];
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          availableModels={groupedModels}
          selectedModel="ds-account/deepseek-v4.1-flash"
          onModelChange={onModelChange}
          availableConnectors={[]}
          onConnectorsChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("composer-plus"));
    expect(await screen.findByText("DeepSeek-V4.1-Flash")).toBeInTheDocument();
    expect(
      screen.queryByText("DeepSeek 账号 / DeepSeek-V4.1-Flash"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Model"));

    const accountGroup = await screen.findByRole("group", {
      name: "DeepSeek 账号",
    });
    expect(
      within(accountGroup).getByText("DeepSeek 账号").parentElement,
    ).toHaveClass("sticky", "top-0", "z-10", "bg-popover");
    const apiGroup = screen.getByRole("group", { name: "DeepSeek API" });
    expect(
      within(accountGroup).getByText("DeepSeek-V4.1-Flash"),
    ).toBeInTheDocument();
    expect(
      within(accountGroup).getByText("DeepSeek-V4-Pro"),
    ).toBeInTheDocument();
    expect(
      within(apiGroup).getByText("DeepSeek-V4.1-Flash"),
    ).toBeInTheDocument();

    fireEvent.click(within(apiGroup).getByText("DeepSeek-V4.1-Flash"));
    expect(onModelChange).toHaveBeenCalledWith("ds-api/deepseek-v4.1-flash");

    // Re-open and verify searching by provider display name keeps that group.
    fireEvent.click(screen.getByTestId("composer-plus"));
    fireEvent.click(await screen.findByText("Model"));
    fireEvent.change(await screen.findByPlaceholderText("Search models"), {
      target: { value: "DeepSeek API" },
    });
    expect(
      screen.queryByRole("group", { name: "DeepSeek 账号" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "DeepSeek API" }),
    ).toBeInTheDocument();
  });

  it("opens another model's reasoning settings without switching models", async () => {
    const onModelChange = vi.fn();
    const onReasoningChange = vi.fn();
    preferenceMocks.get.mockResolvedValue({
      preferred_model: null,
      locale: "en",
      remote_browser_bookmarks: [],
      model_reasoning: {},
    });
    preferenceMocks.patch.mockImplementation(
      async (body: { model_reasoning?: Record<string, unknown> }) => ({
        preferred_model: null,
        locale: "en",
        remote_browser_bookmarks: [],
        model_reasoning: body.model_reasoning ?? {},
      }),
    );

    const reasoningConfig = {
      adapter: "openai" as const,
      toggle: true,
      default_mode: "auto" as const,
      default_effort: null,
      efforts: ["low", "high"],
    };
    const reasoningModels: ResolvedModel[] = [
      {
        provider_id: 1,
        provider_name: "Provider",
        provider_kind: "openai",
        model: "model-a",
        name: "Model A",
        context_window: 128_000,
        reasoning_config: reasoningConfig,
      },
      {
        provider_id: 2,
        provider_name: "Other",
        provider_kind: "openai",
        model: "model-b",
        name: "Model B",
        context_window: 128_000,
        reasoning_config: reasoningConfig,
      },
    ];

    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          availableModels={reasoningModels}
          selectedModel="Provider/model-a"
          onModelChange={onModelChange}
          onReasoningChange={onReasoningChange}
          reasoningMode="auto"
          reasoningEffort={null}
          availableConnectors={[]}
          onConnectorsChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("composer-plus"));
    fireEvent.click(await screen.findByText("Model"));

    fireEvent.click(await screen.findByLabelText("Other / Model B 思考模式"));
    expect(onModelChange).not.toHaveBeenCalled();
    expect(await screen.findByText("Model B")).toBeInTheDocument();
    expect(screen.getByText("Other")).toBeInTheDocument();
    expect(screen.queryByText("Other / Model B")).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "开启" }));
    fireEvent.click(screen.getByRole("button", { name: "high" }));

    expect(onModelChange).not.toHaveBeenCalled();
    expect(onReasoningChange).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(preferenceMocks.patch).toHaveBeenLastCalledWith({
        model_reasoning: {
          "Other/model-b": { mode: "enabled", effort: "high" },
        },
      });
    });

    fireEvent.click(screen.getByLabelText("返回"));
    const otherGroup = await screen.findByRole("group", { name: "Other" });
    expect(within(otherGroup).getByText("high")).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Provider / Model A 思考模式"));
    fireEvent.click(await screen.findByRole("button", { name: "关闭" }));
    expect(onModelChange).not.toHaveBeenCalled();
    expect(onReasoningChange).toHaveBeenCalledWith("disabled", null);
  });

  it("shows a search box in the skill picker", async () => {
    render(
      <MemoryRouter>
        <ChatInputActionsRow
          {...baseProps}
          availableSkills={[
            {
              slug: "demo",
              name: "Demo skill",
              description: "A demo skill",
              enabled: true,
              kind: "builtin",
            },
          ]}
          onInsertSkillCommand={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("composer-plus"));
    fireEvent.click(await screen.findByText("chat.skillPicker"));
    expect(
      await screen.findByPlaceholderText("Search skills"),
    ).toBeInTheDocument();
  });
});

function renderRow(overrides: Record<string, unknown> = {}) {
  const handlers = {
    onVoiceStart: vi.fn(),
    onVoiceStop: vi.fn(),
    onToggleVoice: vi.fn(),
  };
  const view = render(
    <MemoryRouter>
      <ChatInputActionsRow
        isMobile={false}
        isStreaming={false}
        canSend={false}
        text=""
        polishing={false}
        uploading={false}
        recording={false}
        transcribing={false}
        slashPickerGroups={null}
        slashMenuItems={[]}
        onSlashShortcutSelect={vi.fn()}
        onFileSelect={vi.fn()}
        onNewChat={vi.fn()}
        onPolish={vi.fn()}
        onCancel={vi.fn()}
        onSubmit={vi.fn()}
        {...handlers}
        {...overrides}
      />
    </MemoryRouter>,
  );
  const mic = view.container
    .querySelector("svg.lucide-mic")
    ?.closest("button") as HTMLButtonElement;
  return { ...view, ...handlers, mic };
}

describe("ChatInputActionsRow voice button", () => {
  it("dictates while held down when realtime STT is on", () => {
    const { mic, onVoiceStart, onVoiceStop, onToggleVoice } = renderRow({
      voiceHoldToTalk: true,
    });

    fireEvent.pointerDown(mic);
    expect(onVoiceStart).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(mic);
    expect(onVoiceStop).toHaveBeenCalledTimes(1);

    // A plain click must not toggle the recorder in hold-to-talk mode.
    fireEvent.click(mic);
    expect(onToggleVoice).not.toHaveBeenCalled();
    expect(onVoiceStart).toHaveBeenCalledTimes(1);
  });

  it("finishes when the pointer slides off the button", () => {
    const { mic, onVoiceStop } = renderRow({ voiceHoldToTalk: true });

    fireEvent.pointerDown(mic);
    fireEvent.pointerLeave(mic);
    fireEvent.pointerUp(mic);

    expect(onVoiceStop).toHaveBeenCalledTimes(1);
  });

  it("keeps click-to-toggle when realtime STT is off", () => {
    const { mic, onToggleVoice, onVoiceStart } = renderRow();

    fireEvent.click(mic);
    expect(onToggleVoice).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(mic);
    expect(onVoiceStart).not.toHaveBeenCalled();
  });

  it("stays available while a reply is still streaming", () => {
    const { mic } = renderRow({ voiceHoldToTalk: true, isStreaming: true });

    expect(mic).not.toBeDisabled();
  });
});
