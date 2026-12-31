import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// UsersListPanel's import graph reaches react-pdf, which needs DOMMatrix.
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));

vi.mock("@/api/modules/preferences", () => ({
  preferencesApi: {
    get: vi.fn(),
  },
}));

vi.mock("@/api/modules/userRoles", async () => {
  const actual = await vi.importActual<
    typeof import("@/api/modules/userRoles")
  >("@/api/modules/userRoles");
  return {
    ...actual,
    userRolesApi: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      uploadAvatar: vi.fn(),
      deleteAvatar: vi.fn(),
    },
  };
});

vi.mock("@/api/request", () => ({
  request: vi.fn(),
}));

vi.mock("@/utils/agentBackendForm", async () => {
  const actual = await vi.importActual<
    typeof import("../../Experts/components/agentBackendForm")
  >("@/utils/agentBackendForm");
  return {
    ...actual,
    fetchFilesystemDefaults: vi.fn(),
  };
});

import { preferencesApi } from "@/api/modules/preferences";
import { userRolesApi, type UserRole } from "@/api/modules/userRoles";
import { request } from "@/api/request";
import { fetchFilesystemDefaults } from "@/utils/agentBackendForm";
import RolesPanel, { buildRolePatchPayload } from "./RolesPanel";

const ROLE_FIXTURE: UserRole = {
  user_role_id: "analyst",
  user_role_name: "Analyst",
  description: "Read-only analyst",
  system_role: "user",
  permissions: ["browser", "channels"],
  policies: [
    { name: "token_quota", value: "5000000" },
    { name: "max_agents", value: "3" },
  ],
  deletable: true,
  immutable: false,
  workspace_root_dir: null,
  token_quota: 5_000_000,
  token_period: null,
  max_agents: 3,
  allowed_backend_types: null,
  default_backend_type: null,
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
};

describe("buildRolePatchPayload", () => {
  const initialValues = {
    name: "Analyst",
    description: "Read-only analyst",
    permissions: ["browser", "channels"],
    limit_workspace_root: false,
    limit_token_quota: true,
    token_quota: 5_000_000,
    token_period: "lifetime",
    limit_max_agents: true,
    max_agents: 3,
    limit_allowed_backend_types: false,
    default_backend_type: undefined,
  };

  it("omits permissions and policies when only name or description changed", () => {
    const payload = buildRolePatchPayload(
      {
        ...initialValues,
        name: "Senior Analyst",
        description: "Updated description",
      },
      initialValues,
      { workspaceRootAllowed: true },
    );

    expect(payload).toEqual({
      user_role_name: "Senior Analyst",
      description: "Updated description",
    });
    expect("permissions" in payload).toBe(false);
    expect("policies" in payload).toBe(false);
  });

  it("includes only permissions when permissions changed but policies did not", () => {
    const payload = buildRolePatchPayload(
      {
        ...initialValues,
        permissions: ["browser", "channels", "desktop"],
      },
      initialValues,
      { workspaceRootAllowed: true },
    );

    expect(payload).toEqual({
      user_role_name: "Analyst",
      description: "Read-only analyst",
      permissions: ["browser", "channels", "desktop"],
    });
    expect("policies" in payload).toBe(false);
  });

  it("includes only policies when a policy field changed", () => {
    const payload = buildRolePatchPayload(
      {
        ...initialValues,
        token_quota: 10_000_000,
      },
      initialValues,
      { workspaceRootAllowed: true },
    );

    expect(payload).toEqual({
      user_role_name: "Analyst",
      description: "Read-only analyst",
      policies: [
        { name: "token_quota", value: "10000000" },
        { name: "max_agents", value: "3" },
      ],
    });
    expect("permissions" in payload).toBe(false);
  });

  it("encodes a daily token period into the role policy value", () => {
    const payload = buildRolePatchPayload(
      {
        ...initialValues,
        token_period: "daily",
      },
      initialValues,
      { workspaceRootAllowed: true },
    );

    expect(payload).toEqual({
      user_role_name: "Analyst",
      description: "Read-only analyst",
      policies: [
        { name: "token_quota", value: "5000000:daily" },
        { name: "max_agents", value: "3" },
      ],
    });
  });
});

describe("RolesPanel edit drawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(preferencesApi.get).mockResolvedValue({
      sidebar_nav: null,
    } as never);
    vi.mocked(userRolesApi.list).mockResolvedValue([ROLE_FIXTURE]);
    vi.mocked(userRolesApi.update).mockResolvedValue({
      ...ROLE_FIXTURE,
      user_role_name: "Lead Analyst",
    });
    vi.mocked(request).mockImplementation(async (url: string) => {
      if (url === "/users/permissions") {
        return [
          { key: "browser", category: "nav", label: "Browser" },
          { key: "channels", category: "nav", label: "Channels" },
        ];
      }
      return [];
    });
    vi.mocked(fetchFilesystemDefaults).mockResolvedValue({
      tree_root: "/",
      browse_roots: ["/"],
      in_container: false,
    } as never);
  });

  it("renaming a role does not send permissions or policies in PATCH payload", async () => {
    const user = userEvent.setup();
    render(<RolesPanel />);

    const editButton = await screen.findByRole("button", {
      name: "common.edit",
    });
    await user.click(editButton);

    const nameInput = await screen.findByDisplayValue("Analyst");
    fireEvent.change(nameInput, { target: { value: "Lead Analyst" } });

    await user.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(userRolesApi.update).toHaveBeenCalledTimes(1);
    });
    expect(userRolesApi.update).toHaveBeenCalledWith("analyst", {
      user_role_name: "Lead Analyst",
      description: "Read-only analyst",
    });
  }, 15_000);
});
