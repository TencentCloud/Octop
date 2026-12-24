import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, vi } from "vitest";

vi.mock("../../Experts/components/EditAgentDrawer", () => ({
  default: () => null,
}));
vi.mock("../../Experts/components/TeamDrawer", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div role="dialog" aria-label="team-drawer" /> : null,
}));
vi.mock("../../Experts/components/CreateFromExpertDrawer", () => ({
  default: () => null,
}));
vi.mock("../../Settings/AdvancedSettings/BridgeSettings", () => ({
  default: ({ createOnly }: { createOnly?: boolean }) =>
    createOnly ? <div role="dialog" aria-label="cloud-drawer" /> : null,
}));
import type { OctopAgent } from "../../../context/AgentContext";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import MinimalAgentSessionNav from "./MinimalAgentSessionNav";
import SessionList from "./SessionList";

function agent(
  partial: Pick<OctopAgent, "agent_id" | "name"> &
    Partial<Pick<OctopAgent, "kind" | "bridge">>,
): OctopAgent {
  return {
    description: null,
    persona_mbti: null,
    default_model: null,
    system_prompt: null,
    template_name: null,
    state: "running",
    last_error: null,
    icon: null,
    icon_name: null,
    icon_url: null,
    color: null,
    config: {},
    ...partial,
  };
}

const agents = [
  agent({ agent_id: "local-expert", name: "本地专家" }),
  {
    ...agent({
      agent_id: "bridge:c1:expert",
      name: "云端专家",
      bridge: true,
    }),
    bridge_connection_name: "对端实验室",
  },
  agent({ agent_id: "local-team", name: "本地团队", kind: "team" }),
  agent({
    agent_id: "bridge:c1:team",
    name: "云端团队",
    kind: "team",
    bridge: true,
  }),
];

function renderList() {
  render(
    <MemoryRouter>
      <SessionList
        agents={agents}
        sessions={[]}
        activeId={null}
        activeAgentId="local-expert"
        hasMore={false}
        loadingMore={false}
        onLoadMore={() => undefined}
        onFetchAllSessions={() => undefined}
        onSelect={() => undefined}
        onAgentSelect={() => undefined}
        onNewChat={() => undefined}
        onDelete={() => undefined}
        onRename={() => undefined}
        onPin={() => undefined}
        onFork={() => undefined}
      />
    </MemoryRouter>,
  );
}

describe("MinimalAgentSessionNav nav scopes", () => {
  beforeEach(() => {
    vi.spyOn(octopThreadsApi, "list").mockResolvedValue([]);
  });

  it("filters the same expert, team, and cloud tabs", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <MinimalAgentSessionNav
          agents={agents}
          activeId={null}
          activeAgentId="local-expert"
          activeSessions={[]}
          onSelect={() => undefined}
          onAgentSelect={() => undefined}
          onNewChat={() => undefined}
          onDeleteActive={() => undefined}
          onRenameActive={() => undefined}
          onPinActive={() => undefined}
          onFork={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("本地专家")).toBeInTheDocument();
    expect(screen.getByText("云端专家")).toBeInTheDocument();
    expect(screen.queryByText("对端实验室")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("chat.remoteExpert.banner"),
    ).toBeInTheDocument();
    expect(screen.queryByText("本地团队")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "云端" }));
    expect(screen.getByText("云端专家")).toBeInTheDocument();
    expect(screen.getByText("云端团队")).toBeInTheDocument();
    expect(screen.queryByText("本地专家")).not.toBeInTheDocument();
    expect(screen.queryByText("本地团队")).not.toBeInTheDocument();
  });
});

