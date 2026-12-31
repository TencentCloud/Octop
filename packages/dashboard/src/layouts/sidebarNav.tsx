import { memoryPaths } from "../routes/memoryPaths";
import type { ReactNode } from "react";
import {
  Monitor,
  MessageSquareText,
  Timer,
  SlidersHorizontal,
  Waypoints,
  Link2,
  ChartNetwork,
  Cpu,
  Users as UsersIcon,
  Activity,
  Share2,
  Cloudy,
  Sparkles,
  Puzzle,
  Package,
  HardDrive,
  GraduationCap,
  Shield,
  PanelsTopLeft,
  Blocks,
  Kanban,
  LayoutGrid,
  Compass,
  Rocket,
  Terminal,
  Bot,
  Layers,
  Gauge,
  Globe,
  ClipboardList,
  Radar,
} from "lucide-react";
import type { OctopUser } from "../api/modules/auth";
import type { PluginAppItem } from "../api/modules/plugins";
import { navAllowed, userCan } from "../utils/permissions";

/** Fits the wider locale. "Storage Management" plus icon and padding; Chinese is shorter. */
export const EXPANDED_WIDTH = 220;
export const COLLAPSED_WIDTH = 56;

const iconSize = 16;
const iconStroke = 1.75;

const PERSONALIZATION_NAV_TABS = [
  { key: "skills", path: "/personalization/skills" },
  { key: "subagents", path: "/personalization/subagents" },
  { key: "tools", path: "/personalization/tools" },
  { key: "agent_plugins", path: "/personalization/plugins" },
  { key: "mbti", path: "/personalization/mbti" },
  { key: "memory", path: "/personalization/memory" },
  { key: "memory_defaults", path: memoryPaths.global },
] as const;

function personalizationNavPath(user: OctopUser | null): string {
  for (const tab of PERSONALIZATION_NAV_TABS) {
    if (userCan(user, tab.key)) return tab.path;
  }
  return PERSONALIZATION_NAV_TABS[0].path;
}

export interface NavItem {
  key: string;
  path: string;
  icon: ReactNode;
  labelKey: string;
  /** Direct label for plugin-contributed app items; takes precedence over labelKey. */
  label?: string;
  badge?: string;
}

const PLUGIN_APP_NAV_KEY_RE =
  /^app:[a-z0-9][a-z0-9_-]{0,63}:[a-z0-9][a-z0-9_-]{0,47}$/;

export function isPluginAppNavKey(key: string): boolean {
  return PLUGIN_APP_NAV_KEY_RE.test(key);
}

export function navItemLabel(
  item: NavItem,
  translate: (key: string) => string,
): string {
  return item.label ?? translate(item.labelKey);
}

function resolvePluginAppLabel(app: PluginAppItem, locale?: string): string {
  const labels = app.labels;
  if (!labels) return app.name;
  const normalized = (locale ?? "").trim();
  if (normalized) {
    if (labels[normalized]) return labels[normalized];
    const lower = normalized.toLowerCase();
    const base = lower.split(/[-_]/)[0];
    for (const [k, v] of Object.entries(labels)) {
      if (!v) continue;
      const kl = k.toLowerCase();
      if (kl === lower || kl === base || kl.split(/[-_]/)[0] === base) {
        return v;
      }
    }
  }
  return app.name;
}

function renderPluginAppIcon(name?: string): ReactNode {
  const raw = (name ?? "").trim();
  const props = { size: iconSize, strokeWidth: iconStroke };
  switch (raw.toLowerCase()) {
    case "kanban":
      return <Kanban {...props} />;
    case "layout-grid":
    case "grid":
      return <LayoutGrid {...props} />;
    case "compass":
      return <Compass {...props} />;
    case "rocket":
      return <Rocket {...props} />;
    case "terminal":
      return <Terminal {...props} />;
    case "bot":
      return <Bot {...props} />;
    case "activity":
      return <Activity {...props} />;
    case "puzzle":
      return <Puzzle {...props} />;
    case "sparkles":
      return <Sparkles {...props} />;
    case "layers":
      return <Layers {...props} />;
    case "gauge":
      return <Gauge {...props} />;
    case "globe":
      return <Globe {...props} />;
    case "clipboard-list":
      return <ClipboardList {...props} />;
    case "monitor":
      return <Monitor {...props} />;
    case "radar":
      return <Radar {...props} />;
    case "cpu":
      return <Cpu {...props} />;
    case "users":
      return <UsersIcon {...props} />;
    case "blocks":
    case "":
      return <Blocks {...props} />;
    default:
      if (/[^\u0020-\u007e]/.test(raw) && [...raw].length <= 4) {
        return (
          <span
            aria-hidden
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: iconSize,
              height: iconSize,
              fontSize: 14,
              lineHeight: 1,
            }}
          >
            {raw}
          </span>
        );
      }
      return <Blocks {...props} />;
  }
}

