import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiMocks = vi.hoisted(() => ({
  getLoginSettings: vi.fn(),
  putLoginSettings: vi.fn(),
  putTencentConfig: vi.fn(),
  getTencentConfig: vi.fn(),
  getLinkedMembers: vi.fn(),
  putOauthProvider: vi.fn(),
  getOauthProvider: vi.fn(),
}));

vi.mock("@/api/modules/auth", () => ({
  authApi: {
    getLoginSettings: apiMocks.getLoginSettings,
    putLoginSettings: apiMocks.putLoginSettings,
  },
}));

vi.mock("@/api/modules/tencentCloudAuth", () => ({
  tencentCloudAuthApi: {
    getAdminConfig: apiMocks.getTencentConfig,
    putAdminConfig: apiMocks.putTencentConfig,
    getLinkedMembers: apiMocks.getLinkedMembers,
  },
}));

vi.mock("@/api/modules/sso", () => ({
  ssoApi: {
    getOauthProvider: apiMocks.getOauthProvider,
    putOauthProvider: apiMocks.putOauthProvider,
    testOauthProvider: vi.fn(),
    getOidcConfig: vi.fn(),
    putOidcConfig: vi.fn(),
    testOidcConfig: vi.fn(),
    getLdapConfig: vi.fn(),
    putLdapConfig: vi.fn(),
    testLdapConfig: vi.fn(),
  },
}));

vi.mock("@/hooks/useServerTimezone", () => ({
  useServerTimezone: () => "Asia/Shanghai",
}));

import LoginMethodsPanel from "./LoginMethodsPanel";

function baseMethods(tencentEnabled: boolean) {
  return [
    {
      kind: "local" as const,
      display_name: "",
      configured: true,
      enabled: true,
      can_manage: true,
    },
    {
      kind: "tencent_cloud" as const,
      display_name: "腾讯云",
      configured: true,
      enabled: tencentEnabled,
      can_manage: true,
    },
    {
      kind: "feishu" as const,
      display_name: "",
      configured: false,
      enabled: false,
      can_manage: true,
    },
    {
      kind: "wecom" as const,
      display_name: "",
      configured: false,
      enabled: false,
      can_manage: true,
    },
    {
      kind: "dingtalk" as const,
      display_name: "",
      configured: false,
      enabled: false,
      can_manage: true,
    },
    {
      kind: "oidc" as const,
      display_name: "",
      configured: false,
      enabled: false,
      can_manage: true,
    },
    {
      kind: "ldap" as const,
      display_name: "",
      configured: false,
      enabled: false,
      can_manage: true,
    },
    {
      kind: "passkey" as const,
      display_name: "",
      configured: false,
      enabled: false,
      can_manage: true,
    },
  ];
}

describe("LoginMethodsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.getLinkedMembers.mockResolvedValue({
      total: 0,
      accounts: [],
      members: [],
    });
    apiMocks.getOauthProvider.mockResolvedValue({
      kind: "feishu",
      enabled: false,
      display_name: "",
      client_id: "",
      has_client_secret: false,
      redirect_uri: "http://127.0.0.1:8089/api/auth/oauth/callback",
      extra: {},
    });
  });

  it("renders all login methods equally and unlocks local toggle after enabling Tencent Cloud", async () => {
    apiMocks.getLoginSettings
      .mockResolvedValueOnce({
        local_login_enabled: true,
        enabled_alternatives: [],
        methods: baseMethods(false),
        can_manage_local_login: true,
        can_manage_tencent_cloud: true,
      })
      .mockResolvedValueOnce({
        local_login_enabled: true,
        enabled_alternatives: [
          { kind: "tencent_cloud", display_name: "腾讯云" },
        ],
        methods: baseMethods(true),
        can_manage_local_login: true,
        can_manage_tencent_cloud: true,
      });
    apiMocks.putTencentConfig.mockResolvedValue({ enabled: true });

    render(
      <MemoryRouter>
        <LoginMethodsPanel />
      </MemoryRouter>,
    );

    const localToggle = await screen.findByTestId("toggle-local-login");
    const tencentToggle = await screen.findByTestId(
      "toggle-method-tencent_cloud",
    );

    expect(screen.getByTestId("login-method-card-feishu")).toBeInTheDocument();
    expect(screen.getByTestId("login-method-card-wecom")).toBeInTheDocument();
    expect(
      screen.getByTestId("login-method-card-dingtalk"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("login-method-card-oidc")).toBeInTheDocument();
    expect(screen.getByTestId("login-method-card-ldap")).toBeInTheDocument();
    expect(screen.queryByTestId("login-method-card-passkey")).toBeNull();

    await waitFor(() => {
      expect(localToggle).toHaveAttribute("aria-disabled", "true");
      expect(tencentToggle).not.toHaveAttribute("aria-disabled", "true");
      expect(tencentToggle).toHaveAttribute("aria-checked", "false");
    });

    fireEvent.click(tencentToggle);

    await waitFor(() => {
      expect(apiMocks.putTencentConfig).toHaveBeenCalledWith({ enabled: true });
      expect(screen.getByTestId("toggle-local-login")).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });
  });

  it("opens the config drawer when trying to enable an unconfigured SSO provider", async () => {
    apiMocks.getLoginSettings.mockResolvedValue({
      local_login_enabled: true,
      enabled_alternatives: [],
      methods: baseMethods(false),
      can_manage_local_login: true,
      can_manage_tencent_cloud: true,
    });

    render(
      <MemoryRouter>
        <LoginMethodsPanel />
      </MemoryRouter>,
    );

    const feishuToggle = await screen.findByTestId("toggle-method-feishu");
    fireEvent.click(feishuToggle);

    await waitFor(() => {
      expect(apiMocks.putOauthProvider).not.toHaveBeenCalled();
      expect(apiMocks.getOauthProvider).toHaveBeenCalledWith("feishu");
    });
  });
});