describe("SessionList nav scopes", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows a pin mark and expands hidden experts in place", async () => {
    const user = userEvent.setup();
    const onAgentSelect = vi.fn();
    localStorage.setItem(
      "octop:pinned-experts",
      JSON.stringify(["local-expert"]),
    );
    localStorage.setItem(
      "octop:hidden-shared-experts",
      JSON.stringify(["shared-expert", "idle-expert"]),
    );
    const shared = {
      ...agent({ agent_id: "shared-expert", name: "共享专家" }),
      is_shared: true,
      is_owner: false,
    };
    render(
      <MemoryRouter>
        <SessionList
          agents={[
            agent({ agent_id: "local-expert", name: "本地专家" }),
            agent({ agent_id: "idle-expert", name: "闲置专家" }),
            shared,
          ]}
          sessions={[]}
          activeId={null}
          activeAgentId="local-expert"
          hasMore={false}
          loadingMore={false}
          onLoadMore={() => undefined}
          onFetchAllSessions={() => undefined}
          onSelect={() => undefined}
          onAgentSelect={onAgentSelect}
          onNewChat={() => undefined}
          onDelete={() => undefined}
          onRename={() => undefined}
          onPin={() => undefined}
          onFork={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTitle("chat.expertPin")).toBeInTheDocument();
    expect(screen.queryByText("共享专家")).not.toBeInTheDocument();
    expect(screen.queryByText("闲置专家")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "chat.expertListHidden" }),
    );
    expect(screen.getByText("共享专家")).toBeInTheDocument();
    expect(screen.getByText("闲置专家")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "chat.expertListHiddenCollapse" }),
    ).toHaveAttribute("aria-expanded", "true");

    await user.click(screen.getByText("共享专家"));
    expect(onAgentSelect).toHaveBeenCalledWith("shared-expert");
    expect(
      screen.getByRole("button", { name: "chat.expertListHiddenCollapse" }),
    ).toBeInTheDocument();
  });

  it("leaves the active hidden expert in the hidden group", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "octop:hidden-shared-experts",
      JSON.stringify(["idle-expert"]),
    );
    render(
      <MemoryRouter>
        <SessionList
          agents={[
            agent({ agent_id: "local-expert", name: "本地专家" }),
            agent({ agent_id: "idle-expert", name: "闲置专家" }),
          ]}
          sessions={[]}
          activeId={null}
          activeAgentId="idle-expert"
          hasMore={false}
          loadingMore={false}
          onLoadMore={() => undefined}
          onFetchAllSessions={() => undefined}
          onSelect={() => undefined}
          onAgentSelect={() => undefined}
          onNewChat={() => undefined}
          onDelete={() => undefined}
          onRename={() => undefined}
          onPin={() => undefined}
          onFork={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText("闲置专家")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", {
      name: "chat.expertListHidden",
    });
    expect(
      screen.getByText("本地专家").compareDocumentPosition(toggle) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(toggle);
    const hiddenName = screen.getByText("闲置专家");
    const collapse = screen.getByRole("button", {
      name: "chat.expertListHiddenCollapse",
    });
    expect(
      collapse.compareDocumentPosition(hiddenName) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("filters experts, teams, and cloud under the search box", async () => {
    const user = userEvent.setup();
    renderList();

    expect(screen.getByRole("tab", { name: "专家" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("本地专家")).toBeInTheDocument();
    expect(screen.getByText("云端专家")).toBeInTheDocument();
    expect(screen.queryByText("对端实验室")).not.toBeInTheDocument();
    expect(
      screen.getByLabelText("chat.remoteExpert.banner"),
    ).toBeInTheDocument();
    expect(screen.queryByText("本地团队")).not.toBeInTheDocument();
    expect(screen.queryByText("云端团队")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "团队" }));
    expect(screen.getByText("本地团队")).toBeInTheDocument();
    expect(screen.getByText("云端团队")).toBeInTheDocument();
    expect(screen.queryByText("本地专家")).not.toBeInTheDocument();
    expect(screen.queryByText("云端专家")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "云端" }));
    expect(screen.getByText("云端专家")).toBeInTheDocument();
    expect(screen.getByText("云端团队")).toBeInTheDocument();
    expect(screen.queryByText("本地专家")).not.toBeInTheDocument();
    expect(screen.queryByText("本地团队")).not.toBeInTheDocument();
  });

  it("opens a drawer for an empty team or cloud tab", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/chat"]}>
        <SessionList
          agents={[agent({ agent_id: "local-expert", name: "本地专家" })]}
          sessions={[]}
          activeId={null}
          activeAgentId="local-expert"
          hasMore={false}
          loadingMore={false}
          onLoadMore={() => undefined}
          onFetchAllSessions={() => undefined}
          onSelect={() => undefined}
          onAgentSelect={() => undefined}
          onNewChat={() => undefined}
          onDelete={() => undefined}
          onRename={() => undefined}
          onPin={() => undefined}
          onFork={() => undefined}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("tab", { name: "团队" }));
    expect(screen.getByText("还没有团队")).toBeInTheDocument();
    expect(
      screen.getByText("把几个专家组成团队，一起处理同一件事。"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "创建第一个团队" }));
    expect(
      await screen.findByRole("dialog", { name: "team-drawer" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "云端" }));
    expect(screen.getByText("还没有云端协同")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "添加云端" }));
    expect(
      await screen.findByRole("dialog", { name: "cloud-drawer" }),
    ).toBeInTheDocument();
  });

  it("hides aborted label in session rows while keeping failed label", () => {
    render(
      <MemoryRouter initialEntries={["/chat"]}>
        <SessionList
          agents={[agent({ agent_id: "local-expert", name: "本地专家" })]}
          sessions={[
            {
              id: "thr_aborted",
              threadId: "thr_aborted",
              name: "已中止的对话",
              updatedAt: null,
              channelType: "dashboard",
              lastTurn: {
                id: "t1",
                status: "aborted",
                phase: "ended",
                resume_count: 0,
              },
            },
            {
              id: "thr_failed",
              threadId: "thr_failed",
              name: "失败的对话",
              updatedAt: null,
              channelType: "dashboard",
              lastTurn: {
                id: "t2",
                status: "failed",
                phase: "ended",
                resume_count: 0,
              },
            },
          ]}
          activeId={null}
          activeAgentId="local-expert"
          hasMore={false}
          loadingMore={false}
          onLoadMore={() => undefined}
          onFetchAllSessions={() => undefined}
          onSelect={() => undefined}
          onAgentSelect={() => undefined}
          onNewChat={() => undefined}
          onDelete={() => undefined}
          onRename={() => undefined}
          onPin={() => undefined}
          onFork={() => undefined}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByText("chat.turn.aborted")).toBeNull();
    expect(screen.getByText("chat.turn.failed")).toBeInTheDocument();
  });
});
