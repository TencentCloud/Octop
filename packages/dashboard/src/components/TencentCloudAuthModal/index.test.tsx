import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import TencentCloudAuthModal from "./index";

const loginWithCam = vi.fn();
const startOauthLogin = vi.fn();

vi.mock("../../api/modules/tencentCloudAuth", () => ({
  tencentCloudAuthApi: {
    startOauthLogin: (...args: unknown[]) => startOauthLogin(...args),
    completeOauthLogin: vi.fn(),
    loginWithCam: (...args: unknown[]) => loginWithCam(...args),
    startOauthBind: vi.fn(),
    completeOauthBind: vi.fn(),
    bindCam: vi.fn(),
    refreshAccount: vi.fn(),
    unbindAccount: vi.fn(),
    importFromTccli: vi.fn(),
  },
}));

describe("TencentCloudAuthModal", () => {
  it("defaults to OAuth tab and hides CAM tab when allowCam is false", () => {
    render(
      <TencentCloudAuthModal
        open
        mode="login"
        allowOauth
        allowCam={false}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByText(
        /tencentAuth\.oauthStartBtn|前往腾讯云登录|Open Tencent Cloud sign-in/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/tencentAuth\.tabCam|CAM 凭证登录|CAM credentials/),
    ).not.toBeInTheDocument();
  });

  it("submits CAM AK/SK credentials on login mode", async () => {
    const onLoginSuccess = vi.fn();
    loginWithCam.mockResolvedValue({
      access_token: "jwt-token",
      token_type: "Bearer",
      expires_in: 3600,
      user: {
        id: 2,
        username: "cam_10001",
        role: "user",
        display_name: "CAM",
        locale: "zh",
        permissions: ["cloud"],
      },
    });

    render(
      <TencentCloudAuthModal
        open
        mode="login"
        allowOauth
        allowCam
        onClose={vi.fn()}
        onLoginSuccess={onLoginSuccess}
      />,
    );

    fireEvent.click(
      screen.getByText(/tencentAuth\.tabCam|CAM 凭证登录|CAM credentials/),
    );
    fireEvent.change(screen.getByPlaceholderText("AKID..."), {
      target: { value: "AKID_SUB_TEST" },
    });
    const passwordInput = document.querySelector<HTMLInputElement>(
      'input[type="password"]',
    );
    expect(passwordInput).not.toBeNull();
    fireEvent.change(passwordInput!, { target: { value: "SK_SUB_TEST" } });

    fireEvent.click(
      screen.getByRole("button", {
        name: /tencentAuth\.camLoginBtn|验证并登录|Verify & sign in/,
      }),
    );

    await waitFor(() => {
      expect(loginWithCam).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: "cam_aksk",
          secret_id: "AKID_SUB_TEST",
          secret_key: "SK_SUB_TEST",
        }),
      );
      expect(onLoginSuccess).toHaveBeenCalledTimes(1);
    });
  });

  it("renders connected root UIN and identity details in bind mode", () => {
    render(
      <TencentCloudAuthModal
        open
        mode="bind"
        status={{
          authorized: true,
          state: "valid",
          auth_mode: "cam_aksk",
          can_refresh: false,
          secret_id_masked: "AKID****1234",
          sso_linked: true,
          can_unbind_sso: true,
          identity: {
            account_id: "100012345678",
            user_id: "100099990001",
            principal_id: "100099990001",
            arn: "qcs::cam::uin/100012345678:uin/100099990001",
            identity_type: "CAMSubUser",
          },
        }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText("100012345678")).toBeInTheDocument();
    expect(screen.getByText("AKID****1234")).toBeInTheDocument();
  });
});
