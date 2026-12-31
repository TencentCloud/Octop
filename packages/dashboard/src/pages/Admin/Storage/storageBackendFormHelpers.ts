import type { TFunction } from "i18next";
import { message } from "@/utils/message";
import { request } from "@/api/request";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { clearFormDraft } from "@/utils/formDraft";
import type { StorageBackendRow } from "./useStorageBackends";
import {
  DEFAULT_CUBE_API_KEY,
  DEFAULT_CUBE_API_URL,
  mergeCubeConfigJson,
} from "./cubeBackendForm";
import { mergeSandboxConfigJson } from "./sandboxBackendForm";
import { storageProbeMessage } from "./storageProbeMessage";
import { cubeSandboxScope, parseConfigObject } from "./storageFormConfig";

export { cubeSandboxScope, parseConfigObject };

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
  ssl_cert_file?: string;
  tls_cert_path?: string;
}

const SANDBOX_JSON_KINDS = new Set(["docker", "opensandbox", "e2b_compat"]);

export function opensandboxLifecycle(raw: unknown): "ephemeral" | "persistent" {
  return raw === "ephemeral" ? "ephemeral" : "persistent";
}

export function e2bCompatLifecycle(raw: unknown): "ephemeral" | "persistent" {
  return raw === "persistent" ? "persistent" : "ephemeral";
}

export function buildStorageCreateValues(kind: string): Partial<StorageForm> {
  const values: Partial<StorageForm> = { kind };
  if (kind === "docker") {
    values.bucket = "python:3.12-slim";
    values.sandbox_scope = "agent";
    values.sandbox_prefix = "octop_sandbox";
  } else if (kind === "cubesandbox") {
    values.sandbox_scope = "agent";
    values.endpoint = DEFAULT_CUBE_API_URL;
    values.secret_key = DEFAULT_CUBE_API_KEY;
  } else if (kind === "e2b_compat") {
    values.sandbox_lifecycle = "ephemeral";
    values.sandbox_scope = "agent";
  } else if (kind === "opensandbox") {
    values.bucket = "python:3.12";
    values.region = "http";
    values.endpoint = "localhost:8080";
    values.sandbox_lifecycle = "persistent";
    values.sandbox_scope = "agent";
  }
  return values;
}

export function buildStorageEditingValues(
  editing: StorageBackendRow,
): Partial<StorageForm> {
  const cfg = parseConfigObject(editing.config_json ?? undefined);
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
    sandbox_lifecycle:
      editing.kind === "opensandbox"
        ? opensandboxLifecycle(cfg.lifecycle)
        : e2bCompatLifecycle(cfg.lifecycle),
    sandbox_scope:
      editing.kind === "cubesandbox" ||
      editing.kind === "e2b_compat" ||
      editing.kind === "opensandbox"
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
    ssl_cert_file:
      typeof cfg.ssl_cert_file === "string" ? cfg.ssl_cert_file : "",
    tls_cert_path:
      typeof cfg.tls_cert_path === "string" ? cfg.tls_cert_path : "",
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
    body.config_json = mergeSandboxConfigJson("docker", values);
  } else if (values.kind === "cubesandbox") {
    body.config_json = mergeCubeConfigJson(values);
    body.endpoint = values.endpoint?.trim() || DEFAULT_CUBE_API_URL;
    body.bucket = values.bucket?.trim() || null;
  } else if (values.kind === "e2b_compat" || values.kind === "opensandbox") {
    body.config_json = mergeSandboxConfigJson(values.kind, values);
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
    endpoint:
      values.endpoint?.trim() ||
      (values.kind === "cubesandbox" ? DEFAULT_CUBE_API_URL : null),
    config_json:
      values.kind === "cubesandbox"
        ? mergeCubeConfigJson(values)
        : SANDBOX_JSON_KINDS.has(values.kind)
          ? mergeSandboxConfigJson(values.kind, values)
          : values.config_json?.trim() || null,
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