export interface NavSection {
  /** Stable group id. Omitted for the ungrouped block at the top. */
  id?: string;
  /** Built-in label key. Omitted when {@link title} is set or the block is ungrouped. */
  groupKey?: string;
  /** User-defined group title. Wins over {@link groupKey}. */
  title?: string;
  items: NavItem[];
}

/** Every nav item key the sidebar can show. Keep in sync with `SIDEBAR_NAV_KEYS` in `octop.infra.users.preferences`. */
export const SIDEBAR_NAV_KEYS = [
  "chat",
  "experts",
  "tasks",
  "token-usage",
  "personalization",
  "channels",
  "connectors",
  "knowledge-bases",
  "skill-packages",
  "devices",
  "bridge",
  "workbench",
  "remote-desktop",
  "acp",
  "admin-users",
  "models",
  "admin-storage",
  "admin-plugins",
  "admin-security",
  "admin-advanced",
] as const;

export const BUILTIN_NAV_GROUP_IDS = [
  "apps",
  "settings",
  "control",
  "admin",
] as const;

const BUILTIN_NAV_GROUP_LABEL_KEYS: Record<
  (typeof BUILTIN_NAV_GROUP_IDS)[number],
  string
> = {
  apps: "nav.apps",
  settings: "nav.settings",
  control: "nav.control",
  admin: "nav.admin",
};

export function isBuiltinNavGroupId(id: string): boolean {
  return (BUILTIN_NAV_GROUP_IDS as readonly string[]).includes(id);
}

export function builtinNavGroupLabelKey(id: string): string | null {
  if (!isBuiltinNavGroupId(id)) return null;
  return BUILTIN_NAV_GROUP_LABEL_KEYS[
    id as (typeof BUILTIN_NAV_GROUP_IDS)[number]
  ];
}

export function navSectionLabel(
  section: NavSection,
  translate: (key: string) => string,
): string {
  if (section.title) return section.title;
  if (section.groupKey) return translate(section.groupKey);
  return "";
}

/**
 * Catalog of nav item keys that live under settings / control / admin groups.
 * Permission-independent — used for pane/route helpers; visibility still
 * comes from {@link buildNavSections}.
 */
export const SIDEBAR_GROUPED_NAV_KEYS = [
  "personalization",
  "channels",
  "connectors",
  "knowledge-bases",
  "skill-packages",
  "devices",
  "bridge",
  "workbench",
  "remote-desktop",
  "acp",
  "admin-users",
  "models",
  "admin-storage",
  "admin-plugins",
  "admin-security",
  "admin-advanced",
  "agent-config",
] as const;

const GROUPED_NAV_KEY_SET = new Set<string>(SIDEBAR_GROUPED_NAV_KEYS);

export function isGroupedNavKey(key: string): boolean {
  return GROUPED_NAV_KEY_SET.has(key);
}

