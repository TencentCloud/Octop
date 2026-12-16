import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useSearchParams } from "react-router-dom";
import { Network } from "lucide-react";
import PageShell from "../../../layouts/PageShell";
import TabBar, { type TabBarItem } from "../../../components/TabLabel/TabBar";
import { TabPanelHeader } from "../../Settings/AdvancedSettings/TabPanelHeader";
import tabStyles from "../../Settings/AdvancedSettings/tabContent.module.less";
import RolesPanel from "./RolesPanel";
import GroupsPanel from "./GroupsPanel";
import UsersListPanel from "./UsersListPanel";
import SsoPanel from "./SsoPanel";
import LdapPanel from "./LdapPanel";
import OauthProviderCard from "./OauthProviderCard";
import { OAUTH_APP_PROVIDERS, type OauthAppKind } from "./oauthProviders";
import ForbiddenPage from "../../../components/ForbiddenPage";
import { useGatedSearchTabs } from "../../../hooks/useGatedSearchTabs";
import { USERS_TAB_PERMISSIONS } from "../../../utils/permissions";
import feishuIcon from "../../../assets/channels/feishu.svg";
import wecomIcon from "../../../assets/channels/wecom.svg";
import dingtalkIcon from "../../../assets/channels/dingtalk.svg";
import openidIcon from "../../../assets/providers/openid.svg";
import styles from "./index.module.less";

type TabKey = "local" | "roles" | "groups" | OauthAppKind | "oidc" | "ldap";

const OAUTH_BRAND_ICONS: Record<OauthAppKind, string> = {
  feishu: feishuIcon,
  wecom: wecomIcon,
  dingtalk: dingtalkIcon,
};

function BrandPanelIcon({ src, size = 22 }: { src: string; size?: number }) {
  return <img src={src} alt="" width={size} height={size} draggable={false} />;
}

const TABS: TabBarItem<TabKey>[] = [
  { key: "local", labelKey: "adminUsers.tabLocal" },
  { key: "roles", labelKey: "adminUsers.tabRoles" },
  { key: "groups", labelKey: "adminUsers.tabGroups" },
  { key: "feishu", labelKey: "adminUsers.tabFeishu" },
  { key: "wecom", labelKey: "adminUsers.tabWecom" },
  { key: "dingtalk", labelKey: "adminUsers.tabDingtalk" },
  { key: "oidc", labelKey: "adminUsers.tabOidc" },
  { key: "ldap", labelKey: "adminUsers.tabLdap" },
];

function parseTab(raw: string | null): TabKey {
  if (raw === "roles") return "roles";
  if (raw === "groups") return "groups";
  if (
    raw === "feishu" ||
    raw === "wecom" ||
    raw === "dingtalk" ||
    raw === "oidc" ||
    raw === "ldap"
  ) {
    return raw;
  }
  // Legacy bookmark: combined SSO tab → OIDC.
  if (raw === "sso") return "oidc";
  return "local";
}

function OauthTabPanel({ kind }: { kind: OauthAppKind }) {
  const { t } = useTranslation();
  const provider = useMemo(
    () => OAUTH_APP_PROVIDERS.find((item) => item.kind === kind),
    [kind],
  );
  if (!provider) return null;

  return (
    <div className={`${tabStyles.panelShell} ${styles.ssoPanel}`}>
      <TabPanelHeader
        icon={<BrandPanelIcon src={OAUTH_BRAND_ICONS[kind]} />}
        title={t(provider.titleKey)}
        description={t(provider.descKey)}
      />
      <div className={tabStyles.panelBody}>
        <OauthProviderCard provider={provider} standalone />
      </div>
    </div>
  );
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
  const { allowedTabs, activeTab, forbidden, selectTab } = useGatedSearchTabs({
    tabs: TABS,
    tabPermissions: USERS_TAB_PERMISSIONS,
    parseTab,
    querylessKey: "local",
  });

  if (forbidden) return <ForbiddenPage />;

  let body: ReactNode = <UsersListPanel />;
  if (activeTab === "roles") {
    body = <RolesPanel />;
  } else if (activeTab === "groups") {
    body = <GroupsPanel />;
  } else if (activeTab === "oidc") {
    body = (
      <div className={`${tabStyles.panelShell} ${styles.ssoPanel}`}>
        <TabPanelHeader
          icon={<BrandPanelIcon src={openidIcon} />}
          title={t("adminSso.oidcTitle")}
          description={t("adminSso.oidcDesc")}
        />
        <div className={tabStyles.panelBody}>
          <SsoPanel />
        </div>
      </div>
    );
  } else if (activeTab === "ldap") {
    body = (
      <div className={`${tabStyles.panelShell} ${styles.ssoPanel}`}>
        <TabPanelHeader
          icon={<Network size={22} />}
          title={t("adminSso.ldapTitle")}
          description={t("adminSso.ldapDesc")}
        />
        <div className={tabStyles.panelBody}>
          <LdapPanel />
        </div>
      </div>
    );
  } else if (
    activeTab === "feishu" ||
    activeTab === "wecom" ||
    activeTab === "dingtalk"
  ) {
    body = <OauthTabPanel kind={activeTab} />;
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
