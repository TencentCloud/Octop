import { useEffect, useState } from "react";

import type { TFunction } from "i18next";
import { type UserRole } from "@/api/modules/userRoles";
import {
  calendarDaysAgo,
  formatServerDateTime,
  formatServerYmd,
} from "@/utils/formatMessageTime";

export interface UserRow {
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
  token_period?: string | null;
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
  token_period?: string | null;
  limit_max_agents?: boolean;
  max_agents?: number | null;
  limit_allowed_backend_types?: boolean;
  allowed_backend_types?: string[];
  default_backend_type?: string;
}

export interface CreateValues extends PolicyFormValues {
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

export interface EditValues extends PolicyFormValues {
  display_name?: string;
  email?: string;
  role: string;
  permissions?: string[];
  role_name?: string | null;
}

export interface ResetValues {
  password: string;
  confirm: string;
}

export function policyFieldsFromRole(
  role: UserRole,
  workspaceRootAllowed: boolean,
): PolicyFormValues {
  return {
    limit_workspace_root:
      workspaceRootAllowed && Boolean(role.workspace_root_dir),
    workspace_root_dir: role.workspace_root_dir ?? undefined,
    limit_token_quota: role.token_quota != null,
    token_quota: role.token_quota ?? undefined,
    token_period:
      role.token_period === "daily" || role.token_period === "monthly"
        ? role.token_period
        : "lifetime",
    limit_max_agents: role.max_agents != null,
    max_agents: role.max_agents ?? undefined,
    limit_allowed_backend_types: (role.allowed_backend_types?.length ?? 0) > 0,
    allowed_backend_types: role.allowed_backend_types?.length
      ? [...role.allowed_backend_types]
      : undefined,
    default_backend_type: role.default_backend_type ?? undefined,
  };
}

export function useNowSeconds(active: boolean): number {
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

export function lockRemainingSeconds(row: UserRow, nowSec: number): number {
  if (!row.login_locked || !row.login_locked_until) return 0;
  return Math.max(0, row.login_locked_until - nowSec);
}

export function formatUserTs(ts: number | undefined, timeZone: string): string {
  if (!ts) return "—";
  return formatServerDateTime(ts, timeZone);
}

/** Today, yesterday, N days ago, or a calendar date. */
export function formatRelativeLogin(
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

export type BatchAction =
  | "enable"
  | "disable"
  | "delete"
  | "set_token_quota"
  | "set_max_agents";

export interface BatchResponse {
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

export interface BatchTokenFormValues {
  limit_token_quota?: boolean;
  token_quota?: number | null;
  token_period?: string | null;
}

export interface BatchMaxAgentsFormValues {
  limit_max_agents?: boolean;
  max_agents?: number | null;
}

export function policyPayload(
  values: PolicyFormValues,
  options: { workspaceRootAllowed: boolean },
): {
  workspace_root_dir: string | null;
  token_quota: number | null;
  token_period: string | null;
  max_agents: number | null;
  allowed_backend_types: string[] | null;
  default_backend_type: string | null;
} {
  return {
    workspace_root_dir:
      options.workspaceRootAllowed && values.limit_workspace_root
        ? values.workspace_root_dir?.trim() || null
        : null,
    token_quota: values.limit_token_quota ? (values.token_quota ?? null) : null,
    token_period: values.limit_token_quota
      ? values.token_period === "daily" || values.token_period === "monthly"
        ? values.token_period
        : null
      : null,
    max_agents: values.limit_max_agents ? (values.max_agents ?? null) : null,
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
    const period = flat.token_period;
    const value =
      period === "daily" || period === "monthly"
        ? `${flat.token_quota}:${period}`
        : String(flat.token_quota);
    policies.push({ name: "token_quota", value });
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
