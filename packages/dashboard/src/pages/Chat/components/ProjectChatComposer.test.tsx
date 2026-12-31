import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedModel } from "@/api/types";
import { modelOptionValue } from "@/utils/modelOptions";
import type { SkillSpec } from "../../Agent/Skills/useSkills";
import { clearWorkspaceMentionIndexCache } from "../utils/fileMention";
import { ProjectChatComposer } from "./ProjectChatComposer";
import { ProjectComposerFooter } from "./ProjectComposerFooter";
import zhLocale from "@/locales/zh.json";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) =>
      typeof fallback === "string" ? fallback : key,
    i18n: { language: "zh-CN" },
  }),
}));

vi.mock("@/hooks/useIsMobile", () => ({
  useIsMobile: () => false,
}));

const mockRequest = vi.hoisted(() => vi.fn());
vi.mock("@/api/request", () => ({
  request: (...args: unknown[]) => mockRequest(...args),
}));

vi.mock("@/hooks/useSlashCommands", () => ({
  useSlashCommands: () => ({
    commands: [
      {
        name: "plan",
        command: "/plan",
        aliases: [],
        label_en: "Plan",
        label_zh: "计划",
        description_en: "Plan task",
        description_zh: "制定计划",
        usage: "/plan <goal>",
        icon: "List",
        tone: "blue",
        category: "workflow",
        origins: ["ui"],
        client_action: "none",
      },
    ],
    labelFor: (cmd: { label_zh?: string; name: string }) =>
      cmd.label_zh ?? cmd.name,
  }),
}));

vi.mock("../../Agent/Skills/skillDisplayNames", () => ({
  useSkillDisplayName: () => (skill: { name?: string; slug: string }) =>
    skill.name ?? skill.slug,
}));

vi.mock("@/api/modules/preferences", () => ({
  preferencesApi: {
    get: () => Promise.resolve({ preferred_model: null, model_reasoning: {} }),
    patch: () => Promise.resolve({ model_reasoning: {} }),
  },
}));

const mockGitStatus = vi.hoisted(() =>
  vi.fn<
    () => {
      data: { branch: string } | null;
    }
  >(() => ({ data: null })),
);
const mockCountGitChanges = vi.hoisted(() => vi.fn<() => number>(() => 0));

vi.mock("@/layouts/ProjectWorkspaceLayout/useWorkspaceGitStatus", () => ({
  useWorkspaceGitStatus: () => mockGitStatus(),
  countGitChanges: () => mockCountGitChanges(),
}));

const MODELS: ResolvedModel[] = [
  {
    id: "m1",
    provider_id: "p1",
    provider_name: "gemini",
    provider_kind: "google",
    model: "gemini-neon",
    name: "Gemini Neon",
    reasoning_config: {
      adapter: "openai_effort",
      toggle: true,
      efforts: ["low", "high"],
      default_mode: "enabled",
      default_effort: "high",
    },
  },
  {
    id: "m2",
    provider_id: "p1",
    provider_name: "gemini",
    provider_kind: "google",
    model: "gemini-flash",
    name: "Gemini Flash",
  },
];

