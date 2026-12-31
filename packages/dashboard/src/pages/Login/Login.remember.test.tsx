import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/context/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));

vi.mock("@/api/modules/auth", () => ({
  authApi: {
    getAuthStatus: () => Promise.resolve({ setup_required: false }),
    getOauthStatus: () => Promise.resolve({ providers: [] }),
    getCaptcha: () => Promise.resolve({ provider: "none" }),
    getLdapStatus: () => Promise.resolve({ enabled: false, display_name: "" }),
    getPasskeyLoginStatus: () => Promise.resolve({ passwordless_login: false }),
  },
}));

vi.mock("@/utils/locale", () => ({
  applyGuestLocale: () => Promise.resolve(),
  applyUserLocale: () => Promise.resolve(),
}));

vi.mock("./CaptchaField", () => ({
  default: () => null,
}));

import LoginPage from "./index";

describe("Login remember-me checkbox", () => {
  it("renders checked by default", () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    const checkbox = screen.getByRole("checkbox", {
      name: /login\.remember|记住登录状态|Remember me/,
    });
    expect(checkbox).toBeChecked();
    expect(
      screen.getByPlaceholderText(
        /login\.username|用户名或邮箱|username or email/i,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        /login\.usernameHint|可用安装时设置|set during setup/i,
      ),
    ).not.toBeInTheDocument();
  });

  it("always renders the white wordmark on the dark login screen even in light mode", () => {
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    expect(screen.getByAltText("Octop")).toHaveAttribute(
      "src",
      expect.stringContaining("logo_horizontal_white.png"),
    );
  });
});
