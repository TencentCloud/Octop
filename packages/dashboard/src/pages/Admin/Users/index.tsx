import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router-dom";
import PageShell from "@/layouts/PageShell";
import TabBar, { type TabBarItem } from "@/components/TabLabel/TabBar";
import RolesPanel from "./RolesPanel";
import GroupsPanel from "./GroupsPanel";
import UsersListPanel from "./UsersListPanel";
import LoginMethodsPanel, {
  type DrawerProviderKind,
} from "./LoginMethodsPanel";
import ForbiddenPage from "@/components/ForbiddenPage";
import { useGatedSearchTabs } from "@/hooks/useGatedSearchTabs";
import { USERS_TAB_PERMISSIONS } from "@/utils/permissions";

type TabKey = "local" | "roles" | "groups" | "login";

const TABS: TabBarItem<TabKey>[] = [
  { key: "local", labelKey: "adminUsers.tabLocal" },
  { key: "roles", labelKey: "adminUsers.tabRoles" },
  { key: "groups", labelKey: "adminUsers.tabGroups" },
  { key: "login", labelKey: "adminUsers.tabLogin" },
];

const LEGACY_TAB_TO_PROVIDER: Record<string, DrawerProviderKind> = {
  feishu: "feishu",
  wecom: "wecom",
  dingtalk: "dingtalk",
  oidc: "oidc",
  sso: "oidc",
  ldap: "ldap",
  tencent: "tencent_cloud",
  tencent_cloud: "tencent_cloud",
};

function parseTab(raw: string | null): TabKey {
  if (raw === "roles") return "roles";
  if (raw === "groups") return "groups";
  if (raw === "login" || (raw !== null && raw in LEGACY_TAB_TO_PROVIDER)) {
    return "login";
  }
  return "local";
}

export default function AdminUsersPage() {
  const [searchParams] = useSearchParams();
  if (searchParams.get("tab") === "config") {
    return <Navigate to="/admin/advanced?tab=config" replace />;
  }
  return <AdminUsersPageBody />;
}

function AdminUsersPageBody() {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [initialProvider, setInitialProvider] =
    useState<DrawerProviderKind | null>(() => {
      const rawTab = searchParams.get("tab");
      const rawProvider = searchParams.get("provider");
      if (rawTab && rawTab in LEGACY_TAB_TO_PROVIDER) {
        return LEGACY_TAB_TO_PROVIDER[rawTab];
      }
      if (rawProvider && rawProvider in LEGACY_TAB_TO_PROVIDER) {
        return LEGACY_TAB_TO_PROVIDER[rawProvider];
      }
      return null;
    });

  const { allowedTabs, activeTab, forbidden, selectTab } = useGatedSearchTabs({
    tabs: TABS,
    tabPermissions: USERS_TAB_PERMISSIONS,
    parseTab,
    querylessKey: "local",
  });

  // Rewrite legacy SSO tab bookmarks (?tab=feishu, ?tab=ldap, ?tab=tencent…)
  // onto ?tab=login while keeping the requested provider drawer open.
  useEffect(() => {
    const rawTab = searchParams.get("tab");
    const rawProvider = searchParams.get("provider");
    const matched =
      (rawTab && LEGACY_TAB_TO_PROVIDER[rawTab]) ||
      (rawProvider && LEGACY_TAB_TO_PROVIDER[rawProvider]) ||
      null;
    if (!matched) return;
    setInitialProvider(matched);
    const next = new URLSearchParams(searchParams);
    next.set("tab", "login");
    next.delete("provider");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const clearInitialProvider = useCallback(() => {
    setInitialProvider(null);
  }, []);

  if (forbidden) return <ForbiddenPage />;

  let body: ReactNode = <UsersListPanel />;
  if (activeTab === "roles") {
    body = <RolesPanel />;
  } else if (activeTab === "groups") {
    body = <GroupsPanel />;
  } else if (activeTab === "login") {
    body = (
      <LoginMethodsPanel
        initialProvider={initialProvider}
        onInitialProviderHandled={clearInitialProvider}
      />
    );
  }

  return (
    <PageShell.Tabbed
      pinBody
      title={t("pageShell.adminUsers.title")}
      subtitle={t("pageShell.adminUsers.subtitle")}
      tabBar={
        <TabBar
          plain
          tabs={allowedTabs}
          activeKey={activeTab}
          onChange={selectTab}
        />
      }
    >
      {body}
    </PageShell.Tabbed>
  );
}
