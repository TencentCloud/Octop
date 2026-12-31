import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { request } from "@/api/request";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { clearFormDraft } from "@/utils/formDraft";
import type { StorageBackendRow } from "./useStorageBackends";
import { storageProbeMessage } from "./storageProbeMessage";

export interface StorageForm {
  name: string;
  kind: string;
  access_key: string;
  secret_key: string;
  bucket: string;
  region: string;
  endpoint?: string;
  config_json?: string;
  note?: string;
  sandbox_lifecycle?: "ephemeral" | "persistent";
  sandbox_scope?: string;
  sandbox_prefix?: string;
  sandbox_id?: string;
  username?: string;
}

export function cubeSandboxScope(raw: unknown): "agent" | "user" {
  return raw === "user" ? "user" : "agent";
}

export function e2bCompatLifecycle(raw: unknown): "ephemeral" | "persistent" {
  return raw === "persistent" ? "persistent" : "ephemeral";
}

export function parseConfigObject(
  raw: string | undefined,
): Record<string, unknown> {
  try {
    const trimmed = raw ? raw.trim() : "";
    const parsed = JSON.parse(trimmed || "{}") as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return { ...(parsed as Record<string, unknown>) };
    }
  } catch {
    return {};
  }
  return {};
}

export function buildStorageCreateValues(kind: string): Partial<StorageForm> {
  const values: Partial<StorageForm> = { kind };
  if (kind === "docker") {
    values.bucket = "python:3.12-slim";
    values.sandbox_scope = "agent";
    values.sandbox_prefix = "octop_sandbox";
  } else if (kind === "cubesandbox") {
    values.sandbox_scope = "agent";
  } else if (kind === "e2b_compat") {
    values.sandbox_lifecycle = "ephemeral";
    values.sandbox_scope = "agent";
  } else if (kind === "opensandbox") {
    values.bucket = "python:3.12";
    values.region = "http";
  }
  return values;
}

export function buildStorageEditingValues(
  editing: StorageBackendRow,
): Partial<StorageForm> {
  let cfg: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(editing.config_json || "{}") as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      cfg = parsed as Record<string, unknown>;
    }
  } catch {
    cfg = {};
  }
  return {
    name: editing.name,
    kind: editing.kind,
    access_key: "",
    secret_key: "",
    bucket: editing.bucket ?? "",
    region: editing.region ?? "",
    endpoint: editing.endpoint ?? "",
    config_json: editing.config_json ?? "",
    note: editing.note ?? "",
    sandbox_lifecycle: e2bCompatLifecycle(cfg.lifecycle),
    sandbox_scope:
      editing.kind === "cubesandbox" || editing.kind === "e2b_compat"
        ? cubeSandboxScope(cfg.sandbox_scope ?? cfg.octop_scope)
        : typeof cfg.sandbox_scope === "string"
          ? cfg.sandbox_scope
          : "agent",
    sandbox_prefix:
      typeof cfg.sandbox_prefix === "string"
        ? cfg.sandbox_prefix
        : "octop_sandbox",
    sandbox_id: typeof cfg.sandbox_id === "string" ? cfg.sandbox_id : "",
    username: typeof cfg.username === "string" ? cfg.username : "",
  };
}

export function buildStorageSubmitBody(
  values: StorageForm,
  visibility: ResourceVisibilityMode,
  groupIds: string[],
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    kind: values.kind,
    bucket: values.bucket?.trim() || null,
    region: values.region?.trim() || null,
    endpoint: values.endpoint?.trim() || null,
    config_json: values.config_json?.trim() || null,
    note: values.note?.trim() || null,
    visibility: visibility === "groups" ? "groups" : "all",
    group_ids: visibility === "groups" ? groupIds : [],
  };
  if (values.access_key?.trim()) body.access_key = values.access_key.trim();
  if (values.secret_key?.trim()) body.secret_key = values.secret_key.trim();

  if (values.kind === "docker") {
    const cfg = parseConfigObject(values.config_json);
    const scope = (values.sandbox_scope || "agent").trim() || "agent";
    cfg.sandbox_scope = scope;
    cfg.sandbox_prefix =
      (values.sandbox_prefix || "octop_sandbox").trim() || "octop_sandbox";
    if (scope === "fixed" && values.sandbox_id?.trim()) {
      cfg.sandbox_id = values.sandbox_id.trim();
    } else {
      delete cfg.sandbox_id;
    }
    if (scope === "user" && values.username?.trim()) {
      cfg.username = values.username.trim();
    } else if (scope !== "user") {
      delete cfg.username;
    }
    body.config_json = JSON.stringify(cfg);
  } else if (values.kind === "cubesandbox") {
    const cfg = parseConfigObject(values.config_json);
    const scope = cubeSandboxScope(values.sandbox_scope);
    cfg.sandbox_scope = scope;
    cfg.octop_scope = scope;
    delete cfg.sandbox_prefix;
    delete cfg.sandbox_id;
    delete cfg.username;
    body.config_json = JSON.stringify(cfg);
  } else if (values.kind === "e2b_compat") {
    const cfg = parseConfigObject(values.config_json);
    const lifecycle = e2bCompatLifecycle(values.sandbox_lifecycle);
    cfg.lifecycle = lifecycle;
    if (lifecycle === "persistent") {
      const scope = cubeSandboxScope(values.sandbox_scope);
      cfg.sandbox_scope = scope;
      cfg.octop_scope = scope;
    } else {
      delete cfg.sandbox_scope;
      delete cfg.octop_scope;
    }
    body.config_json = JSON.stringify(cfg);
  }

  return body;
}

