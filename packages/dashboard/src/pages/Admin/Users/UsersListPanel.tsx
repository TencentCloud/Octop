/**
 * Admin → Users page (plan §14.7).
 *
 * List all users with role/disabled toggles, password reset, delete.
 * Card and table views (default table). The view switcher + refresh +
 * new-user buttons live in a content-area toolbar (mirrors the Experts
 * page layout). Each row/card shows agent count; click opens a drawer
 * with that user's agents.
 *
 * Endpoints (all require admin role; backend returns 403 otherwise):
 *   GET    /api/users
 *   POST   /api/users
 *   POST   /api/users/batch
 *   PATCH  /api/users/{id}
 *   POST   /api/users/{id}/reset-password
 *   DELETE /api/users/{id}
 */

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import {
  Button,
  Modal,
  Form,
  Input,
  Space,
  Popconfirm,
  Switch,
  Typography,
  Tooltip,
  Empty,
  Spin,
  Tag,
  Segmented,
  Select,
  Checkbox,
  InputNumber,
} from "@/ui";
import { message } from "@/utils/message";
import { showConfirmModal } from "@/utils/confirmModal";
import { ResizableTable } from "@/components/ResizableTable";

import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Coins,
  IdCard,
  KeyRound,
  LayoutGrid,
  Link2,
  List,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  User,
  Mail,
  Monitor,
  X,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { request } from "../../../api/request";
import { authApi } from "../../../api/modules/auth";
import {
  userRolesApi,
  snapshotRoleLabel,
  userRoleDrift,
  userRoleLabel,
  type UserRole,
} from "../../../api/modules/userRoles";
import { preferencesApi } from "../../../api/modules/preferences";
import type { SidebarNavLayout } from "../../../layouts/sidebarNavLayout";
import { buildPermissionPickerGroups } from "./permissionPickerLayout";
import { useCardTableView } from "../../../hooks/useCardTableView";
import { useSetCurrentUser } from "../../../hooks/useCurrentUser";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { apiErrorMessage } from "../../../utils/apiError";
import {
  calendarDaysAgo,
  formatServerDateTime,
  formatServerYmd,
} from "../../../utils/formatMessageTime";
import type { OctopAgent } from "../../../context/AgentContext";
import { AgentCard } from "../../Experts/components/AgentCard";
import EditAgentDrawer from "../../Experts/components/EditAgentDrawer";
import InviteDrawer from "./InviteDrawer";
import RootDirSelect from "../../Experts/components/RootDirSelect";
import { getStorageLogo } from "../../../assets/storage";
import {
  backendPolicyTypeLabel,
  fetchFilesystemDefaults,
} from "../../Experts/components/agentBackendForm";
import { HOST_FS_ROOT } from "../../Experts/components/rootDirTree";
import { ExpertIcon } from "../../Experts/components/iconForName";
import {
  OctopCard,
  OctopCardChip,
  OctopCardDesc,
  OctopCardFlag,
  OctopCardFooter,
  OctopCardFooterRight,
  OctopCardFooterStart,
  OctopCardGrid,
  OctopCardHeader,
  OctopCardHeaderActions,
  OctopCardIcon,
  OctopCardIconBtn,
  OctopCardId,
  OctopCardName,
  OctopCardNameRow,
  OctopCardState,
  OctopCardTitleBlock,
} from "../../../components/OctopCard";
import {
  CARD_GRID_CLASS,
  GRID_TOOLBAR_CLASS,
  GRID_TOOLBAR_RIGHT_CLASS,
  VIEW_MODE_LABEL_CLASS,
} from "../../Experts/expertStyles";
import {
  CARD_BODY_ROW_CLASS,
  CARD_BODY_SECTION_CLASS,
  CREATE_USER_PERM_ITEM_CLASS,
  PAGE_TOP_CLASS,
  PERM_ADMIN_HINT_CLASS,
  PERM_SECTION_HINT_CLASS,
  ROLE_LEGEND_CLASS,
  ROLE_LEGEND_LABEL_CLASS,
  ROLE_LEGEND_TEXT_CLASS,
  ROLE_SELECT_ICON_CLASS,
  USER_CARD_ICON_BTN_CLASS,
  USER_CARD_ICON_BTN_DANGER_CLASS,
  USER_CELL_AVATAR_CLASS,
  USER_CELL_CLASS,
  USER_CELL_MUTED_CLASS,
  USER_CELL_NAME_CLASS,
  USER_CELL_TEXT_CLASS,
  USER_SEARCH_CLASS,
  USER_SEARCH_ROW_CLASS,
} from "./userStyles";

const TOKEN_QUOTA_FIELD_CLASS = "flex flex-col gap-2";
const TOKEN_QUOTA_PRESETS_CLASS = "flex flex-wrap items-center gap-1.5";
const TOKEN_QUOTA_PRESETS_LABEL_CLASS =
  "mr-0.5 text-xs text-muted-foreground";
const TOKEN_QUOTA_PRESET_CLASS =
  "cursor-pointer appearance-none rounded-[6px] border border-border bg-background px-2 py-0.5 text-xs leading-5 text-muted-foreground transition-[border-color,color,background] duration-150 ease-[ease] hover:border-primary hover:text-primary";
const TOKEN_QUOTA_PRESET_ACTIVE_CLASS =
  "border-primary bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] text-primary";
const CREATE_SECTION_CLASS =
  "mb-2 [[data-create-section]+&]:mt-2 [[data-create-section]+&]:border-t [[data-create-section]+&]:border-border [[data-create-section]+&]:pt-4";
const CREATE_SECTION_TITLE_CLASS =
  "mb-3 text-[13px] font-semibold tracking-[0.02em] uppercase text-muted-foreground";
const PERM_FOLD_HEADER_CLASS = "flex min-h-7 items-center gap-2";
const PERM_COLLAPSE_BTN_CLASS =
  "m-0 flex min-w-0 flex-1 cursor-pointer items-center gap-1 self-stretch border-0 bg-transparent p-0 text-left [font:inherit] text-inherit focus-visible:rounded-[4px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const PERM_CHEVRON_CLASS =
  "inline-flex shrink-0 text-muted-foreground";
const PERM_GROUP_TITLE_CLASS =
  "text-[13px] font-semibold text-foreground";
const PERM_GROUP_COUNT_CLASS =
  "text-xs text-muted-foreground tabular-nums";
const PERM_CHIP_CLASS =
  "group/perm flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-left text-foreground transition-[border-color,background,box-shadow] duration-150 ease-[ease] hover:enabled:border-border hover:enabled:bg-muted disabled:cursor-not-allowed";
const PERM_CHIP_LABEL_CLASS = "min-w-0 flex-1 text-[13px] leading-[1.3]";
const PERM_BADGE_CLASS =
  "inline-flex h-[22px] items-center rounded-full bg-muted px-2 text-xs leading-none whitespace-nowrap text-muted-foreground";
import {
  deleteUserAvatar,
  ProfileAvatar,
  ProfileAvatarPicker,
  RoleSelectLabel,
  uploadUserAvatar,
} from "./ProfileAvatar";

const { Text } = Typography;

interface UserRow {
  id: number;
  username: string;
  /** Role-template public id: admin | user | custom ULID. */
  role: string;
  display_name: string | null;
  email?: string | null;
  has_password?: boolean;
  sso_linked?: boolean;
  directory?: boolean;
  disabled: boolean;
  login_failed_count?: number;
  login_locked?: boolean;
  login_locked_until?: number;
  login_retry_after_seconds?: number;
  created_at?: number;
  last_login_at?: number | null;
  permissions?: string[];
  role_name?: string | null;
  avatar_url?: string | null;
  avatar_icon?: string | null;
  workspace_root_dir?: string | null;
  token_quota?: number | null;
  max_agents?: number | null;
  allowed_backend_types?: string[] | null;
  default_backend_type?: string | null;
  /** Present when the users list includes MFA status from the backend. */
  mfa_active?: boolean;
}

export interface PermissionCatalogItem {
  key: string;
  category: string;
  label: string;
  page?: string;
  page_label?: string;
}

export function permFullLabel(item: PermissionCatalogItem): string {
  if (item.page_label) return `${item.page_label} / ${item.label}`;
  return item.label;
}

export interface PolicyFormValues {
  limit_workspace_root?: boolean;
  workspace_root_dir?: string;
  limit_token_quota?: boolean;
  token_quota?: number | null;
  limit_max_agents?: boolean;
  max_agents?: number | null;
  limit_allowed_backend_types?: boolean;
  allowed_backend_types?: string[];
  default_backend_type?: string;
}

const DEFAULT_EXPERT_TEMPLATE_ID = "general-assistant";

interface ExpertTemplateOption {
  id: string;
  label: string;
  description?: string;
  icon_url?: string | null;
  icon_name?: string | null;
}

