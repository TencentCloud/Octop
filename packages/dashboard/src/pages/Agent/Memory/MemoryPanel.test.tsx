import type { ReactNode } from "react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { MemoryRouter } from "react-router-dom";
import { render as renderUi, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import MemoryPanel from "./MemoryWorkspace";

vi.mock("../../../hooks/useIsMobile", () => ({
  useIsMobile: vi.fn(() => false),
}));

vi.mock("../../../api/modules/memoryDashboard", () => ({
  memoryDashboardApi: {
    getGlobalMemoryDefaults: vi.fn().mockResolvedValue({
      aux_model: null,
      extract_keep_rules: "",
      extract_skip_rules: "",
    }),
  },
  default: {
    statsCounts: vi.fn().mockResolvedValue({ candidates_pending: 2 }),
  },
}));
vi.mock("./MemoryFocus", () => ({
  default: ({
    agentId,
    onViewChange,
    onManage,
  }: {
    agentId: string;
    onViewChange: (view: "list") => void;
    onManage: () => void;
  }) => (
    <div>
      主题树 {agentId}
      <button onClick={onManage}>管理记忆</button>
      <button onClick={() => onViewChange("list")}>列表</button>
    </div>
  ),
}));
vi.mock("./MemoryTree", () => ({
  default: ({ agentId }: { agentId: string }) => <div>主题树 {agentId}</div>,
}));
vi.mock("./ConversationRecords", () => ({
  default: () => <div>会话列表</div>,
}));
vi.mock("./JournalList", () => ({ default: () => <div>整理明细</div> }));
vi.mock("./RawEventsList", () => ({ default: () => <div>来源片段</div> }));
vi.mock("./MemorySettings", () => ({
  default: ({
    agentId,
    globalDefaultsEntry,
    children,
  }: {
    agentId: string;
    globalDefaultsEntry?: ReactNode;
    children?: ReactNode;
  }) => (
    <div>
      <span>专家配置 {agentId}</span>
      {globalDefaultsEntry}
      {children}
    </div>
  ),
}));
vi.mock("./McpAccess", () => ({ default: () => <div>终端凭据列表</div> }));
vi.mock("../../../api/modules/provider", () => ({
  providerApi: { listResolvedModels: vi.fn().mockResolvedValue([]) },
}));
vi.mock("./CandidatesReview", () => ({
  default: ({ initialStatus }: { initialStatus?: string }) => (
    <div>候选状态 {initialStatus ?? "all"}</div>
  ),
}));
vi.mock("./ProactiveConfig", () => ({
  default: ({
    agentId,
    onOpenDiary,
  }: {
    agentId: string;
    onOpenDiary: () => void;
  }) => (
    <div>
      <span>主动关心开关 {agentId}</span>
      <button onClick={onOpenDiary}>情绪日记</button>
    </div>
  ),
}));
vi.mock("./EpisodesList", () => ({
  default: ({ agentId }: { agentId: string }) => <div>日记内容 {agentId}</div>,
}));
function render(ui: Parameters<typeof renderUi>[0]) {
  return renderUi(ui, { wrapper: MemoryRouter });
}
const common = {
  agentId: "expert-a",
  canUseMemory: true,
  canManageDefaults: false,
  onNavigate: vi.fn(),
};

describe("personalization memory", () => {
  it.each(["expert-a", "managed-expert"])(
    "opens the tree and routes its list view for %s",
    async (agentId) => {
      render(<MemoryPanel {...common} area="library" agentId={agentId} />);
      expect(
        screen.getByRole("link", { name: "记忆树", current: "page" }),
      ).toHaveAttribute("href", "/personalization/memory/library");
      expect(screen.getByText("主题树 " + agentId)).toBeVisible();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "列表" }));
      expect(common.onNavigate).toHaveBeenCalledWith("library", "#list");
      expect(screen.queryByText("原始素材")).toBeNull();
    },
  );
  it("opens candidate review and its journal from the tree toolbar", async () => {
    render(<MemoryPanel {...common} area="library" />);
    expect(screen.queryByRole("navigation", { name: "记忆树导航" })).toBeNull();
    for (const name of ["记忆文档", "情绪日记", "记忆沉淀"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "管理记忆" }));
    const drawer = within(
      await screen.findByRole("dialog", { name: "记忆沉淀" }),
    );
    expect(drawer.getByText("候选状态 all")).toBeVisible();
    expect(drawer.queryByText(/主题树/)).toBeNull();
    expect(drawer.queryByText("整理明细")).toBeNull();
    await user.click(drawer.getByText("整理记录"));
    expect(await drawer.findByText("整理明细")).toBeVisible();
  });
  it("opens the emotional diary over proactive care in settings", async () => {
    const onNavigate = vi.fn();
    const page = render(
      <MemoryPanel {...common} area="settings" onNavigate={onNavigate} />,
    );
    expect(screen.queryByText("日记内容 expert-a")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "情绪日记" }));
    expect(onNavigate).toHaveBeenCalledWith("episodes");
    page.rerender(
      <MemoryPanel {...common} area="episodes" onNavigate={onNavigate} />,
    );
    expect(
      screen.getByRole("link", {
        name: "设置",
        current: "page",
        hidden: true,
      }),
    ).toBeVisible();
    const drawer = within(
      await screen.findByRole("dialog", { name: "情绪日记" }),
    );
    expect(drawer.getByText("日记内容 expert-a")).toBeVisible();
    await userEvent.click(drawer.getByRole("button", { name: "Close" }));
    expect(onNavigate).toHaveBeenCalledWith("care");
  });
  it("promotes conversations and only loads raw records on demand", async () => {
    render(<MemoryPanel {...common} area="conversations" />);
    const nav = within(screen.getByRole("navigation"));
    expect(nav.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "记忆概览",
      "记忆树",
      "对话记录",
      "设置",
    ]);
    expect(
      nav.getByRole("link", { name: "对话记录", current: "page" }),
    ).toHaveAttribute("href", "/personalization/memory/conversations");
    expect(screen.getByText("会话列表")).toBeVisible();
    expect(screen.queryByText("来源片段")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "原始素材" }));
    expect(await screen.findByText("来源片段")).toBeVisible();
    expect(screen.queryByText("会话列表")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "对话记录" }));
    expect(await screen.findByText("会话列表")).toBeVisible();
    expect(screen.queryByText("来源片段")).toBeNull();
  });
  it.each(["settings", "care", "global"] as const)(
    "shows expert and care settings without mounting client token management on %s",
    (area) => {
      render(<MemoryPanel {...common} area={area} />);
      expect(
        screen.getByRole("link", { name: "设置", current: "page" }),
      ).toBeVisible();
      expect(screen.queryByRole("radiogroup", { name: "设置栏目" })).toBeNull();
      expect(screen.getByText("专家配置 expert-a")).toBeVisible();
      expect(screen.queryByText("终端凭据列表")).toBeNull();
      expect(screen.queryByRole("button", { name: "全局默认" })).toBeNull();
      expect(screen.getByText("主动关心开关 expert-a")).toBeVisible();
      expect(screen.queryByText("日记内容 expert-a")).toBeNull();
      expect(
        screen.queryByRole("link", { name: "情绪与关心" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "情绪日记" }),
      ).not.toBeInTheDocument();
    },
  );
  it.each([null, "expert-a"])(
    "keeps the direct token management link usable with expert %s",
    (agentId) => {
      render(<MemoryPanel {...common} area="mcp" agentId={agentId} />);
      expect(
        screen.getByRole("link", { name: "设置", current: "page" }),
      ).toBeVisible();
      expect(screen.queryByText(/专家配置/)).toBeNull();
      expect(screen.queryByRole("button", { name: "全局默认" })).toBeNull();
      expect(screen.getByText("终端凭据列表")).toBeVisible();
    },
  );
  it("opens the administrative drawer from settings and returns to the page", async () => {
    const handleNavigate = vi.fn();
    const props = {
      ...common,
      canManageDefaults: true,
      onNavigate: handleNavigate,
    };
    const page = render(<MemoryPanel {...props} area="settings" />);
    expect(screen.queryByText("默认记忆规则")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "全局默认" }));
    expect(handleNavigate).toHaveBeenCalledWith("global");
    page.rerender(<MemoryPanel {...props} area="global" />);
    const drawer = within(screen.getByRole("dialog", { name: "全局默认" }));
    expect(await drawer.findByText("默认记忆规则")).toBeVisible();
    await userEvent.click(drawer.getByRole("button", { name: /关\s*闭/ }));
    expect(handleNavigate).toHaveBeenCalledWith("settings");
  });
  it("keeps one mobile defaults entry with or without an expert and gates it by permission", async () => {
    await vi.mocked(useIsMobile).withImplementation(
      () => true,
      async () => {
        const props = {
          ...common,
          area: "settings" as const,
          canManageDefaults: true,
          onNavigate: vi.fn(),
        };
        const page = render(<MemoryPanel {...props} />);
        const entry = () => screen.getByRole("button", { name: "全局默认" });
        expect(within(entry()).getByText("提取模型与记忆规则")).toBeVisible();
        await userEvent.click(entry());
        expect(props.onNavigate).toHaveBeenCalledWith("global");
        page.rerender(<MemoryPanel {...props} agentId={null} />);
        expect(entry()).toBeVisible();
        expect(screen.queryByText("终端凭据列表")).toBeNull();
        page.rerender(<MemoryPanel {...props} canUseMemory={false} />);
        expect(entry()).toBeVisible();
        page.rerender(<MemoryPanel {...props} canManageDefaults={false} />);
        expect(screen.queryByRole("button", { name: "全局默认" })).toBeNull();
      },
    );
  });
  it("opens only global settings for a defaults-only user with no expert", async () => {
    render(
      <MemoryPanel
        {...common}
        area="global"
        agentId={null}
        canUseMemory={false}
        canManageDefaults
      />,
    );
    expect(
      await within(screen.getByRole("dialog", { name: "全局默认" })).findByText(
        "默认记忆规则",
      ),
    ).toBeVisible();
    expect(screen.queryByText("终端凭据列表")).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "设置栏目" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "记忆树" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "共享与接入" }),
    ).not.toBeInTheDocument();
  });
});