export function buildNavSections(
  user: OctopUser | null,
  opts?: {
    mobileEnabled?: boolean;
    pluginApps?: PluginAppItem[];
    locale?: string;
  },
): NavSection[] {
  const topItems: NavItem[] = [
    {
      key: "chat",
      path: "/chat",
      icon: <MessageSquareText size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.chat",
    },
  ];
  if (navAllowed(user, "experts")) {
    topItems.push({
      key: "experts",
      path: "/experts",
      icon: <GraduationCap size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.experts",
    });
  }
  if (navAllowed(user, "tasks")) {
    topItems.push({
      key: "tasks",
      path: "/tasks",
      icon: <Timer size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.tasks",
    });
  }
  if (navAllowed(user, "token-usage")) {
    topItems.push({
      key: "token-usage",
      path: "/token-usage",
      icon: <Activity size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.tokenUsage",
    });
  }
  const sections: NavSection[] = [{ items: topItems }];

  const appItems: NavItem[] = [];
  for (const app of opts?.pluginApps ?? []) {
    if (!isPluginAppNavKey(app.key) || !app.plugin_id || !app.app_id) continue;
    appItems.push({
      key: app.key,
      path: `/apps/${encodeURIComponent(app.plugin_id)}/${encodeURIComponent(app.app_id)}`,
      icon: renderPluginAppIcon(app.icon),
      labelKey: app.key,
      label: resolvePluginAppLabel(app, opts?.locale),
    });
  }
  if (appItems.length > 0) {
    sections.push({
      id: "apps",
      groupKey: "nav.apps",
      items: appItems,
    });
  }

  const settingsItems: NavItem[] = [];
  if (navAllowed(user, "personalization")) {
    settingsItems.push({
      key: "personalization",
      path: personalizationNavPath(user),
      icon: <Sparkles size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.personalization",
    });
  }
  if (navAllowed(user, "channels")) {
    settingsItems.push({
      key: "channels",
      path: "/personalization/channels",
      icon: <Waypoints size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.channels",
    });
  }
  if (navAllowed(user, "connectors")) {
    settingsItems.push({
      key: "connectors",
      path: "/connectors",
      icon: <Link2 size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.connectors",
    });
  }
  if (navAllowed(user, "knowledge-bases")) {
    settingsItems.push({
      key: "knowledge-bases",
      path: "/knowledge-bases",
      icon: <ChartNetwork size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.knowledgeBases",
    });
  }
  if (navAllowed(user, "skill-packages")) {
    settingsItems.push({
      key: "skill-packages",
      path: "/skill-packages",
      icon: <Package size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.skillPackages",
    });
  }
  if (navAllowed(user, "bridge")) {
    settingsItems.push({
      key: "devices",
      path: "/bridge/devices",
      icon: <Monitor size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "devices.nav",
    });
    settingsItems.push({
      key: "bridge",
      path: "/bridge",
      icon: <Cloudy size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.bridge",
    });
  }
  if (settingsItems.length > 0) {
    sections.push({
      id: "settings",
      groupKey: "nav.settings",
      items: settingsItems,
    });
  }

  const controlItems: NavItem[] = [];
  if (navAllowed(user, "workbench")) {
    controlItems.push({
      key: "workbench",
      path: "/workbench",
      icon: <PanelsTopLeft size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.workbench",
    });
  }
  // Server desktop + phone share one nav entry; phone tab also needs host capability.
  if (
    userCan(user, "desktop") ||
    (opts?.mobileEnabled && userCan(user, "mobile"))
  ) {
    controlItems.push({
      key: "remote-desktop",
      path: "/remote-desktop",
      icon: <Monitor size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.remoteDesktop",
    });
  }
  // ACP: no module key this round — admin role only.
  if (navAllowed(user, "acp")) {
    controlItems.push({
      key: "acp",
      path: "/acp",
      icon: <Share2 size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.acp",
    });
  }
  if (controlItems.length > 0) {
    sections.push({
      id: "control",
      groupKey: "nav.control",
      items: controlItems,
    });
  }

  const adminItems: NavItem[] = [];
  if (navAllowed(user, "admin-users")) {
    adminItems.push({
      key: "admin-users",
      path: "/admin/users",
      icon: <UsersIcon size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.adminUsers",
    });
  }
  if (navAllowed(user, "models")) {
    adminItems.push({
      key: "models",
      path: "/admin/models",
      icon: <Cpu size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.models",
    });
  }
  if (navAllowed(user, "admin-storage")) {
    adminItems.push({
      key: "admin-storage",
      path: "/admin/backend",
      icon: <HardDrive size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.adminStorage",
    });
  }
  if (navAllowed(user, "admin-plugins")) {
    adminItems.push({
      key: "admin-plugins",
      path: "/admin/plugins",
      icon: <Puzzle size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.adminPlugins",
    });
  }
  if (navAllowed(user, "admin-security")) {
    adminItems.push({
      key: "admin-security",
      path: "/admin/security",
      icon: <Shield size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.security",
    });
  }
  if (navAllowed(user, "admin-advanced")) {
    adminItems.push({
      key: "admin-advanced",
      path: "/admin/advanced",
      icon: <SlidersHorizontal size={iconSize} strokeWidth={iconStroke} />,
      labelKey: "nav.adminAdvanced",
    });
  }
  if (adminItems.length > 0) {
    sections.push({ id: "admin", groupKey: "nav.admin", items: adminItems });
  }
  return sections;
}

export function findNavSectionForKey(
  sections: NavSection[],
  selectedKey: string,
): NavSection | undefined {
  return sections.find((section) =>
    section.items.some((item) => item.key === selectedKey),
  );
}
