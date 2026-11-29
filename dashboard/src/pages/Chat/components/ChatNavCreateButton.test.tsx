import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { vi } from "vitest";
import type { OctopUser } from "../../../api/modules/auth";
import { CurrentUserProvider } from "../../../hooks/useCurrentUser";
import { ChatNavCreateButton, ChatNavScopeEmpty } from "./ChatNavScopeTabs";
import type { ChatNavScope } from "../utils/chatNavScope";

const PERMITTED_USER: OctopUser = {
  id: 1,
  username: "tester",
  role: "user",
  display_name: null,
  locale: "en",
  permissions: ["experts"],
};

const DENIED_USER: OctopUser = {
  ...PERMITTED_USER,
  permissions: [],
};

const ADMIN_USER: OctopUser = {
  ...PERMITTED_USER,
  role: "admin",
  permissions: [],
};

function renderWithUser(user: OctopUser, child: ReactNode) {
  render(
    <CurrentUserProvider user={user} setUser={vi.fn()}>
      {child}
    </CurrentUserProvider>,
  );
}

function renderButton(
  scope: ChatNavScope,
  onCreate = () => undefined,
  user = PERMITTED_USER,
) {
  renderWithUser(
    user,
    <ChatNavCreateButton scope={scope} onCreate={onCreate} />,
  );
}

function renderEmpty(
  scope: ChatNavScope,
  onCreate = () => undefined,
  user = PERMITTED_USER,
) {
  renderWithUser(user, <ChatNavScopeEmpty scope={scope} onCreate={onCreate} />);
}

describe("ChatNavCreateButton", () => {
  it("opens the new-expert drawer from the experts tab", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    renderButton("experts", onCreate);
    await user.click(screen.getByRole("button", { name: "创建专家" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("opens the team drawer from the teams tab", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    renderButton("teams", onCreate);
    await user.click(screen.getByRole("button", { name: "创建团队" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("opens the cloud drawer from the cloud tab", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    renderButton("cloud", onCreate);
    await user.click(screen.getByRole("button", { name: "添加云端" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("hides expert and team creation without the experts permission", () => {
    renderButton("experts", undefined, DENIED_USER);
    expect(
      screen.queryByRole("button", { name: "创建专家" }),
    ).not.toBeInTheDocument();

    renderButton("teams", undefined, DENIED_USER);
    expect(
      screen.queryByRole("button", { name: "创建团队" }),
    ).not.toBeInTheDocument();
  });

  it("keeps cloud creation independent of the experts permission", () => {
    renderButton("cloud", undefined, DENIED_USER);
    expect(
      screen.getByRole("button", { name: "添加云端" }),
    ).toBeInTheDocument();
  });

  it("lets an admin create experts without an explicit permission list", () => {
    renderButton("experts", undefined, ADMIN_USER);
    expect(
      screen.getByRole("button", { name: "创建专家" }),
    ).toBeInTheDocument();
  });
});

describe("ChatNavScopeEmpty", () => {
  it("hides the empty-state create link without the experts permission", () => {
    renderEmpty("experts", undefined, DENIED_USER);
    expect(screen.getByText("还没有专家")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "chat.createExpert" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the empty-state create link for a permitted user", () => {
    renderEmpty("experts");
    expect(
      screen.getByRole("button", { name: "chat.createExpert" }),
    ).toBeInTheDocument();
  });
});
