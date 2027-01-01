import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SecurityPolicy } from "@/api/modules/security";
import SecuritySettingsPage from "./index";

const getPolicyMock = vi.fn<() => Promise<SecurityPolicy>>();
const savePolicyMock = vi.fn();
const getDefaultsMock = vi.fn();

vi.mock("@/api/modules/security", () => ({
  securityApi: {
    getPolicy: () => getPolicyMock(),
    savePolicy: (body: unknown) => savePolicyMock(body),
    getDefaults: () => getDefaultsMock(),
  },
}));

const tStable = (key: string) => key;
const selectTabStable = vi.fn();
const gatedResult = {
  user: { id: 1, is_admin: true, permissions: ["security_pii"] },
  allowedTabs: [{ key: "pii", labelKey: "security.tabPii" }],
  activeTab: "pii",
  forbidden: false,
  selectTab: selectTabStable,
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: tStable }),
}));

vi.mock("@/hooks/useGatedSearchTabs", () => ({
  useGatedSearchTabs: () => gatedResult,
}));

vi.mock("@/utils/message", () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("./AuditLogPanel", () => ({ default: () => null }));
vi.mock("./HitlToolsPicker", () => ({ default: () => null }));
vi.mock("./ToolGuardRulesPanel", () => ({ default: () => null }));

function basePolicy(detectPersonal?: boolean): SecurityPolicy {
  return {
    hitl: { enabled: false, tools: [], allowed_decisions: ["approve"] },
    filesystem: { enabled: true, rules: [] },
    pii: {
      enabled: true,
      strategy: "mask",
      surfaces: ["input", "output", "tool_results"],
      ...(detectPersonal !== undefined
        ? { detect_personal_info: detectPersonal }
        : {}),
    },
    skill_scan: { mode: "warn" },
    tool_guard: { enabled: true, mode: "warn" },
  };
}

describe("SecuritySettingsPage PII tab", () => {
  beforeEach(() => {
    getPolicyMock.mockReset();
    savePolicyMock.mockReset();
    getDefaultsMock.mockResolvedValue({
      hitl_tools: [],
      hitl_tool_catalog: [],
      tool_guard_rules: [],
    });
  });

  it("shows and persists detect_personal_info when supported by the backend", async () => {
    getPolicyMock.mockResolvedValueOnce(basePolicy(true));
    savePolicyMock.mockResolvedValueOnce(basePolicy(false));

    render(<SecuritySettingsPage />);

    await waitFor(() => {
      expect(screen.getByText("security.piiDetectPersonal")).toBeTruthy();
    });

    const switches = screen.getAllByRole("switch");
    // Second switch inside the PII tab is pii_detect_personal.
    fireEvent.click(switches[1]);
    fireEvent.click(screen.getByRole("button", { name: "security.saveAll" }));

    await waitFor(() => {
      expect(savePolicyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          pii: expect.objectContaining({ detect_personal_info: false }),
        }),
      );
    });
  });

  it("hides and omits detect_personal_info when backend does not expose it", async () => {
    getPolicyMock.mockResolvedValueOnce(basePolicy(undefined));
    savePolicyMock.mockResolvedValueOnce(basePolicy(undefined));

    render(<SecuritySettingsPage />);

    await waitFor(() => {
      expect(screen.getByText("security.piiEnable")).toBeTruthy();
    });

    expect(screen.queryByText("security.piiDetectPersonal")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "security.saveAll" }));

    await waitFor(() => {
      expect(savePolicyMock).toHaveBeenCalledTimes(1);
    });
    const sent = savePolicyMock.mock.calls[0]?.[0] as {
      pii?: Record<string, unknown>;
    };
    expect(sent.pii).not.toHaveProperty("detect_personal_info");
  });
});
