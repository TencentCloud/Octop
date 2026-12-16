/**
 * StorageBackendDrawer — create or edit a storage backend (right-side drawer).
 *
 * Supports three modes:
 *   - Create (no editing, no presetKind): shows kind selector + all generic fields
 *   - Create from preset (presetKind provided): kind locked, shows type-specific fields
 *   - Edit (editing provided): kind locked, all fields optional (secrets blank = unchanged)
 *
 * Structured fields: name, kind, access_key, secret_key, bucket, region, endpoint
 * Collapsible advanced section: raw JSON config
 */
import { useEffect, useRef, useState } from "react";
import { Button, Collapse, Form, Input, Select } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { message } from "@/utils/message";

import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "../../../api/request";
import type { ResourceVisibilityMode } from "../../../api/modules/userGroups";
import { ResourceVisibilityCollapse } from "../../../components/ResourceVisibilityFields";
import {
  clearFormDraft,
  loadFormDraft,
  saveFormDraft,
} from "../../../utils/formDraft";
import {
  findStorageTypeDef,
  STORAGE_KINDS,
  type StorageBackendRow,
} from "./useStorageBackends";
import CodeEditor from "../../Agent/Workspace/components/CodeEditor";
import { DockerEnvFooter } from "./DockerEnvFooter";
import { storageProbeMessage } from "./storageProbeMessage";

function cubeSandboxScope(raw: unknown): "agent" | "user" {
  return raw === "user" ? "user" : "agent";
}

function e2bCompatLifecycle(raw: unknown): "ephemeral" | "persistent" {
  return raw === "persistent" ? "persistent" : "ephemeral";
}

function parseConfigObject(raw: string | undefined): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw?.trim() || "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ...(parsed as Record<string, unknown>) };
    }
  } catch {
    return {};
  }
  return {};
}

/** Ant Design Form-compatible Monaco JSON editor. */
function JsonConfigEditor({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (next: string) => void;
}) {
  return (
    <div className="flex h-[220px] w-full flex-col overflow-hidden rounded-md border border-border bg-card [&>div]:h-[218px] [&>div]:min-h-[218px]">
      <CodeEditor
        path="storage-backend-config.json"
        language="json"
        height="218px"
        value={value ?? ""}
        onChange={(next) => onChange?.(next)}
      />
    </div>
  );
}

interface StorageBackendDrawerProps {
  open: boolean;
  onClose: () => void;
  onSaved: (name?: string) => void | Promise<void>;
  /** When provided, modal is in edit mode. */
  editing?: StorageBackendRow;
  /** When provided (create from type card), the kind is pre-selected and locked. */
  presetKind?: string;
}

interface StorageForm {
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

export function StorageBackendDrawer({
  open,
  onClose,
  onSaved,
  editing,
  presetKind,
}: StorageBackendDrawerProps) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const [probing, setProbing] = useState(false);
  const [visibility, setVisibility] = useState<ResourceVisibilityMode>("all");
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [form] = Form.useForm<StorageForm>();
  const isEdit = editing !== undefined;
  const draftScope = editing
    ? `storage:${editing.id}`
    : `storage:new:${presetKind ?? "cos"}`;
  const restoringDraftRef = useRef(false);

  // Determine the active kind for showing type-specific field hints
  const [activeKind, setActiveKind] = useState<string>(
    editing?.kind ?? presetKind ?? "cos",
  );
  const typeDef = findStorageTypeDef(activeKind);
  const sandboxScope = Form.useWatch("sandbox_scope", form) ?? "agent";
  const sandboxLifecycle =
    Form.useWatch("sandbox_lifecycle", form) ?? "ephemeral";

