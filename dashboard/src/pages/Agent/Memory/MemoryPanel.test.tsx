import { MemoryRouter } from "react-router-dom";
import { render as renderUi, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import MemoryPanel from "./MemoryWorkspace";

vi.mock("../../../api/modules/memoryDashboard", () => ({
  default: {
    statsCounts: vi.fn().mockResolvedValue({ candidates_pending: 2 }),
  },
}));
vi.mock("./MemoryFocus", () => ({
  default: ({ agentId }: { agentId: string }) => <div>主题树 {agentId}</div>,
}));
vi.mock("./MemoryTree", () => ({
  default: ({ agentId }: { agentId: string }) => <div>主题树 {agentId}</div>,
}));
vi.mock("./AtomsList", () => ({
  default: ({ agentId }: { agentId: string }) => <div>条目 {agentId}</div>,
}));
vi.mock("./RawEventsList", () => ({ default: () => <div>来源片段</div> }));
vi.mock("./McpAccess", () => ({ default: () => <div>终端凭据列表</div> }));
vi.mock("../../Admin/Memory", () => ({
  default: () => <div>默认保留规则</div>,
}));
vi.mock("./CandidatesReview", () => ({
  default: ({ initialStatus }: { initialStatus?: string }) => (
    <div>候选状态 {initialStatus ?? "all"}</div>
  ),
}));
vi.mock("./ProactiveConfig", () => ({
  default: ({ agentId }: { agentId: string }) => (
    <div>主动关心开关 {agentId}</div>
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
    "opens the tree, list and raw records for %s",
    async (agentId) => {
      render(<MemoryPanel {...common} area="library" agentId={agentId} />);
      expect(screen.getByText("主题树 " + agentId)).toBeVisible();
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "全部记忆" }));
      expect(screen.getByText("条目 " + agentId)).toBeVisible();
      await user.click(screen.getByRole("button", { name: "来源与记录" }));
      await user.click(screen.getByRole("button", { name: "原始素材" }));
      expect(screen.getByText("来源片段")).toBeVisible();
    },
  );
  it("groups secondary destinations and keeps all candidate states reachable", async () => {
    render(<MemoryPanel {...common} area="library" />);
    const nav = within(screen.getByRole("navigation", { name: "记忆库导航" }));
    const user = userEvent.setup();
    expect(nav.getByRole("button", { name: "记忆文档" })).toBeVisible();
    for (const name of ["用户画像", "用户档案", "强记忆"])
      expect(nav.queryByRole("button", { name })).toBeNull();
    const more = nav.getByRole("button", { name: "来源与记录" });
    await user.click(more);
    for (const name of ["对话记录", "原始素材", "整理记录"]) {
      expect(nav.getByRole("button", { name })).toBeVisible();
    }
    await user.keyboard("{Escape}");
    expect(more).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(nav.getByRole("button", { name: /记忆沉淀/ }));
    expect(screen.getByText("候选状态 all")).toBeVisible();
  });
  it("shows care and journal together for the selected expert", () => {
    render(<MemoryPanel {...common} area="care" />);
    expect(
      screen.getByRole("link", { name: "主动关心", current: "page" }),
    ).toBeVisible();
    expect(screen.getByText("主动关心开关 expert-a")).toBeVisible();
    expect(screen.getByText("日记内容 expert-a")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "情绪与关心" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "情绪日记" }),
    ).not.toBeInTheDocument();
  });
  it("keeps account-level terminal access usable without an expert", () => {
    render(<MemoryPanel {...common} area="mcp" agentId={null} />);
    expect(
      screen.getByRole("link", { name: "高级设置", current: "page" }),
    ).toBeVisible();
    const scope = within(screen.getByRole("radiogroup", { name: "设置范围" }));
    expect(scope.getByRole("radio", { name: "共享与接入" })).toBeChecked();
    expect(scope.queryByRole("radio", { name: "全局默认" })).toBeNull();
    expect(screen.getByText("终端凭据列表")).toBeVisible();
  });
  it("opens only global settings for a defaults-only user with no expert", () => {
    render(
      <MemoryPanel
        {...common}
        area="global"
        agentId={null}
        canUseMemory={false}
        canManageDefaults
      />,
    );
    expect(screen.getByText("默认保留规则")).toBeVisible();
    expect(screen.queryByRole("radiogroup", { name: "设置范围" })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "记忆库" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "共享与接入" }),
    ).not.toBeInTheDocument();
  });
});