describe("ProjectChatComposer", () => {
  beforeEach(() => {
    clearWorkspaceMentionIndexCache();
    mockRequest.mockReset();
  });

  it("renders only plus button, model selector, and circular up-arrow send button", () => {
    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
          reasoningMode="enabled"
          reasoningEffort="high"
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("composer-plus")).toBeInTheDocument();
    const modelTrigger = screen.getByTestId("project-composer-model-trigger");
    expect(modelTrigger).toHaveTextContent("Gemini Neon");
    expect(modelTrigger).toHaveTextContent("High");

    // Selected model must not also appear as a preview chip above the textarea
    expect(screen.getAllByText("Gemini Neon")).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: /Remove Gemini Neon/i }),
    ).toBeNull();

    const sendBtn = screen.getByTestId("project-composer-send");
    expect(sendBtn).toBeDisabled();
    expect(sendBtn.className).toContain("rounded-full");
    expect(sendBtn.className).toContain("disabled:pointer-events-none");
    expect(sendBtn.querySelector("svg")).toHaveAttribute(
      "data-project-icon-keep",
    );

    // Classic-only toolbar buttons should not be present
    expect(screen.queryByRole("button", { name: "快捷指令" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Upload" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "chat.polish.tooltip" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "chatWelcome.newChat" }),
    ).toBeNull();
  });

  it("opens model popover and calls onModelChange", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();

    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={onModelChange}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId("project-composer-model-trigger"));
    const option = await screen.findByText("Gemini Flash");
    await user.click(option);
    expect(onModelChange).toHaveBeenCalledWith(
      expect.stringContaining("gemini-flash"),
    );
  });

  it("sends text on click and switches to stop button while streaming with empty text", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onCancel = vi.fn();

    const { rerender } = render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={onSend}
          onCancel={onCancel}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "hello octop");
    const sendBtn = screen.getByTestId("project-composer-send");
    expect(sendBtn).toBeEnabled();
    await user.click(sendBtn);
    expect(onSend).toHaveBeenCalledWith("hello octop", undefined);

    rerender(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={onSend}
          onCancel={onCancel}
          onNewChat={vi.fn()}
          isStreaming
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const stopBtn = screen.getByTestId("project-composer-send");
    expect(stopBtn).toHaveAttribute("aria-label", "Stop");
    await user.click(stopBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("omits local environment badge, hides workspace picker when disabled, and shows context ring only when there are messages", () => {
    const { rerender } = render(
      <MemoryRouter>
        <ProjectComposerFooter
          workspaces={[]}
          selectedWorkspaceId={null}
          activeWorkspace={null}
          activeAgent={null}
          locked={false}
          onSelectWorkspace={vi.fn()}
          onAddWorkspace={vi.fn()}
          showWorkspacePicker={false}
          showBridgeBar={false}
          resolvedAgentId="agent-1"
          activeThreadId="thr-1"
          hasMessages={false}
          contextUsedTokens={16_000}
          contextMaxTokens={128_000}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("project-composer-env")).toBeNull();
    expect(screen.queryByText("本机")).toBeNull();
    expect(screen.queryByTestId("workspace-picker-trigger")).toBeNull();
    expect(screen.queryByTestId("project-composer-context-pct")).toBeNull();

    rerender(
      <MemoryRouter>
        <ProjectComposerFooter
          workspaces={[]}
          selectedWorkspaceId={null}
          activeWorkspace={null}
          activeAgent={null}
          locked={false}
          onSelectWorkspace={vi.fn()}
          onAddWorkspace={vi.fn()}
          showWorkspacePicker
          showBridgeBar={false}
          resolvedAgentId="agent-1"
          activeThreadId="thr-1"
          hasMessages
          contextUsedTokens={16_640}
          contextMaxTokens={128_000}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("project-composer-env")).toBeNull();
    expect(screen.getByTestId("workspace-picker-trigger")).toBeInTheDocument();
    const ring = screen.getByTestId("project-composer-context-pct");
    expect(ring).toHaveTextContent("13%");
  });

  it("keeps the attached footer single-line and marks labels for width-based hiding while preserving accessible icons", () => {
    mockGitStatus.mockReturnValueOnce({ data: { branch: "feat/narrow" } });
    mockCountGitChanges.mockReturnValueOnce(3);

    const workspace = {
      workspace_id: "ws-1",
      title: "Octop Workspace",
      path: "/repo/octop",
      is_git_repo: true,
      path_status: "ok",
    };

    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
          attachedFooter={
            <ProjectComposerFooter
              workspaces={[workspace as never]}
              selectedWorkspaceId={workspace.workspace_id}
              activeWorkspace={workspace as never}
              activeAgent={null}
              locked={false}
              onSelectWorkspace={vi.fn()}
              onAddWorkspace={vi.fn()}
              showWorkspacePicker
              showBridgeBar={false}
              resolvedAgentId="agent-1"
              activeThreadId="thr-1"
              onOpenGit={vi.fn()}
              hasMessages
              contextUsedTokens={16_640}
              contextMaxTokens={128_000}
            />
          }
        />
      </MemoryRouter>,
    );

    const composer = screen.getByTestId("project-chat-composer");
    expect(composer).toHaveClass("min-w-0");
    expect(composer).not.toHaveClass("min-w-70");

    const footer = screen.getByTestId("project-composer-attached-footer");
    expect(footer).toHaveClass("@container/composer-footer", "flex-nowrap");
    expect(footer).not.toHaveClass("flex-wrap");

    const leftRow = screen.getByTestId("project-composer-footer-left");
    expect(leftRow).toHaveClass("flex-nowrap");
    expect(leftRow).not.toHaveClass("flex-wrap");

    const workspaceTrigger = screen.getByTestId("workspace-picker-trigger");
    expect(workspaceTrigger).toHaveAttribute("aria-label", "Octop Workspace");
    expect(workspaceTrigger).toHaveAttribute(
      "title",
      "Octop Workspace (/repo/octop)",
    );
    expect(workspaceTrigger.querySelector("span")?.className).toContain(
      "@max-[280px]/composer-footer:hidden",
    );

    const gitBtn = screen.getByTestId("project-composer-git");
    expect(gitBtn).toHaveAttribute("aria-label");
    expect(gitBtn).toHaveAttribute("title");
    expect(gitBtn.querySelector("span")?.className).toContain(
      "@max-[360px]/composer-footer:hidden",
    );
    expect(gitBtn.querySelectorAll("span")[1]?.className).toContain(
      "@max-[280px]/composer-footer:hidden",
    );

    const contextRing = screen.getByTestId("project-composer-context-pct");
    expect(contextRing).toHaveAttribute("aria-label");
    expect(contextRing).toHaveAttribute("title");
    expect(contextRing.querySelector("span")?.className).toContain(
      "@max-[220px]/composer-footer:hidden",
    );
  });

  it("opens floating slash menu, inserts an inline skill chip, and sends canonical /slug text", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const skills = [
      {
        slug: "docker-ops",
        name: "Docker 管理",
        emoji: "📦",
        description: "Docker helper",
        enabled: true,
      },
    ] as unknown as SkillSpec[];

    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={onSend}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableSkills={skills}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const editor = screen.getByRole("textbox");
    await user.type(editor, "/");

    const menu = await screen.findByTestId("project-slash-suggestion-menu");
    expect(menu).toHaveAttribute("role", "listbox");

    const skillOption = screen.getByRole("option", { name: /Docker 管理/ });
    await user.click(skillOption);

    await waitFor(() => {
      const chip = editor.querySelector(
        '[data-project-chip="1"][data-chip-kind="skill"]',
      );
      expect(chip).not.toBeNull();
    });

    await user.click(screen.getByTestId("project-composer-send"));
    expect(onSend).toHaveBeenCalledWith("/docker-ops", undefined);
  });

  it("closes floating slash menu when clicking outside the composer editor", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <div>
          <button type="button">outside</button>
          <ProjectChatComposer
            agentId="ws_demo123"
            threadId="slash-dismissal"
            onSend={vi.fn()}
            onCancel={vi.fn()}
            onNewChat={vi.fn()}
            isStreaming={false}
            availableSkills={
              [
                {
                  slug: "docker-ops",
                  name: "Docker 管理",
                  emoji: "📦",
                  description: "Docker helper",
                  enabled: true,
                },
              ] as unknown as SkillSpec[]
            }
            availableModels={MODELS}
            selectedModel={modelOptionValue(MODELS[0]!)}
            onModelChange={vi.fn()}
          />
        </div>
      </MemoryRouter>,
    );

    const editor = screen.getByRole("textbox");
    await user.type(editor, "/");
    expect(
      await screen.findByTestId("project-slash-suggestion-menu"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "outside" }));
    await waitFor(() => {
      expect(
        screen.queryByTestId("project-slash-suggestion-menu"),
      ).not.toBeInTheDocument();
    });

    await user.clear(editor);
  });

  it("opens floating @ menu immediately on bare @ for project workspaces and inserts a clickable file chip", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    mockRequest.mockImplementation(async (url: string) => {
      if (url.includes("/mention-index")) {
        return { paths: ["src/app.ts", "README.md"], truncated: false };
      }
      return {};
    });

    render(
      <MemoryRouter>
        <ProjectChatComposer
          agentId="ws_demo123"
          onSend={onSend}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const editor = screen.getByRole("textbox");
    await user.type(editor, "@");

    const menu = await screen.findByTestId("project-mention-suggestion-menu");
    expect(menu).toHaveAttribute("role", "listbox");

    const fileOption = await screen.findByRole("option", { name: /app\.ts/ });
    expect(mockRequest).toHaveBeenCalledWith(
      "/workspaces/ws_demo123/mention-index",
      expect.anything(),
    );

    await user.click(fileOption);

    await waitFor(() => {
      const chip = editor.querySelector(
        '[data-project-chip="1"][data-chip-kind="file"]',
      );
      expect(chip).not.toBeNull();
      expect(chip).toHaveAttribute("data-chip-value", "src/app.ts");
    });

    await user.click(screen.getByTestId("project-composer-send"));
    expect(onSend).toHaveBeenCalledWith("@src/app.ts", undefined);
  });

  it("exposes PRD attachment actions in exact order without browser screenshot", async () => {
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <ProjectChatComposer
          agentId="ws_demo123"
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId("composer-plus"));
    expect(
      await screen.findByTestId("project-plus-upload-file"),
    ).toHaveTextContent("添加文件或照片…");
    expect(screen.getByTestId("project-plus-upload-file")).toHaveTextContent(
      "⌘U",
    );
    expect(screen.getByTestId("project-plus-upload-folder")).toHaveTextContent(
      "添加文件夹…",
    );
    expect(screen.getByTestId("project-plus-add-artifact")).toHaveTextContent(
      "添加产物…",
    );
    expect(screen.queryByTestId("project-plus-browser-screenshot")).toBeNull();
    expect(screen.getByTestId("project-plus-mention-file")).toHaveTextContent(
      "提及文件",
    );
    expect(screen.getByTestId("project-plus-command")).toHaveTextContent(
      "命令",
    );
  });

  it("renders both token usage and context popovers in the footer when messages exist and uses 上下文 title", async () => {
    const user = userEvent.setup();
    expect(zhLocale.chat.contextWindow.breakdownTitle).toBe("上下文");

    const { rerender } = render(
      <MemoryRouter>
        <ProjectComposerFooter
          workspaces={[]}
          selectedWorkspaceId={null}
          activeWorkspace={null}
          activeAgent={null}
          locked={false}
          onSelectWorkspace={vi.fn()}
          onAddWorkspace={vi.fn()}
          showWorkspacePicker={false}
          showBridgeBar={false}
          resolvedAgentId="agent-1"
          activeThreadId="thr-1"
          hasMessages={false}
          contextUsedTokens={16_640}
          contextMaxTokens={128_000}
          sessionUsage={{
            input_tokens: 13_389,
            output_tokens: 867,
            total_tokens: 14_256,
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("project-composer-token-usage")).toBeNull();
    expect(screen.queryByTestId("project-composer-context-pct")).toBeNull();

    rerender(
      <MemoryRouter>
        <ProjectComposerFooter
          workspaces={[]}
          selectedWorkspaceId={null}
          activeWorkspace={null}
          activeAgent={null}
          locked={false}
          onSelectWorkspace={vi.fn()}
          onAddWorkspace={vi.fn()}
          showWorkspacePicker={false}
          showBridgeBar={false}
          resolvedAgentId="agent-1"
          activeThreadId="thr-1"
          hasMessages
          contextUsedTokens={16_640}
          contextMaxTokens={128_000}
          sessionUsage={{
            input_tokens: 13_389,
            output_tokens: 867,
            total_tokens: 14_256,
          }}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId("project-composer-token-usage"),
    ).toBeInTheDocument();
    const contextBtn = screen.getByTestId("project-composer-context-pct");
    expect(contextBtn).toBeInTheDocument();

    await user.click(contextBtn);
    await waitFor(() => {
      expect(
        screen.getByText("chat.contextWindow.breakdownTitle"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("~16.6K / 128K")).toBeInTheDocument();
  });

  it("shows folder icon with expert workspace label on the left when workspace picker is hidden", () => {
    const { rerender } = render(
      <MemoryRouter>
        <ProjectComposerFooter
          workspaces={[]}
          selectedWorkspaceId={null}
          activeWorkspace={null}
          activeAgent={{ id: "agent-1", name: "4通用专家" } as never}
          locked={false}
          onSelectWorkspace={vi.fn()}
          onAddWorkspace={vi.fn()}
          showWorkspacePicker={false}
          showBridgeBar={false}
          resolvedAgentId="agent-1"
          activeThreadId={null}
        />
      </MemoryRouter>,
    );

    expect(zhLocale.project.composer.expertWorkspace).toBe("{{name}}的工作区");
    const badge = screen.getByTestId("project-composer-expert-workspace");
    expect(badge).toHaveTextContent("4通用专家的工作区");
    expect(badge).toHaveAttribute("aria-label", "4通用专家的工作区");
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(screen.getByTestId("project-composer-footer-left")).toContainElement(
      badge,
    );

    rerender(
      <MemoryRouter>
        <ProjectComposerFooter
          workspaces={[]}
          selectedWorkspaceId={null}
          activeWorkspace={null}
          activeAgent={{ id: "agent-1", name: "4通用专家" } as never}
          locked={false}
          onSelectWorkspace={vi.fn()}
          onAddWorkspace={vi.fn()}
          showWorkspacePicker
          showBridgeBar={false}
          resolvedAgentId="agent-1"
          activeThreadId={null}
        />
      </MemoryRouter>,
    );

    expect(
      screen.queryByTestId("project-composer-expert-workspace"),
    ).toBeNull();
  });

  it("restores empty state placeholder after typing and deleting text, and triggers / menu cleanly without newlines", async () => {
    const user = userEvent.setup();
    const skills = [
      {
        slug: "docker-ops",
        name: "Docker 管理",
        emoji: "📦",
        description: "Docker helper",
        enabled: true,
      },
    ] as unknown as SkillSpec[];

    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming={false}
          availableSkills={skills}
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const editor = screen.getByTestId("project-rich-editor");
    expect(editor).toHaveAttribute("data-empty", "true");

    await user.type(editor, "abc");
    expect(editor).not.toHaveAttribute("data-empty");

    // Simulate browser leaving a trailing <br> after deleting all text.
    editor.innerHTML = "<br>";
    editor.dispatchEvent(new Event("input", { bubbles: true }));

    await waitFor(() => {
      expect(editor).toHaveAttribute("data-empty", "true");
      expect(
        screen.getByTestId("project-rich-editor-placeholder"),
      ).toBeInTheDocument();
    });

    // Simulate IME composition start (e.g. typing pinyin before committing):
    // placeholder must hide immediately so composition text never appears after it.
    fireEvent.compositionStart(editor);
    expect(screen.queryByTestId("project-rich-editor-placeholder")).toBeNull();
    fireEvent.compositionEnd(editor);
    await waitFor(() => {
      expect(
        screen.getByTestId("project-rich-editor-placeholder"),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByTestId("composer-plus"));
    await user.click(await screen.findByTestId("project-plus-command"));

    expect(editor.textContent).toBe("/");
    expect(
      await screen.findByTestId("project-slash-suggestion-menu"),
    ).toBeInTheDocument();
  });

  it("queues on Enter and steers on Cmd/Ctrl+Enter while streaming", async () => {
    const user = userEvent.setup();
    const onQueue = vi.fn(() => "ok" as const);
    const onSteer = vi.fn();

    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={vi.fn()}
          onQueue={onQueue}
          onSteer={onSteer}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          isStreaming
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const editor = screen.getByTestId("project-rich-editor");
    await user.type(editor, "follow up");
    await user.keyboard("{Enter}");
    expect(onQueue).toHaveBeenCalledWith(
      expect.objectContaining({ text: "follow up" }),
    );
    expect(onSteer).not.toHaveBeenCalled();

    await user.type(editor, "urgent fix");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onSteer).toHaveBeenCalledWith("urgent fix", undefined);
  });

  it("renders queued messages in an inset dock above the composer and supports drag reordering", () => {
    const onReorderQueued = vi.fn();
    const queuedItems = [
      { id: "q1", text: "first queued", createdAt: 1 },
      { id: "q2", text: "second queued", createdAt: 2 },
    ];

    render(
      <MemoryRouter>
        <ProjectChatComposer
          onSend={vi.fn()}
          onCancel={vi.fn()}
          onNewChat={vi.fn()}
          onRemoveQueued={vi.fn()}
          onReclaimQueued={vi.fn(() => null)}
          onReorderQueued={onReorderQueued}
          queuedItems={queuedItems}
          isStreaming
          availableModels={MODELS}
          selectedModel={modelOptionValue(MODELS[0]!)}
          onModelChange={vi.fn()}
        />
      </MemoryRouter>,
    );

    const dock = screen.getByTestId("project-composer-queue-dock");
    expect(dock.className).toContain("px-3");
    expect(screen.getByTestId("project-chat-composer")).not.toContainElement(
      dock,
    );

    const first = screen.getByTestId("queued-message-item-0");
    const second = screen.getByTestId("queued-message-item-1");
    expect(first).toHaveAttribute("draggable", "true");

    const dataTransfer = {
      effectAllowed: "",
      dropEffect: "",
      setData: vi.fn(),
      getData: vi.fn(() => "0"),
    };
    fireEvent.dragStart(first, { dataTransfer });
    fireEvent.dragOver(second, { dataTransfer });
    fireEvent.drop(second, { dataTransfer });

    expect(onReorderQueued).toHaveBeenCalledWith(0, 1);
  });
});
