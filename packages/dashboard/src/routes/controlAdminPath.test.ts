import { describe, expect, it } from "vitest";
import {
  ADVANCED_TAB_PERMISSIONS,
  canAccessPath,
  NAV_PERMISSIONS,
  pathPermissionKeys,
  PERM,
} from "../utils/permissions";
import { isWorkbenchPath, resolveSelectedKey, routeConfigs } from "./index";

describe("pathPermissionKeys", () => {
  it("allows only the relevant routes for the optional limited roles", () => {
    const packages = { role: "user", permissions: ["skill_packages_use"] };
    const privateBases = {
      role: "user",
      permissions: ["knowledge_bases_private"],
    };
    expect(canAccessPath(packages, "/skill-packages")).toBe(true);
    expect(canAccessPath(packages, "/personalization/skills")).toBe(true);
    expect(canAccessPath(packages, "/knowledge-bases")).toBe(false);
    expect(canAccessPath(privateBases, "/knowledge-bases")).toBe(true);
    expect(canAccessPath(privateBases, "/skill-packages")).toBe(false);
    expect(canAccessPath(privateBases, "/admin/advanced")).toBe(false);
  });

  it("matches workbench and legacy aliases", () => {
    expect(isWorkbenchPath("/workbench")).toBe(true);
    expect(pathPermissionKeys("/live-control")).toEqual([...PERM.desktop]);
    expect(pathPermissionKeys("/workbench")).toEqual([...PERM.workbench]);
    expect(pathPermissionKeys("/workbench/terminal")).toEqual([
      ...PERM.terminal,
    ]);
    expect(pathPermissionKeys("/workbench/browser")).toEqual([...PERM.browser]);
    expect(pathPermissionKeys("/workbench/cloud")).toEqual([...PERM.cloud]);
    expect(pathPermissionKeys("/terminal")).toEqual([...PERM.terminal]);
    expect(pathPermissionKeys("/remote-browser")).toEqual([...PERM.browser]);
  });

  it("matches remote desktop hub tabs and acp", () => {
    expect(pathPermissionKeys("/remote-desktop")).toEqual([
      "desktop",
      "mobile",
    ]);
    expect(pathPermissionKeys("/remote-desktop/desktop")).toEqual([
      ...PERM.desktop,
    ]);
    expect(pathPermissionKeys("/remote-desktop/phone")).toEqual([
      ...PERM.mobile,
    ]);
    expect(pathPermissionKeys("/remote-phone")).toEqual([...PERM.mobile]);
    expect(pathPermissionKeys("/acp")).toBe("admin");
  });

  it("keeps sso on users page, not advanced", () => {
    expect(pathPermissionKeys("/admin/users")).toEqual([...PERM.usersPage]);
    expect(pathPermissionKeys("/admin/advanced")).toEqual([
      ...PERM.advancedPage,
    ]);
    expect([...PERM.advancedPage]).not.toContain("sso");
    expect(NAV_PERMISSIONS["admin-users"]).toEqual(PERM.usersPage);
    expect(NAV_PERMISSIONS["admin-advanced"]).toEqual(PERM.advancedPage);
    expect(ADVANCED_TAB_PERMISSIONS.captcha).toBe("captcha");
    expect("bridge" in ADVANCED_TAB_PERMISSIONS).toBe(false);
    expect(pathPermissionKeys("/bridge")).toEqual([...PERM.bridge]);
    expect(NAV_PERMISSIONS.bridge).toEqual(PERM.bridge);
    expect([...PERM.advancedPage]).toContain("captcha");
  });

  it("keeps voice and search on models page, not advanced", () => {
    expect(pathPermissionKeys("/admin/models")).toEqual([...PERM.modelsPage]);
    expect(pathPermissionKeys("/admin/voice")).toEqual([...PERM.modelsPage]);
    expect([...PERM.modelsPage]).toContain("voice");
    expect([...PERM.modelsPage]).toContain("search");
    expect([...PERM.advancedPage]).not.toContain("voice");
    expect([...PERM.advancedPage]).not.toContain("search");
    expect(NAV_PERMISSIONS.models).toEqual(PERM.modelsPage);
  });

  it("does not gate common pages", () => {
    expect(pathPermissionKeys("/chat")).toBeNull();
    expect(pathPermissionKeys("/personalization/acp")).toBeNull();
  });

  it("gates cloud collab behind the bridge permission", () => {
    expect(NAV_PERMISSIONS.devices).toEqual(PERM.bridge);
    expect(pathPermissionKeys("/bridge/devices")).toEqual(["bridge"]);
    expect(pathPermissionKeys("/bridge")).toEqual(["bridge"]);
    expect(pathPermissionKeys("/bridge/settings")).toEqual(["bridge"]);
  });

  it("gates ungrouped pages except chat", () => {
    expect(pathPermissionKeys("/experts")).toEqual([...PERM.experts]);
    expect(pathPermissionKeys("/tasks")).toEqual([...PERM.tasks]);
    expect(pathPermissionKeys("/token-usage")).toEqual([...PERM.tokenUsage]);
    const user = { role: "user", permissions: ["experts"] };
    expect(canAccessPath(user, "/experts")).toBe(true);
    expect(canAccessPath(user, "/tasks")).toBe(false);
    expect(canAccessPath(user, "/chat")).toBe(true);
  });

  it("gates settings modules", () => {
    expect(pathPermissionKeys("/connectors")).toEqual([...PERM.connectors]);
    expect(pathPermissionKeys("/skill-packages")).toEqual([
      ...PERM.skillPackages,
    ]);
    expect(pathPermissionKeys("/personalization/skills")).toEqual([
      "skills",
      "skill_builtin",
      "skill_market",
      "skill_packages_use",
    ]);
    expect(pathPermissionKeys("/personalization/channels")).toEqual([
      ...PERM.channels,
    ]);
    expect(pathPermissionKeys("/personalization/tools")).toEqual([
      ...PERM.tools,
    ]);
    expect(pathPermissionKeys("/personalization/plugins")).toEqual([
      ...PERM.agentPlugins,
    ]);
    expect(pathPermissionKeys("/personalization/memory")).toEqual([
      ...PERM.memory,
      ...PERM.memoryDefaults,
    ]);
    expect(pathPermissionKeys("/memory")).toEqual([...PERM.memory]);
    expect(NAV_PERMISSIONS.personalization).toEqual(PERM.personalization);
    expect(pathPermissionKeys("/knowledge-bases")).toEqual([
      ...PERM.knowledgeBasesPage,
    ]);
    expect([...PERM.advancedPage]).not.toContain("knowledge_settings");
  });

  it("keeps terminal access under Memory permissions and Personalization", () => {
    for (const path of ["/personalization/memory/mcp", "/tokens"]) {
      expect(pathPermissionKeys(path)).toEqual([...PERM.memory]);
      expect(resolveSelectedKey(path)).toBe("personalization");
    }
  });

  it("isolates global defaults from expert and account memory", () => {
    const defaultsOnly = { role: "user", permissions: ["memory_defaults"] };
    const memoryOnly = { role: "user", permissions: ["memory"] };
    const globalPath = "/personalization/memory/settings/global";
    expect(canAccessPath(defaultsOnly, globalPath)).toBe(true);
    expect(
      canAccessPath(defaultsOnly, "/personalization/memory/settings"),
    ).toBe(true);
    expect(canAccessPath(memoryOnly, "/personalization/memory/settings")).toBe(
      true,
    );
    expect(canAccessPath(memoryOnly, globalPath)).toBe(false);
    for (const path of [
      "/personalization/memory/conversations",
      "/personalization/memory/settings/care",
      "/personalization/memory/care",
      "/personalization/memory/proactive",
      "/personalization/memory/episodes",
      "/personalization/memory/library/episodes",
      "/personalization/memory/settings/care/episodes",
      "/personalization/memory/mcp",
      "/tokens",
    ]) {
      expect(canAccessPath(defaultsOnly, path)).toBe(false);
      expect(canAccessPath(memoryOnly, path)).toBe(true);
    }
  });

  it("canAccessPath respects holder permissions", () => {
    const user = { role: "user", permissions: ["desktop"] };
    expect(canAccessPath(user, "/remote-desktop")).toBe(true);
    expect(canAccessPath(user, "/remote-desktop/desktop")).toBe(true);
    expect(canAccessPath(user, "/remote-desktop/phone")).toBe(false);
    expect(
      canAccessPath(
        { role: "user", permissions: ["mobile"] },
        "/remote-desktop/phone",
      ),
    ).toBe(true);
    expect(canAccessPath(user, "/admin/users")).toBe(false);
    expect(canAccessPath({ role: "admin", permissions: [] }, "/acp")).toBe(
      true,
    );
    expect(
      canAccessPath(
        { role: "user", permissions: ["knowledge_bases"] },
        "/knowledge-bases",
      ),
    ).toBe(true);
    expect(
      canAccessPath(
        { role: "user", permissions: ["knowledge_settings"] },
        "/knowledge-bases",
      ),
    ).toBe(true);
    expect(
      canAccessPath(
        { role: "user", permissions: ["knowledge_bases"] },
        "/admin/advanced",
      ),
    ).toBe(false);
  });
});

describe("unknown dashboard paths", () => {
  it("do not highlight a sidebar item", () => {
    expect(resolveSelectedKey("/does-not-exist")).toBe("");
  });

  it("are caught by the not-found route", () => {
    expect(routeConfigs.some((rc) => rc.path === "*")).toBe(true);
  });
});
