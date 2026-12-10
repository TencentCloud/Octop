import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/chat",
  chatSidebarOpen: true,
  setChatSidebarOpen: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useLocation: () => ({ pathname: state.pathname }),
  useNavigate: () => state.navigate,
  Routes: ({ children }: { children: ReactNode }) => children,
  Route: ({ path, element }: { path: string; element: ReactNode }) =>
    path === state.pathname ? element : null,
}));

vi.mock("../Sidebar", () => ({ default: () => <aside /> }));

vi.mock("../../components/PageLoading", () => ({
  default: () => <div data-testid="page-loading" />,
}));

vi.mock("../../context/ServiceRestartContext", () => ({
  ServiceRestartProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../../context/BackupOperationContext", () => ({
  BackupOperationProvider: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../../context/LayoutModeContext", () => ({
  useLayoutMode: () => ({ layoutMode: "classic" }),
}));

vi.mock("../../components/PwaUpdatePrompt", () => ({ default: () => null }));
vi.mock("../../components/PwaInstallPrompt", () => ({
  PwaAutoPrompt: () => null,
}));
vi.mock("../../components/RequirePermission", () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../utils/permissions", () => ({
  routeNeedsPermission: () => false,
}));

vi.mock("../../routes", () => ({
  routeConfigs: [
    { path: "/chat", useWrapper: true },
    { path: "/tasks", element: <div data-testid="tasks-page" /> },
  ],
  resolveSelectedKey: (path: string) => path.slice(1),
  FULLSCREEN_PATHS: new Set(["/chat"]),
  MOBILE_FULLSCREEN_PATHS: new Set(["/chat"]),
  SELF_HEADER_PATHS: new Set(["/chat"]),
  isWorkbenchPath: () => false,
}));

vi.mock("../../pages/Chat", () => ({
  default: () => <div data-testid="chat-page" />,
}));

vi.mock("../../pages/Control/Workbench", () => ({
  default: () => <div data-testid="workbench-page" />,
}));

vi.mock("../../pages/Chat/hooks/useChatSidebarState", () => ({
  useChatSidebarOpen: () => [state.chatSidebarOpen, state.setChatSidebarOpen],
}));

vi.mock("../../pages/Chat/chatRailEvents", () => ({
  EXPAND_CHAT_RAIL_EVENT: "octop:expand-chat-rail",
}));

vi.mock("../../hooks/useIsMobile", () => ({ useIsMobile: () => false }));
vi.mock("../../hooks/useKeyboardOffset", () => ({
  useKeyboardOffset: () => undefined,
}));
vi.mock("../../hooks/useDashboardPushToast", () => ({
  useDashboardPushToast: () => undefined,
}));
vi.mock("../../hooks/useDesktopChrome", () => ({
  useDesktopChromeStyle: () => null,
}));
vi.mock("../../hooks/useWindowFullscreen", () => ({
  useWindowFullscreen: () => false,
}));
vi.mock("../../hooks/useRailShortcuts", () => ({
  useRailShortcuts: () => undefined,
}));

import MainLayout from "./index";

beforeEach(() => {
  state.pathname = "/chat";
  state.chatSidebarOpen = true;
  vi.clearAllMocks();
  localStorage.clear();
});

afterEach(cleanup);

describe("左侧导航接缝", () => {
  it("展开时接缝是整条拖拽线，没有收起按钮", () => {
    const { container } = render(<MainLayout />);

    const grip = screen.getByRole("separator", { name: "调整导航栏宽度" });
    expect(grip).toHaveAttribute("data-slot", "rail-edge-resize-grip");
    expect(grip.className).toContain("inset-y-0");
    expect(
      container.querySelector('[data-slot="rail-edge-line"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-slot="rail-edge"] button'),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "展开对话历史" }),
    ).not.toBeInTheDocument();
  });

  it("列表收起时接缝也不提供对话历史按钮", () => {
    state.chatSidebarOpen = false;
    render(<MainLayout />);

    expect(
      screen.getByRole("separator", { name: "调整导航栏宽度" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "展开对话历史" }),
    ).not.toBeInTheDocument();
  });

  it("导航收起时接缝不放展开按钮，拖过极限可以再拉开", () => {
    localStorage.setItem("octop:sidebar:collapsed", "true");
    const { container } = render(<MainLayout />);
    expect(
      screen.queryByRole("button", { name: "展开导航栏" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("separator", { name: "调整导航栏宽度" }),
    ).toBeInTheDocument();
    expect(container.querySelector('[data-slot="rail-edge"]')).toBeTruthy();
    expect(
      container.querySelector('[data-slot="rail-edge-line"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-slot="rail-edge"] button'),
    ).toBeNull();
  });

  it("对话历史收起时标记内容区需要左侧间距", () => {
    state.chatSidebarOpen = false;
    const { container } = render(<MainLayout />);
    expect(container.querySelector(".octop-window-shell")).toHaveAttribute(
      "data-chat-rail",
      "closed",
    );
  });

  it("对话历史展开时内容区贴住历史栏", () => {
    state.chatSidebarOpen = true;
    const { container } = render(<MainLayout />);
    expect(container.querySelector(".octop-window-shell")).toHaveAttribute(
      "data-chat-rail",
      "open",
    );
  });

  it("不在对话路由上时不提供展开对话历史", () => {
    state.pathname = "/tasks";
    state.chatSidebarOpen = false;
    render(<MainLayout />);
    expect(
      screen.queryByRole("button", { name: /展开对话历史|收起对话历史/ }),
    ).toBeNull();
  });
});