export function createStorageFieldMeta(
  typeDef:
    | {
        fields: {
          key: string;
          labelKey: string;
          placeholder?: string;
          required?: boolean;
          requiredMessageKey?: string;
          secret?: boolean;
        }[];
      }
    | undefined,
  isEdit: boolean,
  t: TFunction,
) {
  const fieldLabel = (key: string, fallbackKey: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    return f ? t(f.labelKey) : t(fallbackKey);
  };
  const fieldPlaceholder = (key: string, fallback: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    return f?.placeholder || fallback;
  };
  const fieldRequired = (key: string, defaultRequired: boolean) => {
    if (isEdit) return false;
    const f = typeDef?.fields.find((fd) => fd.key === key);
    return f !== undefined ? !!f.required : defaultRequired;
  };
  const fieldRequiredMessage = (key: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    if (f?.requiredMessageKey) return t(f.requiredMessageKey);
    const defaults: Record<string, string> = {
      access_key: "storage.pleaseEnterAccessKey",
      secret_key: "storage.pleaseEnterSecretKey",
      bucket: "storage.pleaseEnterBucket",
      region: "storage.pleaseEnterRegion",
      endpoint: "storage.pleaseEnterEndpoint",
    };
    return t(defaults[key] ?? "storage.pleaseEnterField");
  };
  const hasField = (key: string) =>
    !typeDef || typeDef.fields.some((f) => f.key === key);
  const fieldIsSecret = (key: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    return f?.secret !== undefined ? !!f.secret : key === "secret_key";
  };
  return {
    fieldLabel,
    fieldPlaceholder,
    fieldRequired,
    fieldRequiredMessage,
    hasField,
    fieldIsSecret,
  };
}

export async function probeStorageBackend({
  values,
  isEdit,
  editing,
  t,
}: {
  values: StorageForm;
  isEdit: boolean;
  editing?: StorageBackendRow;
  t: TFunction;
}): Promise<void> {
  const body: Record<string, unknown> = {
    kind: values.kind,
    bucket: values.bucket?.trim() || null,
    region: values.region?.trim() || null,
    endpoint: values.endpoint?.trim() || null,
    config_json: values.config_json?.trim() || null,
  };
  if (values.access_key?.trim()) body.access_key = values.access_key.trim();
  if (values.secret_key?.trim()) body.secret_key = values.secret_key.trim();
  if (isEdit && editing) body.backend_id = editing.id;

  const result = await request<{
    ok: boolean;
    message?: string;
    message_key?: string;
  }>("/admin/storage-backends/probe", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (result.ok) {
    message.success(storageProbeMessage(result, t, "storage.testSuccess"));
  } else {
    message.error(storageProbeMessage(result, t, "storage.testFailed"));
  }
}

export async function saveStorageBackend({
  values,
  isEdit,
  editing,
  visibility,
  groupIds,
  draftScope,
  onSaved,
  onClose,
  t,
}: {
  values: StorageForm;
  isEdit: boolean;
  editing?: StorageBackendRow;
  visibility: ResourceVisibilityMode;
  groupIds: string[];
  draftScope: string;
  onSaved: (name?: string) => void | Promise<void>;
  onClose: () => void;
  t: TFunction;
}): Promise<void> {
  const body = buildStorageSubmitBody(values, visibility, groupIds);
  const backendName = values.name.trim();
  let backendId: number | undefined =
    isEdit && editing ? editing.id : undefined;

  if (isEdit && editing) {
    body.name = backendName;
    await request(`/admin/storage-backends/${editing.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    message.success(t("storage.updateSuccess", { name: backendName }));
  } else {
    body.name = backendName;
    const created = await request<{ id: number }>("/admin/storage-backends", {
      method: "POST",
      body: JSON.stringify(body),
    });
    backendId = created.id;
    message.success(t("storage.createSuccess", { name: backendName }));
  }

  if (
    (values.kind === "docker" ||
      values.kind === "opensandbox" ||
      values.kind === "cubesandbox" ||
      values.kind === "e2b_compat") &&
    backendId != null
  ) {
    const hide = message.loading(
      t(
        values.kind === "opensandbox"
          ? "storage.opensandboxInstalling"
          : values.kind === "cubesandbox"
            ? "storage.cubesandboxProbing"
            : values.kind === "e2b_compat"
              ? "storage.e2bCompatProbing"
              : "storage.dockerPulling",
      ),
      0,
    );
    try {
      const result = await request<{
        ok: boolean;
        message?: string;
        message_key?: string;
      }>(`/admin/storage-backends/${backendId}/test`, { method: "POST" });
      hide();
      if (result.ok) {
        message.success(storageProbeMessage(result, t, "storage.testSuccess"));
      } else {
        message.warning(storageProbeMessage(result, t, "storage.testFailed"));
      }
    } catch (err) {
      hide();
      message.warning(
        err instanceof Error ? err.message : t("storage.testFailed"),
      );
    }
  }

  clearFormDraft(draftScope);
  await onSaved(backendName);
  onClose();
}
