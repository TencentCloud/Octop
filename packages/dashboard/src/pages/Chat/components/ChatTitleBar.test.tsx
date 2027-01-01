import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { modal } from "@/utils/modal";
import ChatTitleBar, { ChatSidePanelToggle } from "./ChatTitleBar";
import type { Session } from "../hooks/useSessions";

vi.mock("@/utils/modal", () => ({
  modal: { confirm: vi.fn() },
}));

const session: Session = {
  id: "s1",
  name: "Weekly recap",
  threadId: "t1",
  updatedAt: null,
  channelType: "web",
};

const noop = vi.fn();

describe("ChatTitleBar", () => {
  it.each([
    ["短标题", "Weekly recap"],
    ["超长标题", "很长的会话标题".repeat(80)],
  ])("将%s右侧的编辑和更多放在标题旁", (_label, title) => {
    render(
      <ChatTitleBar
        session={session}
        title={title}
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        sideSlot={<ChatSidePanelToggle open={false} onToggle={noop} />}
      />,
    );

    const heading = screen.getByRole("heading", { name: title });
    const edit = screen.getByRole("button", { name: "common.edit" });
    const more = screen.getByRole("button", { name: "更多" });
    const toggle = screen.getByRole("button", { name: "展开侧栏" });
    const actions = edit.parentElement;
    const left = heading.closest('[data-slot="chat-title-left"]');

    expect(actions).toHaveAttribute("data-slot", "chat-title-actions");
    expect(actions).toContainElement(more);
    expect(left).toContainElement(edit);
    expect(left).toContainElement(more);
    expect(heading.compareDocumentPosition(actions as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(actions?.parentElement).toHaveAttribute(
      "data-slot",
      "chat-title-cluster",
    );
    expect(actions?.parentElement?.parentElement).toBe(left);
    expect(left?.parentElement).toHaveAttribute("data-slot", "chat-title-bar");
    expect(left?.nextElementSibling).toContainElement(toggle);
    expect(heading).toHaveAttribute("title", title);
    expect(edit).toBeVisible();
    expect(more).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("通过样式约束让标题旁操作默认隐藏、悬停显示，并省略过长标题", () => {
    const { container } = render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        sideSlot={<ChatSidePanelToggle open={false} onToggle={noop} />}
      />,
    );

    const titleBar = container.querySelector('[data-slot="chat-title-bar"]');
    const left = container.querySelector('[data-slot="chat-title-left"]');
    const channel = container.querySelector('[data-slot="chat-title-channel"]');
    const actions = container.querySelector('[data-slot="chat-title-actions"]');
    const edit = screen.getByRole("button", { name: "common.edit" });
    const toggle = screen.getByRole("button", { name: "展开侧栏" });
    const heading = screen.getByRole("heading", { name: "Weekly recap" });

    expect(titleBar).toHaveClass("flex", "px-3");
    expect(toggle.parentElement).toHaveClass(
      "me-[max(0px,calc(var(--window-controls-inset-end,0px)-12px))]",
    );
    expect(titleBar?.className).not.toContain("window-controls-inset-end");
    expect(channel).toHaveClass(
      "inline-flex",
      "size-7",
      "items-center",
      "justify-center",
      "text-muted-foreground",
    );
    expect(channel?.querySelector("img, svg")).toHaveClass("size-4");
    expect(toggle).toHaveClass("size-7", "text-muted-foreground");
    expect(edit).toHaveClass("size-7", "text-muted-foreground");
    expect(edit.querySelector("svg")).toHaveClass("size-4");
    expect(titleBar?.className).not.toMatch(/\bmax-w-/);
    expect(left).toHaveClass("flex-1", "min-w-0", "group/title-left");
    expect(left?.className).not.toMatch(/\bmax-w-|\bm-\d/);
    expect(actions).toHaveClass(
      "flex",
      "absolute",
      "inset-s-full",
      "shrink-0",
      "opacity-0",
      "pointer-events-none",
      "group-hover/title-left:opacity-100",
      "group-hover/title-left:pointer-events-auto",
      "group-focus-within/title-left:opacity-100",
    );
    expect(edit.className).not.toMatch(
      /(?:^|\s)(?:opacity-0|pointer-events-none|invisible)(?:\s|$)/,
    );
    expect(heading).toHaveClass(
      "min-w-0",
      "text-ellipsis",
      "whitespace-nowrap",
      "m-0",
    );

    fireEvent.click(edit);
    const input = screen.getByRole("textbox");
    expect(input).toHaveClass("min-w-0");
    expect(actions).toHaveClass("opacity-100", "pointer-events-auto");

    const source = readFileSync(resolve(__dirname, "ChatTitleBar.tsx"), "utf8");
    expect(source).toContain('placement="bottomRight"');
  });

  it("leaves window dragging to the single bounded shell region", () => {
    const { container } = render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    expect(container.querySelector(".octop-desktop-drag")).toBeNull();
  });

  it("shows a compact share icon beside an owner's contributed title", () => {
    render(
      <ChatTitleBar
        session={{ ...session, contributed: true, owned: true }}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    const heading = screen.getByRole("heading", { name: "Weekly recap" });
    const badge = screen.getByLabelText(/sharedResource\.shared|已共享|Shared/);
    const more = screen.getByRole("button", { name: "更多" });
    expect(badge.querySelector("svg")).not.toBeNull();
    expect(badge).not.toHaveTextContent(/已共享|Shared|sharedResource/);
    expect(heading.compareDocumentPosition(badge)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(badge.compareDocumentPosition(more)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("shows only a share icon for a session shared with the viewer", () => {
    render(
      <ChatTitleBar
        session={{ ...session, contributed: true, owned: false }}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    const mark = screen.getByLabelText("chat.sharedSession");
    expect(mark.querySelector("svg")).not.toBeNull();
    expect(mark).not.toHaveTextContent(/已共享|Shared|sharedResource/);
  });

  it("shows a team badge next to the title for group chats", () => {
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        isTeam
      />,
    );

    expect(screen.getByLabelText("chat.teamBadge")).toBeInTheDocument();
  });

  it("shows the cloud flag next to a remote conversation title", () => {
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        isTeam
        agent={{
          bridge: true,
          bridge_connection_name: "云端实验室",
          bridge_connection_icon: "cloudy",
        }}
      />,
    );

    const flag = screen.getByLabelText(/Peer expert|对端专家|remoteExpert/);
    expect(flag.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("云端实验室")).toBeInTheDocument();
  });

  it("keeps icon and fallback text when the connection name is empty", () => {
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        agent={{ bridge: true }}
      />,
    );

    const flag = screen.getByLabelText(/Peer expert|对端专家|remoteExpert/);
    expect(flag.querySelector("svg")).not.toBeNull();
    expect(flag).toHaveTextContent(/对端|Peer|remoteExpert\.flag/);
  });

  it("编辑时保留操作组，禁用重复编辑，并可失焦保存后打开更多菜单", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={onRename}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    const edit = screen.getByRole("button", { name: "common.edit" });
    const more = screen.getByRole("button", { name: "更多" });
    const actions = edit.parentElement;
    await user.click(edit);
    const input = screen.getByRole("textbox");
    expect(input).toHaveFocus();
    expect(edit).toBeDisabled();
    expect(edit).toBeVisible();
    expect(more).toBeEnabled();
    expect(more).toBeVisible();
    expect(actions).toContainElement(edit);
    expect(actions).toContainElement(more);
    expect(actions).not.toContainElement(input);

    fireEvent.change(input, { target: { value: "  Renamed recap  " } });
    await user.click(edit);
    expect(screen.getByRole("textbox")).toBe(input);
    expect(onRename).not.toHaveBeenCalled();

    await user.click(more);
    expect(onRename).toHaveBeenCalledExactlyOnceWith("s1", "Renamed recap");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(edit).toBeEnabled();
    await waitFor(() =>
      expect(screen.getByRole("menuitem", { name: "置顶" })).toBeVisible(),
    );
    expect(screen.getByRole("menuitem", { name: "分叉" })).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: "common.delete" }),
    ).toBeVisible();
    expect(
      screen.getByRole("switch", { name: "chat.collapseThinking" }),
    ).toBeVisible();
  });

  it("按 Enter 保存去除首尾空白的新标题", () => {
    const onRename = vi.fn();
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={onRename}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "  Renamed recap  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledExactlyOnceWith("s1", "Renamed recap");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "common.edit" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "更多" })).toBeVisible();
  });

  it("按 Escape 取消重命名并保留操作组", () => {
    const onRename = vi.fn();
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={onRename}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "Cancelled recap" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Weekly recap" })).toBeVisible();
    expect(screen.getByRole("button", { name: "更多" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    expect(screen.getByRole("textbox")).toHaveValue("Weekly recap");
  });

  it.each([false, true])("更多菜单保留置顶切换：pinned=%s", async (pinned) => {
    const onPin = vi.fn();
    render(
      <ChatTitleBar
        session={{ ...session, pinned }}
        title="Weekly recap"
        onRename={noop}
        onPin={onPin}
        onFork={noop}
        onDelete={noop}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: pinned ? "取消置顶" : "置顶",
      }),
    );
    expect(onPin).toHaveBeenCalledExactlyOnceWith("s1", !pinned);
  });

  it.each([false, true])(
    "更多菜单保留分叉及禁用提示：disabled=%s",
    async (disabled) => {
      const onFork = vi.fn();
      render(
        <ChatTitleBar
          session={session}
          title="Weekly recap"
          onRename={noop}
          onPin={noop}
          onFork={onFork}
          onDelete={noop}
          forkDisabled={disabled}
          forkDisabledHint="当前不可分叉"
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "更多" }));
      const fork = await screen.findByRole("menuitem", { name: "分叉" });
      fireEvent.click(fork);
      if (disabled) {
        expect(fork).toHaveAttribute("aria-disabled", "true");
        expect(fork).toHaveAttribute("title", "当前不可分叉");
        expect(onFork).not.toHaveBeenCalled();
      } else {
        expect(onFork).toHaveBeenCalledExactlyOnceWith("s1");
      }
    },
  );

  it.each([false, true])(
    "更多菜单删除前要求确认：compact=%s",
    async (compact) => {
      const onDelete = vi.fn().mockResolvedValue(true);
      const destroy = vi.fn();
      vi.mocked(modal.confirm).mockImplementationOnce((config) => {
        render(<>{config.footer as ReactNode}</>);
        return { destroy } as ReturnType<typeof modal.confirm>;
      });
      render(
        <ChatTitleBar
          session={session}
          title="Weekly recap"
          onRename={noop}
          onPin={noop}
          onFork={noop}
          onDelete={onDelete}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "更多" }));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "common.delete" }),
      );
      expect(
        screen.getByRole("button", { name: "common.cancel" }),
      ).toBeVisible();
      expect(onDelete).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", {
          name: compact
            ? "chat.deleteSessionAndCompact"
            : "chat.deleteSessionOnly",
        }),
      );
      await waitFor(() =>
        expect(onDelete).toHaveBeenCalledExactlyOnceWith("s1", compact),
      );
      await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
    },
  );

  it("更多菜单可以打开只读分享", async () => {
    const onShare = vi.fn();
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        onShare={onShare}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "分享链接" }));
    expect(onShare).toHaveBeenCalledOnce();
  });

  it("别人的会话不提供分享链接", async () => {
    render(
      <ChatTitleBar
        session={{ ...session, owned: false }}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
        onShare={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    await screen.findByRole("menuitem", { name: "置顶" });
    expect(
      screen.queryByRole("menuitem", { name: "分享链接" }),
    ).not.toBeInTheDocument();
  });

  it("waits for the IME to finish before committing a rename", () => {
    const onRename = vi.fn();
    render(
      <ChatTitleBar
        session={session}
        title="Weekly recap"
        onRename={onRename}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));
    const input = screen.getByDisplayValue("Weekly recap");
    fireEvent.change(input, { target: { value: "周报 zhou" } });

    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Enter", keyCode: 13 });
    expect(onRename).toHaveBeenCalledWith("s1", "周报 zhou");
  });

  it("uses compact sizing and spacing in inline mode", () => {
    const { container } = render(
      <ChatTitleBar
        inline
        session={session}
        title="Weekly recap"
        onRename={noop}
        onPin={noop}
        onFork={noop}
        onDelete={noop}
      />,
    );

    const left = container.querySelector('[data-slot="chat-title-left"]');
    const channel = container.querySelector('[data-slot="chat-title-channel"]');
    const actions = container.querySelector('[data-slot="chat-title-actions"]');
    const heading = screen.getByRole("heading", { name: "Weekly recap" });
    const edit = screen.getByRole("button", { name: "common.edit" });
    const more = screen.getByRole("button", { name: "更多" });

    expect(left).toHaveClass("gap-1.5", "pe-13");
    expect(channel).toHaveClass("size-3.5");
    expect(channel?.querySelector("img, svg")).toHaveClass("size-3.5");
    expect(heading).toHaveClass("text-[13px]");
    expect(actions).toHaveClass("gap-0.5", "ps-0.5");
    expect(edit).toHaveClass("size-6");
    expect(edit.querySelector("svg")).toHaveClass("size-3.5");
    expect(more).toHaveClass("size-6");
    expect(more.querySelector("svg")).toHaveClass("size-3.5");
  });
});