function ExpertTemplatePicker({
  value,
  onChange,
  options,
}: {
  value?: string;
  onChange?: (id: string) => void;
  options: ExpertTemplateOption[];
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!needle) return options;
    return options.filter((item) =>
      `${item.label} ${item.description ?? ""}`.toLowerCase().includes(needle),
    );
  }, [needle, options]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !value || scrolledFor.current === value) return;
    const selected = list.querySelector<HTMLElement>("[aria-selected='true']");
    if (!selected) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = selected.getBoundingClientRect();
    if (itemRect.top < listRect.top) {
      list.scrollTop -= listRect.top - itemRect.top;
    } else if (itemRect.bottom > listRect.bottom) {
      list.scrollTop += itemRect.bottom - listRect.bottom;
    }
    scrolledFor.current = value;
  }, [value, visible]);

  return (
    <div className="flex flex-col gap-2">
      <Input
        allowClear
        value={query}
        prefix={<Search size={14} />}
        placeholder={t("experts.searchPlaceholder")}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div
        ref={listRef}
        className="max-h-[280px] overflow-auto rounded-md border border-border bg-background"
        role="listbox"
        aria-label={t("adminUsers.expertTemplate")}
      >
        {visible.length === 0 ? (
          <div className="px-3 py-4 text-center text-[13px] text-muted-foreground">
            {t("experts.searchEmpty")}
          </div>
        ) : (
          visible.map((item) => {
            const selected = item.id === value;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={cn(
                  "m-0 flex min-h-14 w-full cursor-pointer items-center gap-2.5 border-0 border-b border-border bg-transparent px-3 py-2 text-left [font:inherit] text-inherit last:border-b-0 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
                  selected &&
                    "bg-primary/10 hover:bg-primary/10",
                )}
                onClick={() => onChange?.(item.id)}
              >
                <span className="inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted leading-none text-muted-foreground [&_img]:size-10 [&_svg]:size-10">
                  <ExpertIcon
                    iconUrl={item.icon_url}
                    iconName={item.icon_name}
                    size={40}
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm leading-[1.3] font-medium text-foreground">
                    {item.label}
                  </span>
                  {item.description ? (
                    <span className="truncate text-xs leading-[1.35] text-muted-foreground">
                      {item.description}
                    </span>
                  ) : null}
                </span>
                {selected ? (
                  <Check
                    size={16}
                    strokeWidth={2.5}
                    className="shrink-0 text-primary"
                    aria-hidden
                  />
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

interface CreateValues extends PolicyFormValues {
  username: string;
  display_name?: string;
  email?: string;
  directory?: boolean;
  password?: string;
  confirm?: string;
  role: string;
  permissions?: string[];
  role_name?: string | null;
  create_default_expert?: boolean;
  expert_template_id?: string;
}

interface EditValues extends PolicyFormValues {
  display_name?: string;
  email?: string;
  role: string;
  permissions?: string[];
  role_name?: string | null;
}

interface ResetValues {
  password: string;
  confirm: string;
}

function policyFieldsFromRole(
  role: UserRole,
  workspaceRootAllowed: boolean,
): PolicyFormValues {
  return {
    limit_workspace_root:
      workspaceRootAllowed && Boolean(role.workspace_root_dir),
    workspace_root_dir: role.workspace_root_dir ?? undefined,
    limit_token_quota: role.token_quota != null,
    token_quota: role.token_quota ?? undefined,
    limit_max_agents: role.max_agents != null,
    max_agents: role.max_agents ?? undefined,
    limit_allowed_backend_types: (role.allowed_backend_types?.length ?? 0) > 0,
    allowed_backend_types: role.allowed_backend_types?.length
      ? [...role.allowed_backend_types]
      : undefined,
    default_backend_type: role.default_backend_type ?? undefined,
  };
}

function UserRoleField({
  roles,
  workspaceRootAllowed,
  staleName,
  confirmOverwrite,
  actorIsAdmin,
  diverged,
  snapshotName,
  disabled,
}: {
  roles: UserRole[];
  workspaceRootAllowed: boolean;
  staleName?: string | null;
  confirmOverwrite?: boolean;
  actorIsAdmin?: boolean;
  diverged?: boolean;
  snapshotName?: string | null;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const form = Form.useFormInstance();
  const selectedId = Form.useWatch("role", form) as string | undefined;
  const showStale = Boolean(staleName) && !selectedId;
  const selectedRole = roles.find((role) => role.user_role_id === selectedId);
  const showDiverged =
    Boolean(diverged) &&
    Boolean(snapshotName) &&
    selectedRole?.user_role_name === snapshotName;
  const visibleRoles =
    actorIsAdmin === false
      ? roles.filter((role) => role.system_role !== "admin")
      : roles;
  const committedId = useRef<string | null>(
    (form.getFieldValue("role") as string | null | undefined) ?? null,
  );
  const committedName = useRef<string | null>(
    (form.getFieldValue("role_name") as string | null | undefined) ?? null,
  );

  const applyRole = (role: UserRole) => {
    const next: Record<string, unknown> = {
      role: role.user_role_id,
      role_name: role.user_role_name,
    };
    if (role.system_role !== "admin") {
      next.permissions = [...role.permissions];
      Object.assign(next, policyFieldsFromRole(role, workspaceRootAllowed));
    } else {
      next.permissions = [];
    }
    form.setFieldsValue(next);
    committedId.current = role.user_role_id;
    committedName.current = role.user_role_name;
  };

  return (
    <>
      <Form.Item name="role_name" hidden>
        <Input />
      </Form.Item>
      <Form.Item
        label={t("adminUsers.formUserRole")}
        name="role"
        rules={[
          { required: true, message: t("adminUsers.formUserRolePlaceholder") },
        ]}
        extra={
          showStale
            ? t("adminUsers.formUserRoleStale", { name: staleName })
            : showDiverged
            ? t("adminUsers.formRoleDiverged")
            : t("adminUsers.formUserRoleHint")
        }
      >
        <Select
          disabled={disabled}
          placeholder={t("adminUsers.formUserRolePlaceholder")}
          options={visibleRoles.map((role) => ({
            value: role.user_role_id,
            label: userRoleLabel(role, t),
          }))}
          optionRender={(option) => {
            const role = visibleRoles.find(
              (item) => item.user_role_id === option.value,
            );
            if (!role) return option.label;
            return (
              <RoleSelectLabel
                url={role.avatar_url}
                icon={role.avatar_icon}
                label={userRoleLabel(role, t)}
              />
            );
          }}
          labelRender={(option) => {
            const role = visibleRoles.find(
              (item) => item.user_role_id === option.value,
            );
            if (!role) return option.label;
            return (
              <RoleSelectLabel
                url={role.avatar_url}
                icon={role.avatar_icon}
                label={userRoleLabel(role, t)}
              />
            );
          }}
          onChange={(id) => {
            const next = (id as string | null | undefined) ?? null;
            if (next == null) {
              form.setFieldsValue({ role: null, role_name: null });
              committedId.current = null;
              committedName.current = null;
              return;
            }
            const role = visibleRoles.find(
              (item) => item.user_role_id === next,
            );
            if (!role) return;
            if (!confirmOverwrite || committedId.current === next) {
              applyRole(role);
              return;
            }
            showConfirmModal({
              title: t("adminUsers.roleApplyConfirm"),
              content: t("adminUsers.roleApplyConfirmHint"),
              okText: t("common.confirm"),
              cancelText: t("common.cancel"),
              onOk: () => applyRole(role),
              onCancel: () => {
                form.setFieldsValue({
                  role: committedId.current,
                  role_name: committedName.current,
                });
              },
            });
          }}
        />
      </Form.Item>
    </>
  );
}

function RoleNameMark({
  row,
  roles,
  className,
}: {
  row: UserRow;
  roles: UserRole[];
  className?: string;
}) {
  const { t } = useTranslation();
  const name = row.role_name?.trim();
  const drift = userRoleDrift(row, roles);
  const matched = row.role
    ? roles.find((role) => role.user_role_id === row.role)
    : name
    ? roles.find((role) => role.user_role_name === name)
    : undefined;
  const label =
    snapshotRoleLabel(name, roles, t, row.role) ||
    (matched ? userRoleLabel(matched, t) : "");
  if (!label && drift !== "missing") {
    return <span className={className}>—</span>;
  }
  return (
    <span
      className={cn(
        "inline-flex max-w-full min-w-0 flex-wrap items-center gap-1.5 whitespace-normal",
        className,
      )}
    >
      {matched ? (
        <ProfileAvatar
          url={matched.avatar_url}
          icon={matched.avatar_icon}
          kind="role"
          className={ROLE_SELECT_ICON_CLASS}
        />
      ) : null}
      <span className="min-w-0 [overflow-wrap:anywhere] whitespace-normal">
        {label || t("adminUsers.roleNameMissing")}
      </span>
      {drift === "changed" ? (
        <Tag>{t("adminUsers.roleNameChanged")}</Tag>
      ) : null}
      {drift === "missing" && label ? (
        <Tag>{t("adminUsers.roleNameMissing")}</Tag>
      ) : null}
    </span>
  );
}

function useNowSeconds(active: boolean): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(
      () => setNow(Math.floor(Date.now() / 1000)),
      1000,
    );
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function lockRemainingSeconds(row: UserRow, nowSec: number): number {
  if (!row.login_locked || !row.login_locked_until) return 0;
  return Math.max(0, row.login_locked_until - nowSec);
}

function formatUserTs(ts: number | undefined, timeZone: string): string {
  if (!ts) return "—";
  return formatServerDateTime(ts, timeZone);
}

/** Today, yesterday, N days ago, or a calendar date. */
function formatRelativeLogin(
  ts: number,
  timeZone: string,
  t: TFunction,
): string {
  const diff = calendarDaysAgo(ts * 1000, timeZone);
  if (!Number.isFinite(diff) || diff <= 0) return t("memory.time.today");
  if (diff === 1) return t("memory.time.yesterday");
  if (diff < 30) return t("memory.time.daysAgo", { n: diff });
  return formatServerYmd(new Date(ts * 1000), timeZone);
}

interface UserCardGridProps {
  rows: UserRow[];
  loading: boolean;
  agentsByUserId: Map<number, OctopAgent[]>;
  agentsLoading: boolean;
  currentUserId: number | null;
  permLabelByKey: Map<string, string>;
  selectedIds: number[];
  onToggleSelect: (id: number, checked: boolean) => void;
  onTogglePatch: (
    row: UserRow,
    patch: Partial<Pick<UserRow, "role" | "disabled" | "permissions">>,
  ) => Promise<boolean>;
  onEdit: (row: UserRow) => void;
  onShowAgents: (row: UserRow) => void;
  onResetPassword: (row: UserRow) => void;
  onResetMfa: (row: UserRow) => Promise<void>;
  onDelete: (row: UserRow) => Promise<void>;
  onUnlockLogin: (row: UserRow) => Promise<void>;
  nowSec: number;
  userRoles: UserRole[];
}

type BatchAction =
  | "enable"
  | "disable"
  | "delete"
  | "set_token_quota"
  | "set_max_agents";

interface BatchResponse {
  action: BatchAction;
  results: {
    user_id: number;
    ok: boolean;
    error?: string | null;
    code?: string | null;
  }[];
  succeeded: number;
  failed: number;
}

interface BatchTokenFormValues {
  limit_token_quota?: boolean;
  token_quota?: number | null;
}

interface BatchMaxAgentsFormValues {
  limit_max_agents?: boolean;
  max_agents?: number | null;
}

const FIELD_ICON_PROPS = {
  size: 16 as const,
  style: { color: "var(--muted-foreground)" },
};

export function policyPayload(
  values: PolicyFormValues,
  options: { workspaceRootAllowed: boolean },
): {
  workspace_root_dir: string | null;
  token_quota: number | null;
  max_agents: number | null;
  allowed_backend_types: string[] | null;
  default_backend_type: string | null;
} {
  return {
    workspace_root_dir:
      options.workspaceRootAllowed && values.limit_workspace_root
        ? values.workspace_root_dir?.trim() || null
        : null,
    token_quota: values.limit_token_quota ? values.token_quota ?? null : null,
    max_agents: values.limit_max_agents ? values.max_agents ?? null : null,
    allowed_backend_types:
      values.limit_allowed_backend_types && values.allowed_backend_types?.length
        ? [...values.allowed_backend_types]
        : null,
    default_backend_type: values.default_backend_type?.trim() || null,
  };
}

export function rolePoliciesFromForm(
  values: PolicyFormValues,
  options: { workspaceRootAllowed: boolean },
): { name: string; value: string }[] {
  const flat = policyPayload(values, options);
  const policies: { name: string; value: string }[] = [];
  if (flat.workspace_root_dir) {
    policies.push({
      name: "workspace_root_dir",
      value: flat.workspace_root_dir,
    });
  }
  if (flat.token_quota != null) {
    policies.push({ name: "token_quota", value: String(flat.token_quota) });
  }
  if (flat.max_agents != null) {
    policies.push({ name: "max_agents", value: String(flat.max_agents) });
  }
  if (flat.allowed_backend_types?.length) {
    policies.push({
      name: "allowed_backend_types",
      value: flat.allowed_backend_types.join(","),
    });
  }
  if (flat.default_backend_type) {
    policies.push({
      name: "default_backend_type",
      value: flat.default_backend_type,
    });
  }
  return policies;
}

/** Common quotas admins pick — values are absolute token counts. */
const TOKEN_QUOTA_PRESETS = [
  1_000_000, 5_000_000, 10_000_000, 50_000_000, 100_000_000,
] as const;

const MAX_AGENTS_PRESETS = [1, 3, 5, 10, 20] as const;

function formatMillionsLabel(tokens: number): string {
  const millions = tokens / 1_000_000;
  if (Number.isInteger(millions)) return String(millions);
  return millions.toFixed(2).replace(/\.?0+$/, "");
}

function formatTokenQuotaExact(tokens: number): string {
  return tokens.toLocaleString("en-US");
}

interface TokenQuotaInputProps {
  value?: number | null;
  onChange?: (value: number | null) => void;
}

function TokenQuotaInput({ value, onChange }: TokenQuotaInputProps) {
  const { t } = useTranslation();
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? value : null;

  return (
    <div className={TOKEN_QUOTA_FIELD_CLASS}>
      <InputNumber
        value={numeric ?? undefined}
        onChange={(next) => onChange?.(typeof next === "number" ? next : null)}
        min={0}
        step={1_000_000}
        style={{ width: "100%" }}
        placeholder={t("adminUsers.policyTokenQuotaPlaceholder")}
        formatter={(raw) =>
          `${raw ?? ""}`.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
        }
        parser={(raw) => {
          const cleaned = (raw ?? "").replace(/,/g, "");
          if (!cleaned) return undefined as unknown as number;
          return Number(cleaned);
        }}
      />
      <div className={TOKEN_QUOTA_PRESETS_CLASS} role="group">
        <span className={TOKEN_QUOTA_PRESETS_LABEL_CLASS}>
          {t("adminUsers.policyTokenQuotaPresets")}
        </span>
        {TOKEN_QUOTA_PRESETS.map((preset) => {
          const selected = numeric === preset;
          return (
            <button
              key={preset}
              type="button"
              className={cn(
                TOKEN_QUOTA_PRESET_CLASS,
                selected && TOKEN_QUOTA_PRESET_ACTIVE_CLASS,
              )}
              onClick={() => onChange?.(preset)}
            >
              {t("adminUsers.policyTokenQuotaPreset", {
                millions: formatMillionsLabel(preset),
              })}
            </button>
          );
        })}
      </div>
      {numeric != null && numeric > 0 ? (
        <div className="text-xs leading-[1.5] text-muted-foreground">
          {t("adminUsers.policyTokenQuotaPreview", {
            millions: formatMillionsLabel(numeric),
            exact: formatTokenQuotaExact(numeric),
          })}
        </div>
      ) : null}
    </div>
  );
}

interface MaxAgentsInputProps {
  value?: number | null;
  onChange?: (value: number | null) => void;
}

function MaxAgentsInput({ value, onChange }: MaxAgentsInputProps) {
  const { t } = useTranslation();
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? value : null;

  return (
    <div className={TOKEN_QUOTA_FIELD_CLASS}>
      <InputNumber
        value={numeric ?? undefined}
        onChange={(next) => onChange?.(typeof next === "number" ? next : null)}
        min={0}
        step={1}
        style={{ width: "100%" }}
        placeholder={t("adminUsers.policyMaxAgentsPlaceholder")}
      />
      <div className={TOKEN_QUOTA_PRESETS_CLASS} role="group">
        <span className={TOKEN_QUOTA_PRESETS_LABEL_CLASS}>
          {t("common.tokenCountPresets")}
        </span>
        {MAX_AGENTS_PRESETS.map((preset) => {
          const selected = numeric === preset;
          return (
            <button
              key={preset}
              type="button"
              className={cn(
                TOKEN_QUOTA_PRESET_CLASS,
                selected && TOKEN_QUOTA_PRESET_ACTIVE_CLASS,
              )}
              onClick={() => onChange?.(preset)}
            >
              {preset}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const BACKEND_POLICY_GROUPS: { labelKey: string; types: readonly string[] }[] =
  [
    {
      labelKey: "storage.groupLocal",
      types: ["local_shell", "filesystem"],
    },
    {
      labelKey: "storage.groupObject",
      types: ["cos", "s3", "oss", "obs", "tos", "custom"],
    },
    {
      labelKey: "storage.groupSandbox",
      types: ["docker", "opensandbox", "cubesandbox"],
    },
    {
      labelKey: "storage.groupDatabase",
      types: ["postgres"],
    },
  ];

function backendPolicyTypeLogo(type: string): string | undefined {
  return getStorageLogo(type === "local_shell" ? "shell" : type);
}

function BackendTypeOptionLabel({
  type,
  text,
}: {
  type: string;
  text: string;
}) {
  const logo = backendPolicyTypeLogo(type);
  return (
    <span className="inline-flex min-w-0 items-center gap-2 leading-[1.4]">
      <span className="inline-flex size-[18px] flex-none items-center justify-center text-muted-foreground">
        {logo ? (
          <img
            src={logo}
            alt=""
            className="block size-[18px] rounded-[4px] object-cover"
            draggable={false}
          />
        ) : (
          <Monitor size={14} strokeWidth={1.75} />
        )}
      </span>
      <span>{text}</span>
    </span>
  );
}

export function ResourcePolicyFields({
  fsTreeRoots,
  workspaceRootAllowed,
}: {
  fsTreeRoots: string[];
  workspaceRootAllowed: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      data-create-section=""
      className={cn(
        CREATE_SECTION_CLASS,
        "mt-8 border-t border-border pt-7 [[data-create-section]+&]:mt-8 [[data-create-section]+&]:pt-7",
      )}
    >
      <div className={CREATE_SECTION_TITLE_CLASS}>
        {t("adminUsers.createSectionPolicy")}
      </div>
      <Form.Item
        label={t("adminUsers.policyAllowedBackendTypes")}
        extra={t("adminUsers.policyAllowedBackendTypesHint")}
      >
        <Form.Item
          name="limit_allowed_backend_types"
          valuePropName="checked"
          noStyle
        >
          <Switch />
        </Form.Item>
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_allowed_backend_types !== cur.limit_allowed_backend_types
        }
      >
        {({ getFieldValue }) =>
          getFieldValue("limit_allowed_backend_types") ? (
            <Form.Item
              name="allowed_backend_types"
              rules={[
                {
                  validator: async (_, value) => {
                    if (!Array.isArray(value) || value.length === 0) {
                      throw new Error(
                        t("adminUsers.policyAllowedBackendTypesRequired"),
                      );
                    }
                  },
                },
              ]}
            >
              <Select
                mode="multiple"
                allowClear
                showSearch
                optionFilterProp="text"
                options={BACKEND_POLICY_GROUPS.map((group) => ({
                  label: t(group.labelKey),
                  options: group.types.map((type) => {
                    const text = backendPolicyTypeLabel(type, t);
                    return {
                      value: type,
                      text,
                      label: <BackendTypeOptionLabel type={type} text={text} />,
                    };
                  }),
                }))}
                placeholder={t("adminUsers.policyAllowedBackendTypesRequired")}
              />
            </Form.Item>
          ) : null
        }
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_allowed_backend_types !==
            cur.limit_allowed_backend_types ||
          prev.allowed_backend_types !== cur.allowed_backend_types
        }
      >
        {({ getFieldValue }) => {
          const limited = Boolean(getFieldValue("limit_allowed_backend_types"));
          const allowed = new Set(
            (
              (getFieldValue("allowed_backend_types") as
                | string[]
                | undefined) ?? []
            ).map((type) => type),
          );
          return (
            <Form.Item
              name="default_backend_type"
              label={t("adminUsers.policyDefaultBackendType")}
              extra={t("adminUsers.policyDefaultBackendTypeHint")}
              rules={[
                {
                  validator: async (_, value) => {
                    if (!limited || typeof value !== "string" || !value) return;
                    if (!allowed.has(value)) {
                      throw new Error(
                        t("adminUsers.policyDefaultBackendTypeNotAllowed"),
                      );
                    }
                  },
                },
              ]}
            >
              <Select
                allowClear
                showSearch
                optionFilterProp="text"
                placeholder={t(
                  "adminUsers.policyDefaultBackendTypePlaceholder",
                )}
                options={BACKEND_POLICY_GROUPS.map((group) => ({
                  label: t(group.labelKey),
                  options: group.types
                    .filter((type) => !limited || allowed.has(type))
                    .map((type) => {
                      const text = backendPolicyTypeLabel(type, t);
                      return {
                        value: type,
                        text,
                        label: (
                          <BackendTypeOptionLabel type={type} text={text} />
                        ),
                      };
                    }),
                })).filter((group) => group.options.length > 0)}
              />
            </Form.Item>
          );
        }}
      </Form.Item>
      <Form.Item
        label={t("adminUsers.policyWorkspaceRoot")}
        extra={
          workspaceRootAllowed
            ? t("adminUsers.policyWorkspaceRootHint", {
                localShell: t("experts.backendModes.localShell"),
                filesystem: t("experts.backendModes.filesystem"),
              })
            : t("adminUsers.policyWorkspaceRootContainerHint")
        }
      >
        <Form.Item name="limit_workspace_root" valuePropName="checked" noStyle>
          <Switch disabled={!workspaceRootAllowed} />
        </Form.Item>
      </Form.Item>
      {workspaceRootAllowed ? (
        <Form.Item
          noStyle
          shouldUpdate={(prev, cur) =>
            prev.limit_workspace_root !== cur.limit_workspace_root
          }
        >
          {({ getFieldValue }) =>
            getFieldValue("limit_workspace_root") ? (
              <Form.Item
                name="workspace_root_dir"
                rules={[
                  {
                    required: true,
                    message: t("adminUsers.policyWorkspaceRootRequired"),
                  },
                ]}
              >
                <RootDirSelect treeRoots={fsTreeRoots} />
              </Form.Item>
            ) : null
          }
        </Form.Item>
      ) : null}
      <Form.Item
        label={t("adminUsers.policyTokenQuota")}
        extra={t("adminUsers.policyTokenQuotaHint")}
      >
        <Form.Item name="limit_token_quota" valuePropName="checked" noStyle>
          <Switch />
        </Form.Item>
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_token_quota !== cur.limit_token_quota
        }
      >
        {({ getFieldValue }) =>
          getFieldValue("limit_token_quota") ? (
            <Form.Item
              name="token_quota"
              rules={[
                {
                  required: true,
                  message: t("adminUsers.policyTokenQuotaRequired"),
                },
              ]}
            >
              <TokenQuotaInput />
            </Form.Item>
          ) : null
        }
      </Form.Item>
      <Form.Item
        label={t("adminUsers.policyMaxAgents")}
        extra={t("adminUsers.policyMaxAgentsHint")}
      >
        <Form.Item name="limit_max_agents" valuePropName="checked" noStyle>
          <Switch />
        </Form.Item>
      </Form.Item>
      <Form.Item
        noStyle
        shouldUpdate={(prev, cur) =>
          prev.limit_max_agents !== cur.limit_max_agents
        }
      >
        {({ getFieldValue }) =>
          getFieldValue("limit_max_agents") ? (
            <Form.Item
              name="max_agents"
              rules={[
                {
                  required: true,
                  message: t("adminUsers.policyMaxAgentsRequired"),
                },
              ]}
            >
              <MaxAgentsInput />
            </Form.Item>
          ) : null
        }
      </Form.Item>
    </div>
  );
}

interface PermissionCheckboxPickerProps {
  value?: string[];
  onChange?: (value: string[]) => void;
  catalog: PermissionCatalogItem[];
  disabled?: boolean;
}

function PermFoldHeader({
  title,
  titleClassName,
  open,
  disabled,
  checkable,
  checked,
  indeterminate,
  countLabel,
  onToggle,
  onCheck,
}: {
  title: string;
  titleClassName: string;
  open: boolean;
  disabled?: boolean;
  checkable: boolean;
  checked: boolean;
  indeterminate: boolean;
  countLabel: string | null;
  onToggle: () => void;
  onCheck: (checked: boolean) => void;
}) {
  return (
    <div className={PERM_FOLD_HEADER_CLASS}>
      {checkable ? (
        <Checkbox
          checked={checked}
          indeterminate={indeterminate}
          disabled={disabled}
          aria-label={title}
          onChange={(e) => onCheck(e.target.checked)}
        />
      ) : null}
      <button
        type="button"
        className={PERM_COLLAPSE_BTN_CLASS}
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className={PERM_CHEVRON_CLASS} aria-hidden>
          {open ? (
            <ChevronDown size={14} strokeWidth={2} />
          ) : (
            <ChevronRight size={14} strokeWidth={2} />
          )}
        </span>
        <span className={titleClassName}>{title}</span>
      </button>
      {countLabel ? (
        <span className={PERM_GROUP_COUNT_CLASS}>{countLabel}</span>
      ) : null}
    </div>
  );
}

export function PermissionCheckboxPicker({
  value,
  onChange,
  catalog,
  disabled,
}: PermissionCheckboxPickerProps) {
  const { t } = useTranslation();
  const selected = value ?? [];
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const [navLayout, setNavLayout] = useState<SidebarNavLayout | null>(null);
  const [navReady, setNavReady] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  useEffect(() => {
    let cancelled = false;
    void preferencesApi
      .get()
      .then((prefs) => {
        if (!cancelled) setNavLayout(prefs.sidebar_nav ?? null);
      })
      .catch(() => {
        // Keep the default groups when preferences cannot be loaded.
      })
      .finally(() => {
        if (!cancelled) setNavReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const groups = useMemo(
    () => buildPermissionPickerGroups(catalog, navLayout, t),
    [catalog, navLayout, t],
  );

  const toggle = (key: string, checked: boolean) => {
    if (disabled) return;
    if (checked) {
      onChange?.([...selected, key]);
      return;
    }
    onChange?.(selected.filter((k) => k !== key));
  };

  const setGroup = (keys: string[], checked: boolean) => {
    if (disabled) return;
    if (checked) {
      const next = new Set(selected);
      for (const k of keys) next.add(k);
      onChange?.(Array.from(next));
      return;
    }
    const drop = new Set(keys);
    onChange?.(selected.filter((k) => !drop.has(k)));
  };

  const toggleCollapsed = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (catalog.length === 0) {
    return (
      <div className="px-0 py-3">
        <Text type="secondary">{t("adminUsers.permCatalogEmpty")}</Text>
      </div>
    );
  }

  if (!navReady) return null;

  return (
    <div
      className={cn(
        "flex flex-col gap-3.5",
        disabled && "pointer-events-none opacity-55",
      )}
    >
      {groups.map((group) => {
        const keys = group.blocks.flatMap((block) =>
          block.kind === "page"
            ? block.items.map((item) => item.key)
            : block.items.flatMap((chip) =>
                chip.kind === "permission" ? [chip.item.key] : [],
              ),
        );
        const checkedCount = keys.filter((k) => selectedSet.has(k)).length;
        const allChecked = checkedCount === keys.length && keys.length > 0;
        const indeterminate = checkedCount > 0 && !allChecked;
        const renderChips = (
          items: (
            | { kind: "permission"; item: PermissionCatalogItem }
            | { kind: "always"; key: string; label: string }
          )[],
        ) => (
          <div
            className="grid grid-cols-2 gap-2 max-[480px]:grid-cols-1"
            role="group"
          >
            {items.map((chip) => {
              if (chip.kind === "always") {
                return (
                  <div
                    key={chip.key}
                    className={cn(
                      PERM_CHIP_CLASS,
                      "cursor-default bg-muted text-muted-foreground hover:border-border hover:bg-muted",
                    )}
                    title={t("adminUsers.permAlwaysOn")}
                  >
                    <span className={PERM_CHIP_LABEL_CLASS}>{chip.label}</span>
                    <span className="shrink-0 text-[11px] leading-[1.2] text-muted-foreground">
                      {t("adminUsers.permAlwaysOn")}
                    </span>
                  </div>
                );
              }
              const item = chip.item;
              const checked = selectedSet.has(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={disabled}
                  aria-pressed={checked}
                  data-selected={checked}
                  className={cn(
                    PERM_CHIP_CLASS,
                    checked &&
                      "border-primary/45 bg-primary/10 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_18%,transparent)]",
                  )}
                  onClick={() => toggle(item.key, !checked)}
                >
                  <span
                    className="inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-border bg-background text-primary-foreground group-data-[selected=true]/perm:border-primary group-data-[selected=true]/perm:bg-primary"
                    aria-hidden
                  >
                    {checked ? <Check size={12} strokeWidth={2.5} /> : null}
                  </span>
                  <span className={PERM_CHIP_LABEL_CLASS}>{item.label}</span>
                </button>
              );
            })}
          </div>
        );
        const groupOpen = !collapsedIds.has(group.id);
        return (
          <section key={group.id} className="flex flex-col gap-2">
            <PermFoldHeader
              title={group.label}
              titleClassName={PERM_GROUP_TITLE_CLASS}
              open={groupOpen}
              disabled={disabled}
              checkable={keys.length > 0}
              checked={allChecked}
              indeterminate={indeterminate}
              countLabel={
                keys.length > 0 ? `${checkedCount}/${keys.length}` : null
              }
              onToggle={() => toggleCollapsed(group.id)}
              onCheck={(checked) => setGroup(keys, checked)}
            />
            {groupOpen
              ? group.blocks.map((block) => {
                  if (block.kind === "chips") {
                    const chipKey = block.items
                      .map((chip) =>
                        chip.kind === "always" ? chip.key : chip.item.key,
                      )
                      .join(",");
                    return <div key={chipKey}>{renderChips(block.items)}</div>;
                  }
                  const pageId = `${group.id}:${block.id}`;
                  const pageOpen = !collapsedIds.has(pageId);
                  const pageKeys = block.items.map((item) => item.key);
                  const pageChecked = pageKeys.filter((k) =>
                    selectedSet.has(k),
                  ).length;
                  const pageAll =
                    pageChecked === pageKeys.length && pageKeys.length > 0;
                  const pageIndeterminate = pageChecked > 0 && !pageAll;
                  return (
                    <div
                      key={block.id}
                      className={cn(
                        "flex flex-col gap-2 rounded-md bg-muted px-2.5 pt-2 pb-2.5",
                        !pageOpen && "pb-2",
                      )}
                    >
                      <PermFoldHeader
                        title={block.title}
                        titleClassName="text-xs font-semibold text-muted-foreground"
                        open={pageOpen}
                        disabled={disabled}
                        checkable={pageKeys.length > 0}
                        checked={pageAll}
                        indeterminate={pageIndeterminate}
                        countLabel={`${pageChecked}/${pageKeys.length}`}
                        onToggle={() => toggleCollapsed(pageId)}
                        onCheck={(checked) => setGroup(pageKeys, checked)}
                      />
                      {pageOpen
                        ? renderChips(
                            block.items.map((item) => ({
                              kind: "permission" as const,
                              item,
                            })),
                          )
                        : null}
                    </div>
                  );
                })
              : null}
          </section>
        );
      })}
    </div>
  );
}

/** Keeps the permissions field registered while the picker is unmounted. */
function PermissionValueKeeper(_props: {
  value?: string[];
  onChange?: (value: string[]) => void;
}) {
  return null;
}

export function CollapsiblePermissionsField({
  catalog,
}: {
  catalog: PermissionCatalogItem[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const permissions = Form.useWatch("permissions") as string[] | undefined;
  const count = permissions?.length ?? 0;

  return (
    <div className="flex flex-col gap-2.5">
      <div className={PERM_FOLD_HEADER_CLASS}>
        <button
          type="button"
          className={PERM_COLLAPSE_BTN_CLASS}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className={PERM_CHEVRON_CLASS} aria-hidden>
            {open ? (
              <ChevronDown size={14} strokeWidth={2} />
            ) : (
              <ChevronRight size={14} strokeWidth={2} />
            )}
          </span>
          <span className={PERM_GROUP_TITLE_CLASS}>
            {t("adminUsers.colPermissions")}
          </span>
        </button>
        <span className={PERM_GROUP_COUNT_CLASS}>
          {t("adminUsers.permCount", { count })}
        </span>
      </div>
      <Form.Item
        name="permissions"
        preserve
        hidden={!open}
        className={CREATE_USER_PERM_ITEM_CLASS}
      >
        {open ? (
          <PermissionCheckboxPicker catalog={catalog} />
        ) : (
          <PermissionValueKeeper />
        )}
      </Form.Item>
    </div>
  );
}

function PermissionSummary({
  row,
  permLabelByKey,
}: {
  row: UserRow;
  permLabelByKey: Map<string, string>;
}) {
  const { t } = useTranslation();
  if (row.role === "admin") {
    return (
      <span
        className={cn(
          PERM_BADGE_CLASS,
          "bg-primary/10 text-primary",
        )}
      >
        {t("adminUsers.permAll")}
      </span>
    );
  }
  const keys = row.permissions ?? [];
  if (keys.length === 0) {
    return (
      <span className="inline-flex h-[22px] items-center rounded-full px-2 text-xs leading-none whitespace-nowrap text-muted-foreground">
        —
      </span>
    );
  }
  const names = keys.map((key) => permLabelByKey.get(key) ?? key);
  return (
    <Tooltip title={names.join("、")}>
      <span className={PERM_BADGE_CLASS}>
        {t("adminUsers.permCount", { count: keys.length })}
      </span>
    </Tooltip>
  );
}

function RoleLegend() {
  const { t } = useTranslation();
  return (
    <div className={ROLE_LEGEND_CLASS} role="note">
      <span className={ROLE_LEGEND_LABEL_CLASS}>
        {t("adminUsers.roleLegendTitle")}
      </span>
      <p className={ROLE_LEGEND_TEXT_CLASS}>{t("adminUsers.roleLegend")}</p>
    </div>
  );
}

function UserCardGrid({
  rows,
  loading,
  agentsByUserId,
  agentsLoading,
  currentUserId,
  permLabelByKey,
  selectedIds,
  onToggleSelect,
  onTogglePatch,
  onEdit,
  onShowAgents,
  onResetPassword,
  onResetMfa,
  onDelete,
  onUnlockLogin,
  nowSec,
  userRoles,
}: UserCardGridProps) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  if (loading && rows.length === 0) {
    return (
      <div className="flex items-center justify-center p-[60px]">
        <Spin />
      </div>
    );
  }
  if (rows.length === 0) {
    return <Empty description={t("adminUsers.noUsers")} />;
  }
  return (
    <OctopCardGrid>
      {rows.map((row) => {
        const agentCount = agentsByUserId.get(row.id)?.length ?? 0;
        const isSelf = row.id === currentUserId;
        const selected = selectedSet.has(row.id);
        const displayName = row.display_name?.trim() || row.username;
        const remaining = lockRemainingSeconds(row, nowSec);
        const isLocked = remaining > 0;
        const failedCount = row.login_failed_count ?? 0;
        const facts = [
          `@${row.username}`,
          row.email?.trim() || t("adminUsers.noEmail"),
          row.last_login_at
            ? t("adminUsers.lastLoginAt", {
                time: formatRelativeLogin(row.last_login_at, timeZone, t),
              })
            : t("adminUsers.lastLoginNever"),
          isLocked
            ? t("adminUsers.loginLockActive", {
                minutes: Math.max(1, Math.ceil(remaining / 60)),
              })
            : failedCount > 0
            ? t("adminUsers.loginFailedCount", { count: failedCount })
            : "",
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <OctopCard
            key={row.id}
            className={cn(
              selected &&
                "border-primary shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_35%,transparent)]",
              isLocked && "border-[rgba(255,77,79,0.3)]",
              row.disabled && "opacity-[0.82]",
            )}
          >
            <OctopCardHeader>
              <OctopCardIcon>
                <ProfileAvatar
                  url={row.avatar_url}
                  icon={row.avatar_icon}
                  kind="user"
                  className={cn(
                    "flex size-full shrink-0 items-center justify-center overflow-hidden rounded-[6px] bg-transparent [&_img]:size-full [&_img]:object-cover [&_svg]:size-[26px]",
                    row.disabled && "grayscale-[0.35]",
                  )}
                />
              </OctopCardIcon>
              <OctopCardTitleBlock>
                <OctopCardNameRow>
                  <OctopCardName>{displayName}</OctopCardName>
                  {isSelf ? (
                    <OctopCardFlag>{t("adminUsers.you")}</OctopCardFlag>
                  ) : null}
                  <OctopCardState
                    style={
                      row.disabled
                        ? undefined
                        : {
                            color: "#52c41a",
                            background: "rgba(82, 196, 26, 0.12)",
                          }
                    }
                  >
                    {row.disabled ? t("common.disabled") : t("common.enabled")}
                  </OctopCardState>
                </OctopCardNameRow>
                <OctopCardId
                  value={String(row.id)}
                  label={t("skills.idLabel")}
                  copyTitle={t("skills.copyId")}
                />
              </OctopCardTitleBlock>
              <OctopCardHeaderActions>
                <Checkbox
                  checked={selected}
                  onChange={(e) => onToggleSelect(row.id, e.target.checked)}
                  className="m-0 inline-flex items-center leading-none"
                  aria-label={t("adminUsers.batchSelectUser", {
                    username: row.username,
                  })}
                />
                <Switch
                  size="small"
                  checked={!row.disabled}
                  onChange={(checked) =>
                    void onTogglePatch(row, { disabled: !checked })
                  }
                  aria-label={t("common.enabled")}
                />
              </OctopCardHeaderActions>
            </OctopCardHeader>

            <OctopCardDesc compact title={facts}>
              {facts || "\u00a0"}
            </OctopCardDesc>

            <div className={CARD_BODY_SECTION_CLASS}>
              <div className={CARD_BODY_ROW_CLASS}>
                <RoleNameMark row={row} roles={userRoles} />
                <PermissionSummary row={row} permLabelByKey={permLabelByKey} />
                {row.directory ? (
                  <OctopCardFlag>
                    {t("adminUsers.directoryBadge")}
                  </OctopCardFlag>
                ) : row.sso_linked ? (
                  <OctopCardFlag>{t("adminUsers.ssoBadge")}</OctopCardFlag>
                ) : null}
                {row.has_password ? (
                  <OctopCardFlag>{t("adminUsers.passwordBadge")}</OctopCardFlag>
                ) : null}
                {row.mfa_active ? (
                  <OctopCardFlag>{t("adminUsers.mfaBadge")}</OctopCardFlag>
                ) : null}
              </div>
            </div>

            <OctopCardFooter>
              <OctopCardFooterStart>
                <OctopCardChip onClick={() => onShowAgents(row)}>
                  <Bot size={12} />
                  {t("adminUsers.colAgents")} {agentsLoading ? "…" : agentCount}
                </OctopCardChip>
                {isLocked ? (
                  <OctopCardChip onClick={() => void onUnlockLogin(row)}>
                    <Lock size={12} />
                    {t("adminUsers.unlockLogin")}
                  </OctopCardChip>
                ) : null}
              </OctopCardFooterStart>
              <OctopCardFooterRight>
                <Tooltip title={t("common.edit")} mouseEnterDelay={0.5}>
                  <OctopCardIconBtn
                    onClick={() => onEdit(row)}
                    aria-label={t("common.edit")}
                  >
                    <Pencil size={14} />
                  </OctopCardIconBtn>
                </Tooltip>
                <Tooltip
                  title={t("adminUsers.resetPassword")}
                  mouseEnterDelay={0.5}
                >
                  <OctopCardIconBtn
                    onClick={() => onResetPassword(row)}
                    aria-label={t("adminUsers.resetPassword")}
                  >
                    <KeyRound size={14} />
                  </OctopCardIconBtn>
                </Tooltip>
                <Popconfirm
                  title={t("adminUsers.mfaResetConfirm", {
                    username: row.username,
                  })}
                  onConfirm={() => void onResetMfa(row)}
                >
                  <Tooltip
                    title={t("adminUsers.mfaReset")}
                    mouseEnterDelay={0.5}
                  >
                    <OctopCardIconBtn aria-label={t("adminUsers.mfaReset")}>
                      <ShieldCheck size={14} />
                    </OctopCardIconBtn>
                  </Tooltip>
                </Popconfirm>
                <Popconfirm
                  title={t("adminUsers.deleteConfirm", {
                    username: row.username,
                  })}
                  onConfirm={() => void onDelete(row)}
                  disabled={isSelf}
                >
                  <Tooltip
                    title={
                      isSelf ? t("adminUsers.deleteSelf") : t("common.delete")
                    }
                    mouseEnterDelay={0.5}
                  >
                    <OctopCardIconBtn
                      disabled={isSelf}
                      aria-label={t("common.delete")}
                    >
                      <Trash2 size={14} />
                    </OctopCardIconBtn>
                  </Tooltip>
                </Popconfirm>
              </OctopCardFooterRight>
            </OctopCardFooter>
          </OctopCard>
        );
      })}
    </OctopCardGrid>
  );
}

/**
 * Compact login-lock status indicator. Used by both the card view
 * (inline in a `userCard2Row`) and the table view (table cell).
 */
function UserLoginLock({
  row,
  nowSec,
  onUnlock,
}: {
  row: UserRow;
  nowSec: number;
  onUnlock: () => void;
}) {
  const { t } = useTranslation();
  const failedCount = row.login_failed_count ?? 0;
  if (!row.login_locked) {
    if (failedCount > 0) {
      return (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("adminUsers.loginFailedCount", { count: failedCount })}
        </Text>
      );
    }
    return (
      <Text type="secondary" style={{ fontSize: 12 }}>
        {t("adminUsers.loginLockNone")}
      </Text>
    );
  }
  const remaining = lockRemainingSeconds(row, nowSec);
  const minutes = Math.max(1, Math.ceil(remaining / 60));
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        flexWrap: "wrap",
        justifyContent: "flex-end",
      }}
    >
      <Tag
        color="error"
        style={{ margin: 0, fontSize: 11, lineHeight: "18px" }}
      >
        {t("adminUsers.loginLockActive", { minutes })}
      </Tag>
      <Button
        size="small"
        type="link"
        onClick={onUnlock}
        style={{ padding: 0, fontSize: 12, height: "auto" }}
      >
        {t("adminUsers.unlockLogin")}
      </Button>
    </span>
  );
}

export default function UsersListPanel() {
  const { t, i18n } = useTranslation();
  const setCurrentUser = useSetCurrentUser();
  const timeZone = useServerTimezone();
  const isMobile = useIsMobile();
  const [agents, setAgents] = useState<OctopAgent[]>([]);
  const [agentsLoading, setAgentsLoading] = useState(true);
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [expertTemplates, setExpertTemplates] = useState<
    ExpertTemplateOption[]
  >([]);
  const [pendingUserAvatar, setPendingUserAvatar] = useState<File | null>(null);
  const [pendingUserIcon, setPendingUserIcon] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ldapEnabled, setLdapEnabled] = useState(false);
  const [form] = Form.useForm<CreateValues>();
  const directoryAccount = Form.useWatch("directory", form) === true;
  const [editTarget, setEditTarget] = useState<UserRow | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editForm] = Form.useForm<EditValues>();
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetForm] = Form.useForm<ResetValues>();
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);
  const [actorIsAdmin, setActorIsAdmin] = useState(true);
  const [agentDrawerUser, setAgentDrawerUser] = useState<UserRow | null>(null);
  const [editAgent, setEditAgent] = useState<OctopAgent | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchTokenOpen, setBatchTokenOpen] = useState(false);
  const [batchTokenForm] = Form.useForm<BatchTokenFormValues>();
  const [batchMaxAgentsOpen, setBatchMaxAgentsOpen] = useState(false);
  const [batchMaxAgentsForm] = Form.useForm<BatchMaxAgentsFormValues>();
  const { viewMode, setViewMode, showCardView } = useCardTableView("table");
  const [permCatalog, setPermCatalog] = useState<PermissionCatalogItem[]>([]);
  const [userRoles, setUserRoles] = useState<UserRole[]>([]);
  const [fsTreeRoots, setFsTreeRoots] = useState<string[]>([HOST_FS_ROOT]);
  const [workspaceRootAllowed, setWorkspaceRootAllowed] = useState(true);

  const permLabelByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of permCatalog) {
      map.set(item.key, permFullLabel(item));
    }
    return map;
  }, [permCatalog]);

  const baselinePermissions = useMemo(
    () =>
      permCatalog
        .filter((p) => p.category === "settings" || p.category === "nav")
        .map((p) => p.key),
    [permCatalog],
  );

  const syncSelfAvatar = useCallback(
    (
      userId: number,
      avatar: { avatar_url?: string | null; avatar_icon?: string | null },
    ) => {
      setCurrentUser((prev) => {
        if (!prev || prev.id !== userId) return prev;
        return {
          ...prev,
          avatar_url: avatar.avatar_url ?? null,
          avatar_icon:
            avatar.avatar_icon === undefined
              ? prev.avatar_icon
              : avatar.avatar_icon,
        };
      });
    },
    [setCurrentUser],
  );

  const isSelfAdmin = useCallback(
    (row: UserRow) => row.id === currentUserId && row.role === "admin",
    [currentUserId],
  );

  const hasLockedUser = useMemo(
    () => rows.some((row) => row.login_locked),
    [rows],
  );
  const nowSec = useNowSeconds(hasLockedUser);

  const agentsByUserId = useMemo(() => {
    const map = new Map<number, OctopAgent[]>();
    for (const agent of agents) {
      if (agent.user_id == null) continue;
      const list = map.get(agent.user_id) ?? [];
      list.push(agent);
      map.set(agent.user_id, list);
    }
    return map;
  }, [agents]);

  const drawerAgents = agentDrawerUser
    ? agentsByUserId.get(agentDrawerUser.id) ?? []
    : [];

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const username = row.username.toLowerCase();
      const displayName = (row.display_name ?? "").trim().toLowerCase();
      const email = (row.email ?? "").trim().toLowerCase();
      const roleName = (row.role_name ?? "").trim().toLowerCase();
      return (
        username.includes(query) ||
        displayName.includes(query) ||
        email.includes(query) ||
        roleName.includes(query)
      );
    });
  }, [rows, searchQuery]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedVisibleCount = useMemo(
    () => filteredRows.filter((row) => selectedIdSet.has(row.id)).length,
    [filteredRows, selectedIdSet],
  );

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const toggleSelectOne = useCallback((id: number, checked: boolean) => {
    setSelectedIds((prev) => {
      if (checked) {
        return prev.includes(id) ? prev : [...prev, id];
      }
      return prev.filter((item) => item !== id);
    });
  }, []);

  const setSelectAllVisible = useCallback(
    (checked: boolean) => {
      const visibleIds = filteredRows.map((row) => row.id);
      setSelectedIds((prev) => {
        if (checked) {
          const next = new Set(prev);
          for (const id of visibleIds) next.add(id);
          return Array.from(next);
        }
        const drop = new Set(visibleIds);
        return prev.filter((id) => !drop.has(id));
      });
    },
    [filteredRows],
  );

  const refreshUsers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await request<UserRow[]>("/users");
      setRows(data);
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.loadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const reportBatchResult = useCallback(
    (body: BatchResponse) => {
      if (body.failed === 0) {
        message.success(
          t("adminUsers.batchSuccess", {
            count: body.succeeded,
            action: t(`adminUsers.batchAction.${body.action}`),
          }),
        );
        return;
      }
      if (body.succeeded === 0) {
        message.error(
          t("adminUsers.batchAllFailed", {
            failed: body.failed,
            action: t(`adminUsers.batchAction.${body.action}`),
          }),
        );
        return;
      }
      message.warning(
        t("adminUsers.batchPartial", {
          succeeded: body.succeeded,
          failed: body.failed,
          action: t(`adminUsers.batchAction.${body.action}`),
        }),
      );
    },
    [t],
  );

  const runBatch = useCallback(
    async (
      action: BatchAction,
      options?: {
        token_quota?: number | null;
        max_agents?: number | null;
      },
    ) => {
      if (selectedIds.length === 0) return;
      setBatchSubmitting(true);
      try {
        const body = await request<BatchResponse>("/users/batch", {
          method: "POST",
          body: JSON.stringify({
            user_ids: selectedIds,
            action,
            ...(action === "set_token_quota"
              ? { token_quota: options?.token_quota ?? null }
              : {}),
            ...(action === "set_max_agents"
              ? { max_agents: options?.max_agents ?? null }
              : {}),
          }),
        });
        reportBatchResult(body);
        clearSelection();
        setBatchTokenOpen(false);
        batchTokenForm.resetFields();
        setBatchMaxAgentsOpen(false);
        batchMaxAgentsForm.resetFields();
        void refreshUsers();
      } catch (err) {
        message.error(apiErrorMessage(err, t("adminUsers.batchFailed"), t));
      } finally {
        setBatchSubmitting(false);
      }
    },
    [
      selectedIds,
      reportBatchResult,
      clearSelection,
      batchTokenForm,
      batchMaxAgentsForm,
      refreshUsers,
      t,
    ],
  );

  const confirmBatchAction = (
    action: Extract<BatchAction, "enable" | "disable" | "delete">,
  ) => {
    if (selectedIds.length === 0) return;
    const titles = {
      enable: "adminUsers.batchEnableConfirm",
      disable: "adminUsers.batchDisableConfirm",
      delete: "adminUsers.batchDeleteConfirm",
    } as const;
    const hints = {
      enable: "adminUsers.batchEnableHint",
      disable: "adminUsers.batchDisableHint",
      delete: "adminUsers.batchDeleteHint",
    } as const;
    const okLabels = {
      enable: t("adminUsers.batchEnable"),
      disable: t("adminUsers.batchDisable"),
      delete: t("common.delete"),
    } as const;
    showConfirmModal({
      title: t(titles[action], { count: selectedIds.length }),
      content: t(hints[action]),
      okType: action === "delete" ? "danger" : "primary",
      okText: okLabels[action],
      cancelText: t("common.cancel"),
      onOk: () => runBatch(action),
    });
  };

  const openBatchToken = () => {
    batchTokenForm.setFieldsValue({
      limit_token_quota: true,
      token_quota: 10_000_000,
    });
    setBatchTokenOpen(true);
  };

  const submitBatchToken = async (values: BatchTokenFormValues) => {
    await runBatch("set_token_quota", {
      token_quota: values.limit_token_quota ? values.token_quota ?? null : null,
    });
  };

  const openBatchMaxAgents = () => {
    batchMaxAgentsForm.setFieldsValue({
      limit_max_agents: true,
      max_agents: 5,
    });
    setBatchMaxAgentsOpen(true);
  };

  const submitBatchMaxAgents = async (values: BatchMaxAgentsFormValues) => {
    await runBatch("set_max_agents", {
      max_agents: values.limit_max_agents ? values.max_agents ?? null : null,
    });
  };
  useEffect(() => {
    if (!hasLockedUser) return;
    const anyExpired = rows.some(
      (row) => row.login_locked && lockRemainingSeconds(row, nowSec) === 0,
    );
    if (anyExpired) void refreshUsers();
  }, [hasLockedUser, nowSec, rows, refreshUsers]);

  const refreshAgents = useCallback(async () => {
    setAgentsLoading(true);
    try {
      const data = await request<OctopAgent[]>("/agents?scope=all");
      setAgents(data);
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.loadFailed"), t));
      setAgents([]);
    } finally {
      setAgentsLoading(false);
    }
  }, [t]);

  const patchAgent = useCallback(
    (agentId: string, patch: Partial<OctopAgent>) => {
      setAgents((prev) =>
        prev.map((a) => (a.agent_id === agentId ? { ...a, ...patch } : a)),
      );
    },
    [],
  );

  const handleDrawerStateChange = useCallback(
    (agentId: string, newState: string) => {
      patchAgent(agentId, { state: newState });
    },
    [patchAgent],
  );

  const handleDrawerDeleted = useCallback(
    (agentId: string) => {
      setAgents((prev) => prev.filter((a) => a.agent_id !== agentId));
      void refreshAgents();
    },
    [refreshAgents],
  );

  const handleEditSaved = useCallback(
    (
      updated: Pick<
        OctopAgent,
        "agent_id" | "name" | "description" | "default_model"
      >,
    ) => {
      setEditAgent(null);
      patchAgent(updated.agent_id, {
        name: updated.name,
        description: updated.description,
        default_model: updated.default_model,
      });
      void refreshAgents();
    },
    [patchAgent, refreshAgents],
  );

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshUsers(), refreshAgents()]);
  }, [refreshUsers, refreshAgents]);

  useEffect(() => {
    void refreshAll();
    authApi
      .me()
      .then((u) => {
        setCurrentUserId(u.id);
        setActorIsAdmin(u.role === "admin");
      })
      .catch(() => {
        setCurrentUserId(null);
        setActorIsAdmin(false);
      });
    request<PermissionCatalogItem[]>("/users/permissions")
      .then(setPermCatalog)
      .catch(() => setPermCatalog([]));
    userRolesApi
      .list()
      .then(setUserRoles)
      .catch(() => setUserRoles([]));
    authApi
      .getLdapStatus()
      .then((status) => setLdapEnabled(status.enabled))
      .catch(() => setLdapEnabled(false));
    fetchFilesystemDefaults()
      .then((defaults) => {
        setFsTreeRoots(
          defaults.browse_roots?.length
            ? defaults.browse_roots
            : [defaults.tree_root],
        );
        setWorkspaceRootAllowed(!defaults.in_container);
      })
      .catch(() => {
        setFsTreeRoots([HOST_FS_ROOT]);
        setWorkspaceRootAllowed(true);
      });
  }, [refreshAll]);

  useEffect(() => {
    if (!createOpen) return;
    let cancelled = false;
    const lang = i18n.language.startsWith("zh") ? "zh" : "en";
    void request<{
      items: Array<{
        slug: string;
        label: { zh: string; en: string };
        description?: { zh?: string; en?: string };
        icon_url?: string | null;
        icon_name?: string | null;
      }>;
    }>("/experts/hub")
      .then((body) => {
        if (cancelled) return;
        const rows = Array.isArray(body.items) ? body.items : [];
        setExpertTemplates(
          rows.map((row) => ({
            id: row.slug,
            label: row.label?.[lang] || row.label?.en || row.slug,
            description:
              row.description?.[lang] || row.description?.en || undefined,
            icon_url: row.icon_url,
            icon_name: row.icon_name,
          })),
        );
        const ids = new Set(rows.map((row) => row.slug));
        const current = form.getFieldValue("expert_template_id");
        if (typeof current !== "string" || !ids.has(current)) {
          const next = ids.has(DEFAULT_EXPERT_TEMPLATE_ID)
            ? DEFAULT_EXPERT_TEMPLATE_ID
            : rows[0]?.slug;
          form.setFieldValue("expert_template_id", next);
        }
      })
      .catch(() => {
        if (!cancelled) setExpertTemplates([]);
      });
    return () => {
      cancelled = true;
    };
  }, [createOpen, form, i18n.language]);

  const onCreate = async (values: CreateValues) => {
    setSubmitting(true);
    try {
      const created = await request<UserRow>("/users", {
        method: "POST",
        body: JSON.stringify({
          username: values.username,
          display_name: values.display_name?.trim() || null,
          email: values.email?.trim() || null,
          ...(values.directory
            ? { directory: true }
            : { password: values.password }),
          role: values.role,
          permissions: values.role === "admin" ? [] : values.permissions ?? [],
          role_name: values.role_name?.trim() || null,
          ...policyPayload(values, { workspaceRootAllowed }),
          create_default_expert: Boolean(values.create_default_expert),
          expert_template_id: values.create_default_expert
            ? values.expert_template_id || DEFAULT_EXPERT_TEMPLATE_ID
            : null,
        }),
      });
      if (pendingUserAvatar) {
        try {
          await uploadUserAvatar(created.id, pendingUserAvatar);
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
          );
        }
      } else if (pendingUserIcon) {
        try {
          await request(`/users/${created.id}`, {
            method: "PATCH",
            body: JSON.stringify({ avatar_icon: pendingUserIcon }),
          });
        } catch (err) {
          message.error(
            apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
          );
        }
      }
      setPendingUserAvatar(null);
      setPendingUserIcon(null);
      message.success(
        t("adminUsers.createSuccess", { username: values.username }),
      );
      form.resetFields();
      setCreateOpen(false);
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.createFailed"), t));
    } finally {
      setSubmitting(false);
    }
  };

  const openCreate = () => {
    const userRole = userRoles.find((role) => role.user_role_id === "user");
    form.setFieldsValue({
      role: userRole?.user_role_id ?? "user",
      permissions: userRole
        ? [...userRole.permissions]
        : [...baselinePermissions],
      role_name: userRole?.user_role_name,
      username: undefined,
      display_name: undefined,
      email: undefined,
      directory: false,
      password: undefined,
      confirm: undefined,
      limit_workspace_root: false,
      workspace_root_dir: undefined,
      limit_token_quota: false,
      token_quota: undefined,
      limit_max_agents: false,
      max_agents: undefined,
      limit_allowed_backend_types: false,
      allowed_backend_types: undefined,
      default_backend_type: undefined,
      create_default_expert: true,
      expert_template_id: DEFAULT_EXPERT_TEMPLATE_ID,
      ...(userRole ? policyFieldsFromRole(userRole, workspaceRootAllowed) : {}),
    });
    setPendingUserAvatar(null);
    setPendingUserIcon(null);
    setCreateOpen(true);
  };

  const openEdit = (row: UserRow) => {
    setEditTarget(row);
    const matched =
      userRoles.find((role) => role.user_role_id === row.role) ??
      (row.role_name
        ? userRoles.find((role) => role.user_role_name === row.role_name)
        : undefined);
    editForm.setFieldsValue({
      display_name: row.display_name ?? "",
      email: row.email ?? "",
      role: matched?.user_role_id ?? row.role,
      permissions: [...(row.permissions ?? [])],
      role_name: row.role_name ?? matched?.user_role_name ?? undefined,
      limit_workspace_root: workspaceRootAllowed
        ? Boolean(row.workspace_root_dir)
        : false,
      workspace_root_dir: workspaceRootAllowed
        ? row.workspace_root_dir ?? undefined
        : undefined,
      limit_token_quota: row.token_quota != null,
      token_quota: row.token_quota ?? undefined,
      limit_max_agents: row.max_agents != null,
      max_agents: row.max_agents ?? undefined,
      limit_allowed_backend_types: (row.allowed_backend_types?.length ?? 0) > 0,
      allowed_backend_types: row.allowed_backend_types?.length
        ? [...row.allowed_backend_types]
        : undefined,
      default_backend_type: row.default_backend_type ?? undefined,
    });
  };

  const togglePatch = async (
    row: UserRow,
    patch: Partial<Pick<UserRow, "role" | "disabled" | "permissions">>,
  ): Promise<boolean> => {
    if (
      patch.role === "user" &&
      row.id === currentUserId &&
      row.role === "admin"
    ) {
      message.warning(t("adminUsers.demoteSelf"));
      return false;
    }
    try {
      await request(`/users/${row.id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      void refreshUsers();
      return true;
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.updateFailed"), t));
      return false;
    }
  };

  const onEditSubmit = async (values: EditValues) => {
    if (!editTarget) return;
    setEditSubmitting(true);
    try {
      await request(`/users/${editTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          display_name: values.display_name?.trim() || null,
          email: values.email?.trim() || null,
          role: values.role,
          permissions: values.role === "admin" ? [] : values.permissions ?? [],
          role_name: values.role_name?.trim() || null,
          ...policyPayload(values, { workspaceRootAllowed }),
        }),
      });
      setEditTarget(null);
      editForm.resetFields();
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.updateFailed"), t));
    } finally {
      setEditSubmitting(false);
    }
  };

  const onDelete = async (row: UserRow) => {
    try {
      await request(`/users/${row.id}`, { method: "DELETE" });
      message.success(t("adminUsers.deleteSuccess"));
      void refreshAll();
    } catch (err) {
      message.error(apiErrorMessage(err, t("common.deleteFailed"), t));
    }
  };

  const onResetSubmit = async (values: ResetValues) => {
    if (!resetTarget) return;
    setResetSubmitting(true);
    try {
      await request(`/users/${resetTarget.id}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ new_password: values.password }),
      });
      message.success(t("adminUsers.resetSuccess"));
      setResetTarget(null);
      resetForm.resetFields();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.resetFailed"), t));
    } finally {
      setResetSubmitting(false);
    }
  };

  const onResetMfa = async (row: UserRow) => {
    try {
      await authApi.adminResetMfa(row.id);
      message.success(t("adminUsers.mfaResetSuccess"));
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.mfaResetFailed"), t));
    }
  };

  const onUnlockLogin = async (row: UserRow) => {
    try {
      await request(`/users/${row.id}/unlock-login`, { method: "POST" });
      message.success(t("adminUsers.unlockLoginSuccess"));
      void refreshUsers();
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminUsers.unlockLoginFailed"), t));
    }
  };

  return (
    <>
      <div className={PAGE_TOP_CLASS}>
        <RoleLegend />
        <div className={GRID_TOOLBAR_CLASS}>
          <div className={USER_SEARCH_ROW_CLASS}>
            {showCardView ? (
              <Checkbox
                checked={
                  filteredRows.length > 0 &&
                  selectedVisibleCount === filteredRows.length
                }
                indeterminate={
                  selectedVisibleCount > 0 &&
                  selectedVisibleCount < filteredRows.length
                }
                disabled={filteredRows.length === 0}
                onChange={(e) => setSelectAllVisible(e.target.checked)}
              >
                {t("adminUsers.batchSelectAll")}
              </Checkbox>
            ) : null}
            <Input
              allowClear
              prefix={<Search size={14} />}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("adminUsers.searchPlaceholder")}
              className={USER_SEARCH_CLASS}
            />
          </div>
          <div className={GRID_TOOLBAR_RIGHT_CLASS}>
            <Segmented
              size="small"
              value={viewMode}
              onChange={(v) => setViewMode(v as "table" | "card")}
              options={[
                {
                  value: "card",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <LayoutGrid size={14} />
                      {t("adminUsers.viewCard", "卡片")}
                    </span>
                  ),
                },
                {
                  value: "table",
                  label: (
                    <span className={VIEW_MODE_LABEL_CLASS}>
                      <List size={14} />
                      {t("adminUsers.viewTable", "表格")}
                    </span>
                  ),
                },
              ]}
            />
            <Button
              icon={<RefreshCw size={14} />}
              onClick={() => void refreshAll()}
            >
              {t("common.refresh")}
            </Button>
            <Button
              icon={<Link2 size={14} />}
              onClick={() => setInviteOpen(true)}
            >
              {t("adminUsers.inviteUsers")}
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              onClick={openCreate}
            >
              {t("adminUsers.newUser")}
            </Button>
          </div>
        </div>
      </div>

      {selectedIds.length > 0 ? (
        <div
          className="-mt-1 mb-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-md border border-border bg-[color-mix(in_srgb,var(--primary)_6%,var(--background))] px-3 py-2.5"
          role="toolbar"
        >
          <span className="text-[13px] font-semibold text-foreground">
            {t("adminUsers.batchSelected", { count: selectedIds.length })}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              icon={<Power size={14} />}
              loading={batchSubmitting}
              onClick={() => confirmBatchAction("enable")}
            >
              {t("adminUsers.batchEnable")}
            </Button>
            <Button
              size="small"
              icon={<PowerOff size={14} />}
              loading={batchSubmitting}
              onClick={() => confirmBatchAction("disable")}
            >
              {t("adminUsers.batchDisable")}
            </Button>
            <Button
              size="small"
              icon={<Coins size={14} />}
              loading={batchSubmitting}
              onClick={openBatchToken}
            >
              {t("adminUsers.batchSetToken")}
            </Button>
            <Button
              size="small"
              icon={<Bot size={14} />}
              loading={batchSubmitting}
              onClick={openBatchMaxAgents}
            >
              {t("adminUsers.batchSetMaxAgents")}
            </Button>
            <Button
              size="small"
              danger
              icon={<Trash2 size={14} />}
              loading={batchSubmitting}
              onClick={() => confirmBatchAction("delete")}
            >
              {t("common.delete")}
            </Button>
            <Button
              size="small"
              type="text"
              icon={<X size={14} />}
              onClick={clearSelection}
              aria-label={t("adminUsers.batchClear")}
            >
              {t("adminUsers.batchClear")}
            </Button>
          </div>
        </div>
      ) : null}

      {showCardView ? (
        <UserCardGrid
          rows={filteredRows}
          loading={loading}
          agentsByUserId={agentsByUserId}
          agentsLoading={agentsLoading}
          currentUserId={currentUserId}
          permLabelByKey={permLabelByKey}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelectOne}
          onTogglePatch={togglePatch}
          onEdit={openEdit}
          onShowAgents={setAgentDrawerUser}
          onResetPassword={(row) => {
            setResetTarget(row);
            resetForm.resetFields();
          }}
          onResetMfa={onResetMfa}
          onDelete={onDelete}
          onUnlockLogin={onUnlockLogin}
          nowSec={nowSec}
          userRoles={userRoles}
        />
      ) : (
        <ResizableTable
          storageKey="admin-users"
          rowKey="id"
          size="middle"
          loading={loading}
          dataSource={filteredRows}
          pagination={false}
          scroll={{ x: 1160 }}
          rowSelection={{
            selectedRowKeys: selectedIds,
            onChange: (keys) => setSelectedIds(keys.map((key) => Number(key))),
            preserveSelectedRowKeys: true,
          }}
          rowClassName={(row) =>
            cn(
              row.disabled && "opacity-[0.72]",
              row.login_locked && "[&_td]:bg-[rgba(255,77,79,0.03)]",
            )
          }
          columns={[
            {
              title: t("adminUsers.colUsername"),
              width: 190,
              fixed: isMobile ? undefined : "left",
              render: (_, row) => {
                const displayName = row.display_name?.trim() || row.username;
                return (
                  <div className={USER_CELL_CLASS}>
                    <ProfileAvatar
                      url={row.avatar_url}
                      icon={row.avatar_icon}
                      kind="user"
                      className={USER_CELL_AVATAR_CLASS}
                    />
                    <span className={USER_CELL_TEXT_CLASS}>
                      <span className={USER_CELL_NAME_CLASS}>
                        {displayName}
                        {row.id === currentUserId && (
                          <span className="rounded-[4px] bg-primary/10 px-[5px] py-0 text-[10px] leading-4 font-semibold text-primary">
                            {t("adminUsers.you")}
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        @{row.username}
                      </span>
                    </span>
                  </div>
                );
              },
            },
            {
              title: t("adminUsers.colEmail"),
              width: 108,
              ellipsis: true,
              render: (_, row) => (
                <span className={USER_CELL_MUTED_CLASS}>
                  {row.email?.trim() || "—"}
                </span>
              ),
            },
            {
              title: t("adminUsers.colAuth"),
              width: 110,
              render: (_, row) => {
                const parts = [
                  row.directory
                    ? t("adminUsers.directoryBadge")
                    : row.sso_linked
                    ? t("adminUsers.ssoBadge")
                    : null,
                  row.has_password ? t("adminUsers.passwordBadge") : null,
                  row.mfa_active ? t("adminUsers.mfaBadge") : null,
                ].filter(Boolean);
                return (
                  <span className={USER_CELL_MUTED_CLASS}>
                    {parts.length ? parts.join(" · ") : "—"}
                  </span>
                );
              },
            },
            {
              title: t("adminUsers.colAgents"),
              width: 72,
              render: (_, row) => {
                const count = agentsByUserId.get(row.id)?.length ?? 0;
                return (
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-[13px] text-muted-foreground tabular-nums hover:text-foreground"
                    onClick={() => setAgentDrawerUser(row)}
                  >
                    <Bot size={13} />
                    {agentsLoading ? "…" : count}
                  </button>
                );
              },
            },
            {
              title: t("adminUsers.colRoleName"),
              width: 120,
              render: (_, row) => (
                <RoleNameMark
                  row={row}
                  roles={userRoles}
                  className={USER_CELL_MUTED_CLASS}
                />
              ),
            },
            {
              title: t("adminUsers.colPermissions"),
              width: 120,
              render: (_, row) => (
                <PermissionSummary row={row} permLabelByKey={permLabelByKey} />
              ),
            },
            {
              title: t("common.enabled"),
              width: 78,
              render: (_, row) => (
                <Switch
                  size="small"
                  checked={!row.disabled}
                  onChange={(checked) =>
                    togglePatch(row, { disabled: !checked })
                  }
                />
              ),
            },
            {
              title: t("adminUsers.colCreatedAt"),
              dataIndex: "created_at",
              width: 152,
              render: (ts: number | undefined) => (
                <span className={USER_CELL_MUTED_CLASS}>
                  {formatUserTs(ts, timeZone)}
                </span>
              ),
            },
            {
              title: t("adminUsers.colLastLogin"),
              dataIndex: "last_login_at",
              width: 106,
              render: (ts: number | null | undefined) => (
                <Tooltip title={ts ? formatUserTs(ts, timeZone) : undefined}>
                  <span className={USER_CELL_MUTED_CLASS}>
                    {ts ? formatRelativeLogin(ts, timeZone, t) : "—"}
                  </span>
                </Tooltip>
              ),
            },
            {
              title: t("adminUsers.colLoginLock"),
              width: 104,
              render: (_, row) => (
                <UserLoginLock
                  row={row}
                  nowSec={nowSec}
                  onUnlock={() => void onUnlockLogin(row)}
                />
              ),
            },
            {
              title: t("adminUsers.colActions"),
              width: 120,
              fixed: isMobile ? undefined : "right",
              render: (_, row) => (
                <Space size={4}>
                  <Tooltip title={t("common.edit")}>
                    <button
                      type="button"
                      className={USER_CARD_ICON_BTN_CLASS}
                      onClick={() => openEdit(row)}
                      aria-label={t("common.edit")}
                    >
                      <Pencil size={14} />
                    </button>
                  </Tooltip>
                  <Tooltip title={t("adminUsers.resetPassword")}>
                    <button
                      type="button"
                      className={USER_CARD_ICON_BTN_CLASS}
                      onClick={() => {
                        setResetTarget(row);
                        resetForm.resetFields();
                      }}
                      aria-label={t("adminUsers.resetPassword")}
                    >
                      <KeyRound size={14} />
                    </button>
                  </Tooltip>
                  <Popconfirm
                    title={t("adminUsers.mfaResetConfirm", {
                      username: row.username,
                    })}
                    onConfirm={() => void onResetMfa(row)}
                  >
                    <Tooltip title={t("adminUsers.mfaReset")}>
                      <button
                        type="button"
                        className={USER_CARD_ICON_BTN_CLASS}
                        aria-label={t("adminUsers.mfaReset")}
                      >
                        <ShieldCheck size={14} />
                      </button>
                    </Tooltip>
                  </Popconfirm>
                  <Popconfirm
                    title={t("adminUsers.deleteConfirm", {
                      username: row.username,
                    })}
                    onConfirm={() => onDelete(row)}
                    disabled={row.id === currentUserId}
                  >
                    <Tooltip
                      title={
                        row.id === currentUserId
                          ? t("adminUsers.deleteSelf")
                          : t("common.delete")
                      }
                    >
                      <button
                        type="button"
                        className={cn(
                          USER_CARD_ICON_BTN_CLASS,
                          USER_CARD_ICON_BTN_DANGER_CLASS,
                        )}
                        disabled={row.id === currentUserId}
                        aria-label={t("common.delete")}
                      >
                        <Trash2 size={14} />
                      </button>
                    </Tooltip>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      )}

      <Sheet
        open={agentDrawerUser !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setAgentDrawerUser(null);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {agentDrawerUser
                ? t("adminUsers.agentsDrawerTitle", {
                    username: agentDrawerUser.username,
                  })
                : ""}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            <Spin spinning={agentsLoading}>
              {drawerAgents.length === 0 ? (
                <Empty description={t("adminUsers.noAgents")} />
              ) : (
                <div
                  className={CARD_GRID_CLASS}
                  style={{
                    gridTemplateColumns: "1fr",
                    padding: "8px 0 24px",
                  }}
                >
                  {drawerAgents.map((agent) => (
                    <AgentCard
                      key={agent.agent_id}
                      agent={agent}
                      iconName={agent.icon_name}
                      iconUrl={agent.icon_url}
                      accentColor={agent.color}
                      onEdit={(id) =>
                        setEditAgent(
                          drawerAgents.find((a) => a.agent_id === id) ?? null,
                        )
                      }
                      onDeleted={handleDrawerDeleted}
                      onStateChange={handleDrawerStateChange}
                      onPollSettled={() => void refreshAgents()}
                    />
                  ))}
                </div>
              )}
            </Spin>
          </div>
        </SheetContent>
      </Sheet>

      <EditAgentDrawer
        open={editAgent !== null}
        agent={editAgent}
        onClose={() => setEditAgent(null)}
        onSaved={handleEditSaved}
      />

      <InviteDrawer open={inviteOpen} onClose={() => setInviteOpen(false)} />

      <Sheet
        open={createOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setCreateOpen(false);
            form.resetFields();
          }
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{
            width: Math.min(
              520,
              typeof window !== "undefined" ? window.innerWidth - 24 : 520,
            ),
            maxWidth: "100vw",
          }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("adminUsers.modalNewTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <Form<CreateValues>
          form={form}
          layout="vertical"
          requiredMark={false}
          onFinish={onCreate}
          initialValues={{
            role: "user",
            permissions: [],
            limit_workspace_root: false,
            limit_token_quota: false,
            limit_max_agents: false,
            limit_allowed_backend_types: false,
            create_default_expert: true,
            expert_template_id: DEFAULT_EXPERT_TEMPLATE_ID,
          }}
        >
          <div data-create-section="" className={CREATE_SECTION_CLASS}>
            <div className={CREATE_SECTION_TITLE_CLASS}>
              {t("adminUsers.createSectionAccount")}
            </div>
            <ProfileAvatarPicker
              kind="user"
              icon={pendingUserIcon}
              onPick={async (file) => {
                setPendingUserAvatar(file);
              }}
              onSelectIcon={(icon) => {
                setPendingUserIcon(icon);
                setPendingUserAvatar(null);
              }}
              onRemove={() => setPendingUserAvatar(null)}
            />
            <Form.Item
              label={t("adminUsers.formUsername")}
              name="username"
              rules={[
                { required: true, message: t("adminUsers.formUsername") },
                {
                  pattern: /^[a-zA-Z0-9_-]{1,64}$/,
                  message: t("wizard.admin.usernameRule"),
                },
              ]}
            >
              <Input prefix={<User {...FIELD_ICON_PROPS} />} autoFocus />
            </Form.Item>
            <Form.Item
              label={t("adminUsers.formDisplayName")}
              name="display_name"
            >
              <Input prefix={<IdCard {...FIELD_ICON_PROPS} />} />
            </Form.Item>
            <Form.Item
              label={t("adminUsers.formEmail")}
              name="email"
              rules={[
                {
                  type: "email",
                  message: t("adminUsers.formEmailInvalid"),
                },
              ]}
            >
              <Input
                prefix={<Mail {...FIELD_ICON_PROPS} />}
                type="email"
                autoComplete="email"
              />
            </Form.Item>
            {ldapEnabled && (
              <Form.Item
                name="directory"
                label={t("adminUsers.formDirectory")}
                extra={t("adminUsers.formDirectoryHint")}
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
            )}
            {!directoryAccount && (
              <>
                <Form.Item
                  label={t("adminUsers.formPassword")}
                  name="password"
                  rules={[
                    { required: true, message: t("adminUsers.formPassword") },
                  ]}
                >
                  <Input.Password
                    prefix={<Lock {...FIELD_ICON_PROPS} />}
                    autoComplete="new-password"
                  />
                </Form.Item>
                <Form.Item
                  label={t("adminUsers.formPasswordConfirm")}
                  name="confirm"
                  dependencies={["password"]}
                  rules={[
                    {
                      required: true,
                      message: t("adminUsers.formPasswordConfirm"),
                    },
                    ({ getFieldValue }) => ({
                      validator(_, value) {
                        if (!value || getFieldValue("password") === value) {
                          return Promise.resolve();
                        }
                        return Promise.reject(
                          new Error(t("wizard.admin.passwordMismatch")),
                        );
                      },
                    }),
                  ]}
                >
                  <Input.Password
                    prefix={<LockOpen {...FIELD_ICON_PROPS} />}
                    autoComplete="new-password"
                  />
                </Form.Item>
              </>
            )}
          </div>

          <div data-create-section="" className={CREATE_SECTION_CLASS}>
            <div className={CREATE_SECTION_TITLE_CLASS}>
              {t("adminUsers.createSectionAccess")}
            </div>
            <div className={cn(PERM_ADMIN_HINT_CLASS, PERM_SECTION_HINT_CLASS)}>
              <CircleHelp size={15} strokeWidth={2} />
              <span>{t("adminUsers.permEditHint")}</span>
            </div>
            <UserRoleField
              roles={userRoles}
              workspaceRootAllowed={workspaceRootAllowed}
              actorIsAdmin={actorIsAdmin}
            />
            <Form.Item
              noStyle
              shouldUpdate={(prev, cur) => prev.role !== cur.role}
            >
              {({ getFieldValue }) => {
                const isAdminRole = getFieldValue("role") === "admin";
                if (isAdminRole) {
                  return (
                    <div className={PERM_ADMIN_HINT_CLASS}>
                      <ShieldCheck size={15} strokeWidth={2} />
                      <span>{t("adminUsers.permAllHint")}</span>
                    </div>
                  );
                }
                return <CollapsiblePermissionsField catalog={permCatalog} />;
              }}
            </Form.Item>
          </div>

          <div data-create-section="" className={CREATE_SECTION_CLASS}>
            <div className={CREATE_SECTION_TITLE_CLASS}>
              {t("adminUsers.createSectionExpert")}
            </div>
            <Form.Item
              label={t("adminUsers.createDefaultExpert")}
              name="create_default_expert"
              valuePropName="checked"
              extra={t("adminUsers.createDefaultExpertHint")}
            >
              <Switch />
            </Form.Item>
            <Form.Item
              noStyle
              shouldUpdate={(prev, cur) =>
                prev.create_default_expert !== cur.create_default_expert
              }
            >
              {({ getFieldValue }) =>
                getFieldValue("create_default_expert") ? (
                  <Form.Item
                    label={t("adminUsers.expertTemplate")}
                    name="expert_template_id"
                    rules={
                      expertTemplates.length > 0
                        ? [
                            {
                              required: true,
                              message: t("adminUsers.expertTemplateRequired"),
                            },
                          ]
                        : []
                    }
                  >
                    <ExpertTemplatePicker options={expertTemplates} />
                  </Form.Item>
                ) : null
              }
            </Form.Item>
          </div>

          <ResourcePolicyFields
            fsTreeRoots={fsTreeRoots}
            workspaceRootAllowed={workspaceRootAllowed}
          />
        </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button
              onClick={() => {
                setCreateOpen(false);
                form.resetFields();
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="primary"
              loading={submitting}
              onClick={() => form.submit()}
            >
              {t("common.create")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet
        open={editTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setEditTarget(null);
            editForm.resetFields();
          }
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{
            width: Math.min(
              520,
              typeof window !== "undefined" ? window.innerWidth - 24 : 520,
            ),
            maxWidth: "100vw",
          }}
        >
          <SheetHeader className="border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {editTarget
                ? t("adminUsers.modalEditTitle", {
                    username: editTarget.username,
                  })
                : t("common.edit")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <Form<EditValues>
          form={editForm}
          layout="vertical"
          requiredMark={false}
          onFinish={onEditSubmit}
        >
          <div data-create-section="" className={CREATE_SECTION_CLASS}>
            <div className={CREATE_SECTION_TITLE_CLASS}>
              {t("adminUsers.createSectionAccount")}
            </div>
            {editTarget ? (
              <ProfileAvatarPicker
                kind="user"
                avatarUrl={editTarget.avatar_url}
                icon={editTarget.avatar_icon}
                onSelectIcon={async (icon) => {
                  try {
                    const updated = await request<UserRow>(
                      `/users/${editTarget.id}`,
                      {
                        method: "PATCH",
                        body: JSON.stringify({ avatar_icon: icon }),
                      },
                    );
                    setEditTarget({
                      ...editTarget,
                      avatar_url: updated.avatar_url,
                      avatar_icon: updated.avatar_icon,
                    });
                    syncSelfAvatar(editTarget.id, updated);
                    void refreshUsers();
                  } catch (err) {
                    message.error(
                      apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
                    );
                    throw err;
                  }
                }}
                onPick={async (file) => {
                  try {
                    const result = await uploadUserAvatar(editTarget.id, file);
                    setEditTarget({
                      ...editTarget,
                      avatar_url: result.avatar_url,
                    });
                    syncSelfAvatar(editTarget.id, {
                      avatar_url: result.avatar_url,
                    });
                    void refreshUsers();
                  } catch (err) {
                    message.error(
                      apiErrorMessage(err, t("experts.avatarUploadFailed"), t),
                    );
                    throw err;
                  }
                }}
                onRemove={async () => {
                  try {
                    await deleteUserAvatar(editTarget.id);
                    setEditTarget({ ...editTarget, avatar_url: null });
                    syncSelfAvatar(editTarget.id, { avatar_url: null });
                    void refreshUsers();
                  } catch (err) {
                    message.error(
                      apiErrorMessage(err, t("experts.avatarRemoveFailed"), t),
                    );
                    throw err;
                  }
                }}
              />
            ) : null}
            <Form.Item
              label={t("adminUsers.formDisplayName")}
              name="display_name"
            >
              <Input prefix={<IdCard {...FIELD_ICON_PROPS} />} />
            </Form.Item>
            <Form.Item
              label={t("adminUsers.formEmail")}
              name="email"
              rules={[
                {
                  type: "email",
                  message: t("adminUsers.formEmailInvalid"),
                },
              ]}
            >
              <Input
                prefix={<Mail {...FIELD_ICON_PROPS} />}
                type="email"
                autoComplete="email"
              />
            </Form.Item>
          </div>

          <div data-create-section="" className={CREATE_SECTION_CLASS}>
            <div className={CREATE_SECTION_TITLE_CLASS}>
              {t("adminUsers.createSectionAccess")}
            </div>
            <div className={cn(PERM_ADMIN_HINT_CLASS, PERM_SECTION_HINT_CLASS)}>
              <CircleHelp size={15} strokeWidth={2} />
              <span>{t("adminUsers.permEditHint")}</span>
            </div>
            <UserRoleField
              roles={userRoles}
              workspaceRootAllowed={workspaceRootAllowed}
              confirmOverwrite
              actorIsAdmin={actorIsAdmin}
              disabled={Boolean(editTarget && isSelfAdmin(editTarget))}
              diverged={
                Boolean(editTarget) &&
                userRoleDrift(editTarget as UserRow, userRoles) === "changed"
              }
              snapshotName={editTarget?.role_name}
              staleName={
                editTarget?.role_name &&
                !userRoles.some(
                  (role) =>
                    role.user_role_id === editTarget.role ||
                    role.user_role_name === editTarget.role_name,
                )
                  ? editTarget.role_name
                  : null
              }
            />
            {editTarget && isSelfAdmin(editTarget) ? (
              <div className={PERM_ADMIN_HINT_CLASS}>
                <span>{t("adminUsers.demoteSelf")}</span>
              </div>
            ) : null}
            <Form.Item
              noStyle
              shouldUpdate={(prev, cur) => prev.role !== cur.role}
            >
              {({ getFieldValue }) => {
                const isAdminRole = getFieldValue("role") === "admin";
                if (isAdminRole) {
                  return (
                    <div className={PERM_ADMIN_HINT_CLASS}>
                      <ShieldCheck size={15} strokeWidth={2} />
                      <span>{t("adminUsers.permAllHint")}</span>
                    </div>
                  );
                }
                return <CollapsiblePermissionsField catalog={permCatalog} />;
              }}
            </Form.Item>
          </div>

          <ResourcePolicyFields
            fsTreeRoots={fsTreeRoots}
            workspaceRootAllowed={workspaceRootAllowed}
          />
        </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button
              onClick={() => {
                setEditTarget(null);
                editForm.resetFields();
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="primary"
              loading={editSubmitting}
              onClick={() => editForm.submit()}
            >
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Modal
        title={
          resetTarget
            ? t("adminUsers.modalResetTitle", {
                username: resetTarget.username,
              })
            : ""
        }
        open={resetTarget !== null}
        onCancel={() => {
          setResetTarget(null);
          resetForm.resetFields();
        }}
        onOk={() => resetForm.submit()}
        okText={t("common.reset")}
        cancelText={t("common.cancel")}
        confirmLoading={resetSubmitting}
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
          {t("adminUsers.resetHint")}
        </Text>
        <Form<ResetValues>
          form={resetForm}
          layout="vertical"
          onFinish={onResetSubmit}
        >
          <Form.Item
            label={t("adminUsers.newPassword")}
            name="password"
            rules={[
              { required: true, message: t("adminUsers.newPasswordRequired") },
            ]}
          >
            <Input.Password
              autoComplete="new-password"
              prefix={
                <Lock size={14} style={{ color: "var(--muted-foreground)" }} />
              }
            />
          </Form.Item>
          <Form.Item
            label={t("adminUsers.formPasswordConfirm")}
            name="confirm"
            dependencies={["password"]}
            rules={[
              { required: true, message: t("adminUsers.formPasswordConfirm") },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue("password") === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(
                    new Error(t("wizard.admin.passwordMismatch")),
                  );
                },
              }),
            ]}
          >
            <Input.Password
              autoComplete="new-password"
              prefix={
                <LockOpen
                  size={14}
                  style={{ color: "var(--muted-foreground)" }}
                />
              }
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t("adminUsers.batchSetTokenTitle", {
          count: selectedIds.length,
        })}
        open={batchTokenOpen}
        onCancel={() => {
          setBatchTokenOpen(false);
          batchTokenForm.resetFields();
        }}
        onOk={() => batchTokenForm.submit()}
        okText={t("common.confirm")}
        cancelText={t("common.cancel")}
        confirmLoading={batchSubmitting}
        destroyOnHidden
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          {t("adminUsers.batchSetTokenHint")}
        </Text>
        <Form<BatchTokenFormValues>
          form={batchTokenForm}
          layout="vertical"
          onFinish={(values) => void submitBatchToken(values)}
        >
          <Form.Item
            label={t("adminUsers.policyTokenQuota")}
            extra={t("adminUsers.policyTokenQuotaHint")}
          >
            <Form.Item name="limit_token_quota" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) =>
              prev.limit_token_quota !== cur.limit_token_quota
            }
          >
            {({ getFieldValue }) =>
              getFieldValue("limit_token_quota") ? (
                <Form.Item
                  name="token_quota"
                  rules={[
                    {
                      required: true,
                      message: t("adminUsers.policyTokenQuotaRequired"),
                    },
                  ]}
                >
                  <TokenQuotaInput />
                </Form.Item>
              ) : null
            }
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t("adminUsers.batchSetMaxAgentsTitle", {
          count: selectedIds.length,
        })}
        open={batchMaxAgentsOpen}
        onCancel={() => {
          setBatchMaxAgentsOpen(false);
          batchMaxAgentsForm.resetFields();
        }}
        onOk={() => batchMaxAgentsForm.submit()}
        okText={t("common.confirm")}
        cancelText={t("common.cancel")}
        confirmLoading={batchSubmitting}
        destroyOnHidden
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          {t("adminUsers.batchSetMaxAgentsHint")}
        </Text>
        <Form<BatchMaxAgentsFormValues>
          form={batchMaxAgentsForm}
          layout="vertical"
          onFinish={(values) => void submitBatchMaxAgents(values)}
        >
          <Form.Item
            label={t("adminUsers.policyMaxAgents")}
            extra={t("adminUsers.policyMaxAgentsHint")}
          >
            <Form.Item name="limit_max_agents" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) =>
              prev.limit_max_agents !== cur.limit_max_agents
            }
          >
            {({ getFieldValue }) =>
              getFieldValue("limit_max_agents") ? (
                <Form.Item
                  name="max_agents"
                  rules={[
                    {
                      required: true,
                      message: t("adminUsers.policyMaxAgentsRequired"),
                    },
                  ]}
                >
                  <MaxAgentsInput />
                </Form.Item>
              ) : null
            }
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
