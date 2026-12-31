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
  Segmented,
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
import { TextAssistBar } from "@/components/TextAssistBar";
import { loadFormDraft, saveFormDraft } from "@/utils/formDraft";
import {
  findStorageTypeDef,
  STORAGE_KINDS,
  type StorageBackendRow,
} from "./useStorageBackends";
import { CubeCertFilePickerHost } from "./CubeCertFileField";
import { CubeEnvFooter } from "./CubeEnvFooter";
import { DockerEnvFooter } from "./DockerEnvFooter";
import { E2bEnvFooter } from "./E2bEnvFooter";
import { OpenSandboxEnvFooter } from "./OpenSandboxEnvFooter";
import { StorageCubeConfigPanel } from "./StorageCubeConfigPanel";
import { StorageGenericFields } from "./StorageGenericFields";
import { StorageGuideFooter } from "./StorageGuideFooter";
import { StorageJsonEditor } from "./StorageJsonEditor";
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
import { useCubeBackendView } from "./useCubeBackendView";
import { useSandboxBackendView } from "./useSandboxBackendView";

const SANDBOX_JSON_KINDS = new Set(["docker", "opensandbox", "e2b_compat"]);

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
  const {
    cubeView,
    cubeJsonText,
    setCubeJsonText,
    resetCubeView,
    applyCubeJsonToForm,
    switchCubeView,
    applyCubeDefaults,
  } = useCubeBackendView({
    form,
    isEdit,
    activeKind,
    invalidJsonMessage: t("storage.cubesandboxJsonInvalid"),
  });
  const {
    jsonKind,
    sandboxView,
    sandboxJsonText,
    setSandboxJsonText,
    resetSandboxView,
    applySandboxJsonToForm,
    switchSandboxView,
    applyOpenSandboxDefaults,
  } = useSandboxBackendView({
    form,
    isEdit,
    activeKind,
    invalidJsonMessage: t("storage.cubesandboxJsonInvalid"),
  });
  const sandboxScope = Form.useWatch("sandbox_scope", form) ?? "agent";
  const dockerHost = Form.useWatch("endpoint", form) ?? "";
  const sandboxLifecycle =
    Form.useWatch("sandbox_lifecycle", form) ??
    (activeKind === "opensandbox" ? "persistent" : "ephemeral");
  const sandboxJsonActive = jsonKind && sandboxView === "json";

  useEffect(() => {
    if (open) {
      if (editing) {
        setVisibility(editing.visibility === "groups" ? "groups" : "all");
        setGroupIds(editing.group_ids ?? []);
        setActiveKind(editing.kind);
        form.setFieldsValue(buildStorageEditingValues(editing));
        resetCubeView();
        resetSandboxView();
      } else {
        setVisibility("all");
        setGroupIds([]);
        const kind = presetKind ?? "cos";
        setActiveKind(kind);
        form.resetFields();
        form.setFieldsValue(buildStorageCreateValues(kind));
        resetCubeView();
        resetSandboxView();
      }
      const draft = loadFormDraft<Partial<StorageForm>>(draftScope);
      if (draft) {
        restoringDraftRef.current = true;
        form.setFieldsValue(draft);
        if (typeof draft.kind === "string") setActiveKind(draft.kind);
        restoringDraftRef.current = false;
      }
    }
  }, [
    open,
    editing,
    presetKind,
    form,
    draftScope,
    resetCubeView,
    resetSandboxView,
  ]);

  const handleSubmit = async () => {
    try {
      if (activeKind === "cubesandbox" && cubeView === "json") {
        try {
          applyCubeJsonToForm();
        } catch (err) {
          message.error(
            err instanceof Error
              ? err.message
              : t("storage.cubesandboxJsonInvalid"),
          );
          return;
        }
      }
      if (sandboxJsonActive) {
        try {
          applySandboxJsonToForm();
        } catch (err) {
          message.error(
            err instanceof Error
              ? err.message
              : t("storage.cubesandboxJsonInvalid"),
          );
          return;
        }
      }
      const values = await form.validateFields();
      if (visibility === "groups" && groupIds.length === 0) {
        message.error(t("resourceVisibility.needGroup"));
        return;
      }
      setSaving(true);
      await saveStorageBackend({
        values: { ...form.getFieldsValue(), ...values },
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

  const { fieldRequired, hasField } = createStorageFieldMeta(
    typeDef,
    isEdit,
    t,
  );

  const handleProbe = async () => {
    try {
      if (activeKind === "cubesandbox" && cubeView === "json") {
        try {
          applyCubeJsonToForm();
        } catch (err) {
          message.error(
            err instanceof Error
              ? err.message
              : t("storage.cubesandboxJsonInvalid"),
          );
          return;
        }
      }
      if (sandboxJsonActive) {
        try {
          applySandboxJsonToForm();
        } catch (err) {
          message.error(
            err instanceof Error
              ? err.message
              : t("storage.cubesandboxJsonInvalid"),
          );
          return;
        }
      }
      const fieldNames: (keyof StorageForm)[] = ["kind"];
      if (hasField("access_key")) fieldNames.push("access_key");
      if (hasField("secret_key")) fieldNames.push("secret_key");
      if (hasField("bucket")) fieldNames.push("bucket");
      if (hasField("region")) fieldNames.push("region");
      if (hasField("endpoint")) fieldNames.push("endpoint");
      if (activeKind === "cubesandbox") {
        fieldNames.push("endpoint", "secret_key", "ssl_cert_file");
      }

      const probeRequired = isEdit
        ? []
        : fieldNames.filter((key) => fieldRequired(key, false));
      const values = await form.validateFields([
        ...new Set([...fieldNames, ...probeRequired]),
      ]);
      setProbing(true);
      await probeStorageBackend({
        values: { ...form.getFieldsValue(), ...values },
        isEdit,
        editing,
        t,
      });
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
    <CubeCertFilePickerHost drawerOpen={open}>
      <Sheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{
            width:
              activeKind === "cubesandbox" || SANDBOX_JSON_KINDS.has(activeKind)
                ? 560
                : 520,
            maxWidth: "100vw",
          }}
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

              {activeKind === "cubesandbox" ? (
                <StorageCubeConfigPanel
                  isEdit={isEdit}
                  backendId={editing?.id}
                  cubeView={cubeView}
                  cubeJsonText={cubeJsonText}
                  onViewChange={switchCubeView}
                  onJsonChange={setCubeJsonText}
                />
              ) : null}

              {jsonKind ? (
                <div className="mb-3 flex justify-end">
                  <Segmented
                    value={sandboxView}
                    onChange={(value) =>
                      switchSandboxView(value === "json" ? "json" : "form")
                    }
                    options={[
                      {
                        value: "form",
                        label: t("storage.cubesandboxViewForm"),
                      },
                      {
                        value: "json",
                        label: t("storage.cubesandboxViewJson"),
                      },
                    ]}
                  />
                </div>
              ) : null}

              {sandboxJsonActive ? (
                <Form.Item
                  label={t("storage.cubesandboxViewJson")}
                  extra={t("storage.sandboxJsonExtra")}
                >
                  <StorageJsonEditor
                    value={sandboxJsonText}
                    onChange={setSandboxJsonText}
                  />
                </Form.Item>
              ) : null}
              {jsonKind ? (
                <Form.Item name="config_json" hidden>
                  <Input />
                </Form.Item>
              ) : null}

              <div className={sandboxJsonActive ? "hidden" : undefined}>
                <StorageGenericFields
                  typeDef={typeDef}
                  isEdit={isEdit}
                  editing={editing}
                  hideBucket={activeKind === "cubesandbox"}
                />
              </div>

              <div
                className={
                  (activeKind === "cubesandbox" && cubeView === "json") ||
                  sandboxJsonActive
                    ? "hidden"
                    : undefined
                }
              >
                <StorageSandboxFields
                  activeKind={activeKind}
                  sandboxLifecycle={sandboxLifecycle}
                  sandboxScope={sandboxScope}
                  dockerHost={String(dockerHost ?? "")}
                />
              </div>

              {/* Advanced JSON */}
              {activeKind !== "cubesandbox" && !jsonKind ? (
                <Collapse
                  ghost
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
                          <StorageJsonEditor />
                        </Form.Item>
                      ),
                    },
                  ]}
                />
              ) : null}

              {/* Note */}
              <Form.Item
                name="note"
                label={t("storage.noteLabel")}
                className="mb-1!"
              >
                <Input.TextArea rows={2} />
              </Form.Item>
              <TextAssistBar
                kind="storage_backend.note"
                getName={() => String(form.getFieldValue("name") ?? "")}
                getText={() => String(form.getFieldValue("note") ?? "")}
                onApply={(text) => form.setFieldsValue({ note: text })}
              />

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

            {activeKind === "docker" ? (
              <DockerEnvFooter remoteHost={String(dockerHost ?? "")} />
            ) : null}
            {activeKind === "cubesandbox" ? (
              <CubeEnvFooter onDefaults={applyCubeDefaults} />
            ) : null}
            {activeKind === "opensandbox" ? (
              <OpenSandboxEnvFooter onDefaults={applyOpenSandboxDefaults} />
            ) : null}
            {activeKind === "e2b_compat" ? <E2bEnvFooter /> : null}
            {activeKind !== "docker" &&
            activeKind !== "cubesandbox" &&
            activeKind !== "opensandbox" &&
            activeKind !== "e2b_compat" ? (
              <StorageGuideFooter kind={activeKind} />
            ) : null}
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
    </CubeCertFilePickerHost>
  );
}
