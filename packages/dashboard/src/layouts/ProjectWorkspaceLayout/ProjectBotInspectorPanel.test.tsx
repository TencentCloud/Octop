import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { OctopAgent } from "@/context/AgentContext";
import { ProjectBotInspectorPanel } from "./ProjectBotInspectorPanel";

const mockCronList = vi.hoisted(() => vi.fn(async () => []));
const mockListAtoms = vi.hoisted(() => vi.fn(async () => ({ items: [] })));
const mockCreateAtom = vi.hoisted(() =>
  vi.fn(async (_aid: string, body: { assertion: string }) => ({
    atom: {
      id: "atom-1",
      entity_id: "ent-1",
      candidate_id: "cand-1",
      assertion: body.assertion,
      verbatim_quote: body.assertion,
      importance: "medium",
      confidence: "high",
      deprecated_at: null,
      created_at: "2026-12-29T00:00:00Z",
      kind: "Preference",
    },
  })),
);
const mockListWorkspaceTree = vi.hoisted(() => vi.fn(async () => []));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string, opts?: Record<string, unknown>) => {
      if (!fallback) return _key;
      if (!opts) return fallback;
      return Object.entries(opts).reduce(
        (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
        fallback,
      );
    },
  }),
}));

vi.mock("@/api/modules/cronjob", () => ({
  octopCronApi: {
    list: mockCronList,
  },
}));

vi.mock("@/api/modules/memoryDashboard", () => ({
  isAtomDeprecated: (atom: { deprecated_at?: string | null }) =>
    atom.deprecated_at != null,
  memoryDashboardApi: {
    listAtoms: mockListAtoms,
    createAtom: mockCreateAtom,
  },
}));

vi.mock("@/pages/Agent/Workspace/components/workspaceDrawerApi", () => ({
  listWorkspaceTree: mockListWorkspaceTree,
}));

const BOT_AGENT: OctopAgent = {
  agent_id: "feishu-bot",
  name: "飞书bot",
  state: "running",
  icon_name: "Bot",
} as OctopAgent;

describe("ProjectBotInspectorPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCronList.mockResolvedValue([]);
    mockListAtoms.mockResolvedValue({ items: [] });
    mockListWorkspaceTree.mockResolvedValue([]);
  });

  it("renders profile header, switches tabs with Kettu empty states, and supports settings/close", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const onClose = vi.fn();
    const onOpenWorkspace = vi.fn();
    const onNavigate = vi.fn();

    render(
      <ProjectBotInspectorPanel
        agent={BOT_AGENT}
        threads={[]}
        onClose={onClose}
        onOpenSettings={onOpenSettings}
        onOpenWorkspace={onOpenWorkspace}
        onNavigate={onNavigate}
      />,
    );

    expect(screen.getByTestId("project-bot-inspector")).toBeInTheDocument();
    expect(screen.getByText("飞书bot")).toBeInTheDocument();
    expect(screen.getByText("空闲")).toBeInTheDocument();
    expect(screen.getByText("@feishu-bot")).toBeInTheDocument();

    expect(
      await screen.findByText("没有等你的事，也没有在做的活"),
    ).toBeInTheDocument();
    expect(screen.getByText("今天 0 · 没有在做的")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "设置" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "收起侧栏" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    // Memory tab
    await user.click(screen.getByRole("tab", { name: "记忆" }));
    expect(await screen.findByText("还没有记忆")).toBeInTheDocument();
    expect(screen.getByText("所有对话共用")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "记下第一条" }));
    await user.type(
      screen.getByPlaceholderText("写下一条偏好或约定…"),
      "回复尽量简洁",
    );
    await user.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(mockCreateAtom).toHaveBeenCalledWith("feishu-bot", {
        assertion: "回复尽量简洁",
        kind: "Preference",
      });
    });
    expect(await screen.findByText("回复尽量简洁")).toBeInTheDocument();

    // Files tab
    await user.click(screen.getByRole("tab", { name: "文件" }));
    expect(
      await screen.findByText("还没有文件。拖文件进来即可交给 飞书bot。"),
    ).toBeInTheDocument();
    expect(screen.getByText("0 个文件")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "打开工作区" }));
    expect(onOpenWorkspace).toHaveBeenCalledTimes(1);
  });
});