  useEffect(() => {
    if (open) {
      if (editing) {
        setVisibility(editing.visibility === "groups" ? "groups" : "all");
        setGroupIds(editing.group_ids ?? []);
        setActiveKind(editing.kind);
        let cfg: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(editing.config_json || "{}") as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            cfg = parsed as Record<string, unknown>;
          }
        } catch {
          cfg = {};
        }
        form.setFieldsValue({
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
        });
      } else {
        setVisibility("all");
        setGroupIds([]);
        const kind = presetKind ?? "cos";
        setActiveKind(kind);
        form.resetFields();
        form.setFieldValue("kind", kind);
        if (kind === "docker") {
          form.setFieldValue("bucket", "python:3.12-slim");
          form.setFieldValue("sandbox_scope", "agent");
          form.setFieldValue("sandbox_prefix", "octop_sandbox");
        }
        if (kind === "cubesandbox") {
          form.setFieldValue("sandbox_scope", "agent");
        }
        if (kind === "e2b_compat") {
          form.setFieldValue("sandbox_lifecycle", "ephemeral");
          form.setFieldValue("sandbox_scope", "agent");
        }
        if (kind === "opensandbox") {
          form.setFieldValue("bucket", "python:3.12");
          form.setFieldValue("region", "http");
        }
      }
      const draft = loadFormDraft<Partial<StorageForm>>(draftScope);
      if (draft) {
        restoringDraftRef.current = true;
        form.setFieldsValue(draft);
        if (typeof draft.kind === "string") setActiveKind(draft.kind);
        restoringDraftRef.current = false;
      }
    }
  }, [open, editing, presetKind, form, draftScope]);

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      if (visibility === "groups" && groupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      setSaving(true);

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

      const backendName = values.name.trim();
      if (isEdit) {
        body.name = backendName;
      }

      let backendId: number | undefined = isEdit ? editing!.id : undefined;

      if (isEdit) {
        await request(`/admin/storage-backends/${editing!.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
        });
        message.success(t("storage.updateSuccess", { name: backendName }));
      } else {
        body.name = backendName;
        const created = await request<{ id: number }>(
          "/admin/storage-backends",
          {
            method: "POST",
            body: JSON.stringify(body),
          },
        );
        backendId = created.id;
        message.success(t("storage.createSuccess", { name: backendName }));
      }

      // New docker / OpenSandbox backends are enabled by default — probe (and
      // install optional SDK) immediately.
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
            message.success(
              storageProbeMessage(result, t, "storage.testSuccess"),
            );
          } else {
            message.warning(
              storageProbeMessage(result, t, "storage.testFailed"),
            );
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
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      const msg = err instanceof Error ? err.message : t("common.saveFailed");
      message.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const kindOptions = STORAGE_KINDS.map((k) => ({
    value: k.value,
    label: t(k.labelKey),
  }));

  // Build field label from typeDef field defs if available, else fallback to generic labels
  const fieldLabel = (key: string, fallbackKey: string) => {
    if (typeDef) {
      const f = typeDef.fields.find((fd) => fd.key === key);
      if (f) return t(f.labelKey);
    }
    return t(fallbackKey);
  };

  const fieldPlaceholder = (key: string, fallback: string) => {
    if (typeDef) {
      const f = typeDef.fields.find((fd) => fd.key === key);
      if (f?.placeholder) return f.placeholder;
    }
    return fallback;
  };

  const fieldRequired = (key: string, defaultRequired: boolean) => {
    if (isEdit) return false;
    if (typeDef) {
      const f = typeDef.fields.find((fd) => fd.key === key);
      if (f !== undefined) return !!f.required;
    }
    return defaultRequired;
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

  const hasField = (key: string) => {
    if (!typeDef) return true; // show all fields when no type selected
    return typeDef.fields.some((f) => f.key === key);
  };

  /** Prefer type-def ``secret``; ``secret_key`` defaults to password input. */
  const fieldIsSecret = (key: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    if (f?.secret !== undefined) return !!f.secret;
    return key === "secret_key";
  };

  const handleProbe = async () => {
    try {
      const fieldNames: (keyof StorageForm)[] = ["kind"];
      if (hasField("access_key")) fieldNames.push("access_key");
      if (hasField("secret_key")) fieldNames.push("secret_key");
      if (hasField("bucket")) fieldNames.push("bucket");
      if (hasField("region")) fieldNames.push("region");
      if (hasField("endpoint")) fieldNames.push("endpoint");

      const probeRequired = isEdit
        ? []
        : fieldNames.filter((key) => fieldRequired(key, false));
      const values = await form.validateFields([
        ...new Set([...fieldNames, ...probeRequired]),
      ]);
      setProbing(true);

      const body: Record<string, unknown> = {
        kind: values.kind,
        bucket: values.bucket?.trim() || null,
        region: values.region?.trim() || null,
        endpoint: values.endpoint?.trim() || null,
        config_json: values.config_json?.trim() || null,
      };
      if (values.access_key?.trim()) body.access_key = values.access_key.trim();
      if (values.secret_key?.trim()) body.secret_key = values.secret_key.trim();
      if (isEdit) body.backend_id = editing!.id;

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
    } catch (err) {
      if (err && typeof err === "object" && "errorFields" in err) return;
      message.error(
        err instanceof Error ? err.message : t("storage.testFailed"),
      );
    } finally {
      setProbing(false);
    }
  };

  const drawerTitle = isEdit
    ? `${t("common.edit")} — ${editing!.name}`
    : presetKind
    ? `${t("storage.configure")} ${typeDef ? t(typeDef.nameKey) : presetKind}`
    : t("storage.addBackend");

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-none">
            {drawerTitle}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
          <Form
            form={form}
            layout="vertical"
            onValuesChange={(_, all) => {
              if (!restoringDraftRef.current) {
                saveFormDraft(
                  draftScope,
                  all as unknown as Record<string, unknown>,
                );
              }
            }}
          >
            {/* Name */}
            <Form.Item
              name="name"
              label={t("storage.nameLabel")}
              rules={[
                { required: true, message: t("storage.pleaseEnterName") },
              ]}
            >
              <Input placeholder={t("storage.namePlaceholder")} />
            </Form.Item>

            {/* Kind selector — locked when editing or presetKind provided */}
            <Form.Item
              name="kind"
              label={t("storage.kindLabel")}
              rules={[{ required: true }]}
            >
              <Select
                options={kindOptions}
                disabled={isEdit || !!presetKind}
                onChange={(v: string) => {
                  setActiveKind(v);
                  if (v === "cubesandbox") {
                    form.setFieldValue(
                      "sandbox_scope",
                      cubeSandboxScope(form.getFieldValue("sandbox_scope")),
                    );
                  }
                }}
              />
            </Form.Item>

            {/* Access Key */}
            {hasField("access_key") && (
              <Form.Item
                name="access_key"
                label={fieldLabel("access_key", "storage.accessKeyLabel")}
                rules={
                  fieldRequired("access_key", false)
                    ? [
                        {
                          required: true,
                          message: fieldRequiredMessage("access_key"),
                        },
                      ]
                    : []
                }
                extra={
                  isEdit && editing?.access_key ? editing.access_key : undefined
                }
              >
                {fieldIsSecret("access_key") ? (
                  <Input.Password
                    placeholder={
                      isEdit
                        ? t("common.unchanged")
                        : fieldPlaceholder("access_key", "AKIDxxx")
                    }
                    visibilityToggle
                  />
                ) : (
                  <Input
                    autoComplete="username"
                    placeholder={
                      isEdit
                        ? t("common.unchanged")
                        : fieldPlaceholder("access_key", "AKIDxxx")
                    }
                  />
                )}
              </Form.Item>
            )}

            {/* Secret Key */}
            {hasField("secret_key") && (
              <Form.Item
                name="secret_key"
                label={fieldLabel("secret_key", "storage.secretKeyLabel")}
                rules={
                  fieldRequired("secret_key", false)
                    ? [
                        {
                          required: true,
                          message: fieldRequiredMessage("secret_key"),
                        },
                      ]
                    : []
                }
              >
                {fieldIsSecret("secret_key") ? (
                  <Input.Password
                    placeholder={
                      isEdit
                        ? t("common.unchanged")
                        : fieldPlaceholder("secret_key", "SKEYxxx")
                    }
                    visibilityToggle
                  />
                ) : (
                  <Input
                    placeholder={
                      isEdit
                        ? t("common.unchanged")
                        : fieldPlaceholder("secret_key", "SKEYxxx")
                    }
                  />
                )}
              </Form.Item>
            )}

            {/* Bucket / root_dir / image — mapped to "bucket" field */}
            {hasField("bucket") && (
              <Form.Item
                name="bucket"
                label={fieldLabel("bucket", "storage.bucketLabel")}
                rules={
                  fieldRequired("bucket", false)
                    ? [
                        {
                          required: true,
                          message: fieldRequiredMessage("bucket"),
                        },
                      ]
                    : []
                }
              >
                <Input
                  placeholder={fieldPlaceholder(
                    "bucket",
                    t("storage.bucketPlaceholder"),
                  )}
                />
              </Form.Item>
            )}

            {/* Region / timeout / schema — mapped to "region" field */}
            {hasField("region") && (
              <Form.Item
                name="region"
                label={fieldLabel("region", "storage.regionLabel")}
                rules={
                  fieldRequired("region", false)
                    ? [
                        {
                          required: true,
                          message: fieldRequiredMessage("region"),
                        },
                      ]
                    : []
                }
              >
                <Input
                  placeholder={fieldPlaceholder(
                    "region",
                    t("storage.regionPlaceholder"),
                  )}
                />
              </Form.Item>
            )}

            {/* Endpoint */}
            {hasField("endpoint") && (
              <Form.Item
                name="endpoint"
                label={fieldLabel("endpoint", "storage.endpointLabel")}
                rules={
                  fieldRequired("endpoint", false)
                    ? [
                        {
                          required: true,
                          message: fieldRequiredMessage("endpoint"),
                        },
                      ]
                    : []
                }
              >
                <Input
                  placeholder={fieldPlaceholder(
                    "endpoint",
                    t("storage.endpointPlaceholder"),
                  )}
                />
              </Form.Item>
            )}

            {activeKind === "e2b_compat" && (
              <Form.Item
                name="sandbox_lifecycle"
                label={t("storage.sandboxLifecycleLabel")}
                extra={t("storage.sandboxLifecycleExtra")}
                initialValue="ephemeral"
              >
                <Select
                  options={[
                    {
                      value: "ephemeral",
                      label: t("storage.sandboxLifecycleEphemeral"),
                    },
                    {
                      value: "persistent",
                      label: t("storage.sandboxLifecyclePersistent"),
                    },
                  ]}
                />
              </Form.Item>
            )}

            {(activeKind === "docker" ||
              activeKind === "cubesandbox" ||
              (activeKind === "e2b_compat" &&
                sandboxLifecycle === "persistent")) && (
              <Form.Item
                name="sandbox_scope"
                label={t("storage.sandboxScopeLabel")}
                extra={
                  activeKind === "cubesandbox"
                    ? t("storage.cubeScopeExtra")
                    : activeKind === "e2b_compat"
                    ? t("storage.e2bCompatScopeExtra")
                    : t("storage.sandboxScopeExtra")
                }
                initialValue="agent"
              >
                <Select
                  options={[
                    {
                      value: "agent",
                      label: t("storage.sandboxScopeAgent"),
                    },
                    {
                      value: "user",
                      label: t("storage.sandboxScopeUser"),
                    },
                    ...(activeKind === "docker"
                      ? [
                          {
                            value: "fixed",
                            label: t("storage.sandboxScopeFixed"),
                          },
                        ]
                      : []),
                  ]}
                />
              </Form.Item>
            )}
            {activeKind === "docker" && (
              <>
                <Form.Item
                  name="sandbox_prefix"
                  label={t("storage.sandboxPrefixLabel")}
                  extra={t("storage.sandboxPrefixExtra")}
                  initialValue="octop_sandbox"
                >
                  <Input placeholder="octop_sandbox" />
                </Form.Item>
                {sandboxScope === "fixed" && (
                  <Form.Item
                    name="sandbox_id"
                    label={t("storage.sandboxIdLabel")}
                    rules={[
                      {
                        required: true,
                        message: t("storage.pleaseEnterSandboxId"),
                      },
                    ]}
                  >
                    <Input placeholder="my_shared_box" />
                  </Form.Item>
                )}
                {sandboxScope === "user" && (
                  <Form.Item
                    name="username"
                    label={t("storage.sandboxUsernameLabel")}
                    extra={t("storage.sandboxUsernameExtra")}
                  >
                    <Input placeholder="alice" />
                  </Form.Item>
                )}
              </>
            )}

            {/* Advanced JSON */}
            <Collapse
              ghost
              destroyOnHidden
              className="mb-4 [&_[data-slot=accordion-item]]:border-0 [&_[data-slot=collapse-header]]:px-0 [&_[data-slot=collapse-header]]:py-1.5 [&_[data-slot=accordion-content]>div]:px-0 [&_[data-slot=accordion-content]>div]:pt-2 [&_[data-slot=accordion-content]>div]:pb-0"
              items={[
                {
                  key: "advanced",
                  label: t("storage.advancedConfig"),
                  children: (
                    <Form.Item
                      name="config_json"
                      extra={t("storage.advancedConfigExtra")}
                      trigger="onChange"
                      getValueFromEvent={(next: string) => next}
                    >
                      <JsonConfigEditor />
                    </Form.Item>
                  ),
                },
              ]}
            />

            {/* Note */}
            <Form.Item name="note" label={t("storage.noteLabel")}>
              <Input.TextArea rows={2} />
            </Form.Item>

            <ResourceVisibilityCollapse
              allowOwner={false}
              visibility={visibility === "groups" ? "groups" : "all"}
              groupIds={groupIds}
              hint={t("resourceVisibility.groupAccessHint")}
              defaultOpen={visibility === "groups"}
              onChange={(next) => {
                const nextVisibility =
                  next.visibility === "groups" ? "groups" : "all";
                setVisibility(nextVisibility);
                setGroupIds(nextVisibility === "groups" ? next.groupIds : []);
              }}
            />
          </Form>

          {activeKind === "docker" ? <DockerEnvFooter /> : null}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            icon={<Activity size={14} />}
            loading={probing}
            onClick={() => void handleProbe()}
          >
            {t("storage.probe", "探测")}
          </Button>
          <Button
            type="primary"
            loading={saving}
            onClick={() => void handleSubmit()}
          >
            {isEdit ? t("common.save") : t("common.create")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
