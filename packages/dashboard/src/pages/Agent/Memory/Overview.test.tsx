import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import {
  makeAtom,
  listAtomsResp,
  statsCountsFixture,
  statsGrowthFixture,
} from "@/test/memoryFixtures";

vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 600, height: 240 }}>{children}</div>
    ),
  };
});

vi.mock("@/api/modules/memoryDashboard", () => ({
  memoryDashboardApi: {
    statsCounts: vi.fn(),
    listAtoms: vi.fn(),
    listEntities: vi.fn(),
    terminalCurrentFocus: vi.fn(),
    listCandidates: vi.fn(),
    statsGrowth: vi.fn(),
    getExtractConfig: vi.fn(),
  },
}));

import { memoryDashboardApi } from "@/api/modules/memoryDashboard";
import Overview from "./Overview";

import { ManagedMemoryContext } from "./shared/managedMemory";

const api = vi.mocked(memoryDashboardApi, true);

const memoryConfig = {
  memory_enabled: true,
  extract_on_session_end: true,
  extract_trigger_mode: "idle" as const,
  extract_idle_seconds: 300,
  extract_interval_seconds: 21600,
};

function stubOverview() {
  api.listEntities.mockResolvedValue({ items: [], total: 0, has_more: false });
  api.listCandidates.mockResolvedValue({
    items: [],
    total: 0,
    has_more: false,
  });
  api.terminalCurrentFocus.mockResolvedValue({ items: [] });
  api.statsCounts.mockResolvedValue(statsCountsFixture());
  api.listAtoms.mockResolvedValue(
    listAtomsResp([makeAtom({ assertion: "评审先看真实账号。" })]),
  );
  api.statsGrowth.mockResolvedValue(statsGrowthFixture());
  api.getExtractConfig.mockResolvedValue(memoryConfig);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("<Overview />", () => {
  it("renders the pipeline, recent active memories and seven-day activity", async () => {
    stubOverview();
    const onViewAll = vi.fn();
    render(
      <Overview
        agentId="ZYWZTD"
        onViewAll={onViewAll}
        onBrowseEntities={vi.fn()}
      />,
    );

    await screen.findByText("记忆概览");
    expect(await screen.findByText("记忆运行中")).toBeInTheDocument();
    expect(await screen.findByText("评审先看真实账号。")).toBeVisible();
    expect(api.listAtoms).toHaveBeenCalledWith("ZYWZTD", {
      limit: 6,
      order_by: "created_at",
      order: "desc",
      include_deprecated: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "查看全部记忆" }));
    expect(onViewAll).toHaveBeenCalledOnce();
    expect(screen.getByText("记忆处理进度")).toBeInTheDocument();
    expect(screen.getByText("近 7 天对话轮次")).toBeInTheDocument();
    expect(screen.getByText("近 7 天记忆增长")).toBeInTheDocument();
    expect(screen.queryByText("记忆类型")).toBeNull();
    expect(screen.queryByRole("heading", { name: "记忆树" })).toBeNull();

    expect(api.statsGrowth).toHaveBeenCalledWith("ZYWZTD", 7);
    expect(api.getExtractConfig).toHaveBeenCalledWith("ZYWZTD");
  });

  it("keeps the two charts on the same selected date", async () => {
    stubOverview();
    render(<Overview agentId="ZYWZTD" />);
    const turns = await screen.findByRole("button", {
      name: "2026-06-24 · 2 轮",
    });
    const memories = screen.getByRole("button", { name: "2026-06-24 · 1 条" });
    fireEvent.click(memories);
    expect(memories).toHaveAttribute("aria-pressed", "true");
    expect(turns).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("2026-06-24")).toBeVisible();
  });

  it.each([true, false])(
    "shows tool availability for managed experts (enabled=%s)",
    async (enabled) => {
      stubOverview();
      api.getExtractConfig.mockResolvedValue({
        ...memoryConfig,
        memory_enabled: enabled,
      });
      api.statsCounts.mockResolvedValue(
        statsCountsFixture({ raw_events: 0, atoms: 0 }),
      );
      render(
        <ManagedMemoryContext.Provider value>
          <Overview agentId="managed" />
        </ManagedMemoryContext.Provider>,
      );
      expect(
        await screen.findByText(enabled ? "仅记忆工具" : "记忆工具已关闭"),
      ).toBeVisible();
      expect(screen.getByText(/托管专家不会自动收集/)).toBeVisible();
      expect(screen.queryByText("记忆运行中")).toBeNull();
      expect(screen.queryByText(/系统会自动捕获素材/)).toBeNull();
    },
  );

  it("shows the disabled memory state", async () => {
    stubOverview();
    api.getExtractConfig.mockResolvedValue({
      ...memoryConfig,
      memory_enabled: false,
    });
    render(<Overview agentId="ZYWZTD" />);
    expect(await screen.findByText("记忆已关闭")).toBeInTheDocument();
  });

  it("keeps memory enabled for responses from an older API process", async () => {
    stubOverview();
    const { memory_enabled: _legacyMissingField, ...legacyConfig } =
      memoryConfig;
    api.getExtractConfig.mockResolvedValue(legacyConfig);
    render(<Overview agentId="ZYWZTD" />);
    expect(await screen.findByText("记忆运行中")).toBeInTheDocument();
  });

  it("supports pipeline and settings navigation", async () => {
    stubOverview();
    const onViewConversations = vi.fn();
    const onReviewCandidates = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <Overview
        agentId="ZYWZTD"
        onViewConversations={onViewConversations}
        onReviewCandidates={onReviewCandidates}
        onOpenSettings={onOpenSettings}
      />,
    );

    await screen.findByText("记忆处理进度");
    fireEvent.click(await screen.findByRole("button", { name: /对话记忆/ }));
    fireEvent.click(screen.getByRole("button", { name: /待处理/ }));
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(onViewConversations).toHaveBeenCalledOnce();
    expect(onReviewCandidates).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("isolates partial endpoint failures", async () => {
    api.statsCounts.mockRejectedValue(new Error("counts"));
    api.listAtoms.mockRejectedValue(new Error("network"));
    api.statsGrowth.mockRejectedValue(new Error("growth"));
    api.getExtractConfig.mockRejectedValue(new Error("config"));
    render(<Overview agentId="ZYWZTD" />);

    await screen.findByText("记忆概览");
    expect(await screen.findByText("暂时无法读取最近记忆。")).toBeVisible();
    api.listAtoms.mockResolvedValue(listAtomsResp([]));
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText(/还没有在用的长期记忆/)).toBeVisible();
    expect(screen.getByText("近 7 天暂无对话轮次")).toBeInTheDocument();
    expect(screen.getByText("近 7 天暂无新增")).toBeInTheDocument();
  });

  it("refreshes all overview sources", async () => {
    stubOverview();
    render(<Overview agentId="ZYWZTD" />);
    await waitFor(() => expect(api.statsCounts).toHaveBeenCalledOnce());
    const refreshBtn = screen.getByRole("button", { name: "刷新" });
    await waitFor(() => expect(refreshBtn).toBeEnabled());
    fireEvent.click(refreshBtn);
    await waitFor(() => expect(api.statsCounts).toHaveBeenCalledTimes(2));
    expect(api.getExtractConfig).toHaveBeenCalledTimes(2);
  });
});
