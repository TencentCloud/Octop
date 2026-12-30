import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  localLoginEnabled: true,
  ldapEnabled: false,
  tencentEnabled: false,
}));

vi.mock("@/context/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));

vi.mock("@/api/modules/auth", () => ({
  authApi: {
    getAuthStatus: () =>
      Promise.resolve({
        setup_required: false,
        local_account: false,
        local_login_enabled: state.localLoginEnabled,
      }),
    getOauthStatus: () => Promise.resolve({ providers: [] }),
    getCaptcha: () => Promise.resolve({ provider: "none" }),
    getLdapStatus: () =>
      Promise.resolve({
        enabled: state.ldapEnabled,
        display_name: "Corp LDAP",
      }),
    getPasskeyLoginStatus: () => Promise.resolve({ passwordless_login: false }),
  },
  isMfaChallenge: () => false,
}));

vi.mock("@/api/modules/tencentCloudAuth", () => ({
  tencentCloudAuthApi: {
    getLoginStatus: () =>
      Promise.resolve({
        enabled: state.tencentEnabled,
        display_name: "腾讯云",
        allow_oauth: true,
        allow_cam: true,
        oauth_flow: "tccli",
      }),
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

function renderLogin() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe("Login page built-in login toggle", () => {
  it("hides username/password form when built-in login is disabled and LDAP is off", async () => {
    state.localLoginEnabled = false;
    state.ldapEnabled = false;
    state.tencentEnabled = true;

    renderLogin();

    await waitFor(() => {
      expect(screen.getByTestId("login-tencent-cloud")).toBeInTheDocument();
      expect(
        screen.getByTestId("login-external-only-hint"),
      ).toBeInTheDocument();
    });

    expect(document.querySelector('input[name="username"]')).toBeNull();
    expect(document.querySelector('input[name="password"]')).toBeNull();
    expect(screen.queryByTestId("login-forgot-password-toggle")).toBeNull();
  });

  it("keeps username/password inputs for LDAP when built-in login is disabled and LDAP is on", async () => {
    state.localLoginEnabled = false;
    state.ldapEnabled = true;
    state.tencentEnabled = false;

    renderLogin();

    await waitFor(() => {
      expect(screen.getByText("login.ldapOnlyHint")).toBeInTheDocument();
      expect(document.querySelector('input[name="username"]')).not.toBeNull();
      expect(document.querySelector('input[name="password"]')).not.toBeNull();
      expect(screen.queryByTestId("login-forgot-password-toggle")).toBeNull();
      expect(screen.queryByTestId("login-external-only-hint")).toBeNull();
    });
  });
});
