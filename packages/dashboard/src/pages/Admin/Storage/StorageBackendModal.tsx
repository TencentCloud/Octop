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
import {
  Button,
  Collapse,
  Form,
  Input,
  Select,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { message } from "@/utils/message";

import { Activity } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ResourceVisibilityMode } from "@/api/modules/userGroups";
import { ResourceVisibilityCollapse } from "@/components/ResourceVisibilityFields";
import { loadFormDraft, saveFormDraft } from "@/utils/formDraft";
import {
  findStorageTypeDef,
  STORAGE_KINDS,
  type StorageBackendRow,
} from "./useStorageBackends";
import CodeEditor from "../../Agent/Workspace/components/CodeEditor";
import { DockerEnvFooter } from "./DockerEnvFooter";
import { StorageSandboxFields } from "./StorageSandboxFields";
import {
  buildStorageCreateValues,
  buildStorageEditingValues,
  createStorageFieldMeta,
  cubeSandboxScope,
  probeStorageBackend,
  saveStorageBackend,
  type StorageForm,
} from "./storageBackendFormHelpers";

/** Ant Design Form-compatible Monaco JSON editor. */
function JsonConfigEditor({
  value,
  onChange,
}: {
  value?: string;
  onChange?: (next: string) => void;
}) {
  return (
    <div className="flex h-55 w-full flex-col overflow-hidden rounded-md border border-border bg-card [&>div]:h-[218px] [&>div]:min-h-[218px]">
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
        form.setFieldsValue(buildStorageEditingValues(editing));
      } else {
        setVisibility("all");
        setGroupIds([]);
        const kind = presetKind ?? "cos";
        setActiveKind(kind);
        form.resetFields();
        form.setFieldsValue(buildStorageCreateValues(kind));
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
      await saveStorageBackend({
        values,
        isEdit,
        editing,
        visibility,
        groupIds,
        draftScope,
        onSaved,
        onClose,
        t,
      });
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

  const {
    fieldLabel,
    fieldPlaceholder,
    fieldRequired,
    fieldRequiredMessage,
    hasField,
    fieldIsSecret,
  } = createStorageFieldMeta(typeDef, isEdit, t);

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
      await probeStorageBackend({ values, isEdit, editing, t });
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
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {drawerTitle}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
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

            <StorageSandboxFields
              activeKind={activeKind}
              sandboxLifecycle={sandboxLifecycle}
              sandboxScope={sandboxScope}
            />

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
