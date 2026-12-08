import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OctopUser } from "../api/modules/auth";
import { CurrentUserProvider } from "../hooks/useCurrentUser";
import RequirePermission from "./RequirePermission";

const setUser = vi.fn();

function renderGuard(pathname: string, user: OctopUser | null) {
  return render(
    <MemoryRouter initialEntries={[pathname]}>
      <CurrentUserProvider user={user} setUser={setUser}>
        <RequirePermission>
          <div data-testid="protected-content">Allowed</div>
        </RequirePermission>
      </CurrentUserProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  setUser.mockClear();
});

describe("RequirePermission", () => {
  it("用户信息尚未加载时展示加载状态且不渲染受保护内容", () => {
    const { container } = renderGuard("/admin/users", null);
    expect(container.querySelector('[data-slot="spin"]')).not.toBeNull();
    expect(screen.queryByTestId("protected-content")).toBeNull();
  });

  it("普通用户缺少路径权限时展示无权限页", () => {
    const user = {
      id: "u1",
      username: "alice",
      role: "user",
      permissions: ["tasks"],
    } as OctopUser;

    renderGuard("/admin/users", user);
    expect(screen.queryByTestId("protected-content")).toBeNull();
    expect(screen.getByText("common.noPermission")).toBeInTheDocument();
  });

  it("具备对应模块权限或管理员角色时正常渲染子内容", () => {
    const permittedUser = {
      id: "u2",
      username: "bob",
      role: "user",
      permissions: ["tasks"],
    } as OctopUser;

    const { unmount } = renderGuard("/tasks", permittedUser);
    expect(screen.getByTestId("protected-content")).toHaveTextContent(
      "Allowed",
    );
    unmount();

    const adminUser = {
      id: "u3",
      username: "admin",
      role: "admin",
      permissions: [],
    } as OctopUser;

    renderGuard("/admin/users", adminUser);
    expect(screen.getByTestId("protected-content")).toHaveTextContent(
      "Allowed",
    );
  });
});
