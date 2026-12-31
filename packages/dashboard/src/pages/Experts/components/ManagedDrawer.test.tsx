import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { App } from "@octop/ui";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { request } from "@/api/request";
import ManagedDrawer from "./ManagedDrawer";

vi.mock("@/api/request", async (original) => ({
  ...(await original<typeof import("@/api/request")>()),
  request: vi.fn(),
}));
vi.mock("@/hooks/useAcpSessionModes", () => ({
  useAcpSessionModes: () => [],
}));
vi.mock("./RootDirSelect", () => ({
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (s: string) => void;
  }) => (
    <input
      aria-label="workspace"
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));
vi.mock("./ManagedRunnerPicker", () => ({
  default: ({
    value,
    onChange,
  }: {
    value?: string;
    onChange?: (s: string) => void;
  }) => (
    <input
      aria-label="runner"
      value={value ?? ""}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

function renderDrawer() {
  render(
    <MemoryRouter>
      <App>
        <ManagedDrawer open onClose={vi.fn()} onCreated={vi.fn()} />
      </App>
    </MemoryRouter>,
  );
}

describe("ManagedDrawer workspace default", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(request).mockImplementation(async (path) => {
      if (path === "/managed-agents/template")
        return { files: [], quick_prompts: [], home: "/home/old" };
      if (path.startsWith("/filesystem/defaults?agent_id=")) {
        const id = decodeURIComponent(path.split("=")[1]);
        return { default_agent_workspace: `/jail/.octop/workspaces/${id}` };
      }
      if (path === "/managed-agents") return { agent_id: "CUSTOM1" };
      if (path.includes("/acp"))
        return { runners: { opencode: { enabled: true } } };
      if (path.includes("skill-packages")) return [];
      if (path === "/user-groups/audience")
        return { user_count: 1, group_count: 0 };
      if (path === "/user-groups") return [];
      return {};
    });
  });

  it("displays the server default and leaves automatic allocation to the server", async () => {
    renderDrawer();
    fireEvent.change(
      screen.getByPlaceholderText("experts.customIdPlaceholder"),
      { target: { value: "CUSTOM1" } },
    );
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "workspace" })).toHaveValue(
        "/jail/.octop/workspaces/CUSTOM1",
      ),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "runner" }), {
      target: { value: "opencode" },
    });
    fireEvent.change(screen.getByLabelText("experts.agentName"), {
      target: { value: "Managed expert" },
    });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "experts.managed.create" }),
      ),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/managed-agents",
        expect.objectContaining({
          body: expect.stringContaining('"workspace_dir":""'),
        }),
      ),
    );
  });

  it("does not overwrite a manually chosen path when the ID changes", async () => {
    renderDrawer();
    const workspace = screen.getByRole("textbox", { name: "workspace" });
    await waitFor(() => expect(workspace).not.toHaveValue(""));
    fireEvent.change(workspace, { target: { value: "/jail/my-project" } });
    fireEvent.change(
      screen.getByPlaceholderText("experts.customIdPlaceholder"),
      { target: { value: "CUSTOM1" } },
    );
    await act(async () => {});
    expect(workspace).toHaveValue("/jail/my-project");
    fireEvent.change(screen.getByRole("textbox", { name: "runner" }), {
      target: { value: "opencode" },
    });
    fireEvent.change(screen.getByLabelText("experts.agentName"), {
      target: { value: "Managed expert" },
    });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "experts.managed.create" }),
      ),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/managed-agents",
        expect.objectContaining({
          body: expect.stringContaining('"workspace_dir":"/jail/my-project"'),
        }),
      ),
    );
  });

  it("still submits a server-allocated workspace if the preview request fails", async () => {
    const original = vi.mocked(request).getMockImplementation()!;
    vi.mocked(request).mockImplementation(async (path, ...args) => {
      if (path.startsWith("/filesystem/defaults?agent_id="))
        throw new Error("unavailable");
      return original(path, ...args);
    });
    renderDrawer();
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        expect.stringMatching(/^\/filesystem\/defaults\?agent_id=/),
      ),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "runner" }), {
      target: { value: "opencode" },
    });
    fireEvent.change(screen.getByLabelText("experts.agentName"), {
      target: { value: "Managed expert" },
    });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "experts.managed.create" }),
      ),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/managed-agents",
        expect.objectContaining({
          body: expect.stringContaining('"workspace_dir":""'),
        }),
      ),
    );
  });
});
