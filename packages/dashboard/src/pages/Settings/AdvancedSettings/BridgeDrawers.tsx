import { Button, Form, Input } from "@/ui";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { message } from "@/utils/message";
import {
  Activity,
  Globe,
  Lock,
  Cloudy,
  Tag as TagIcon,
  User,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  avatarPickerStyles,
  BRIDGE_AVATAR_PRESETS,
  isUploadedAvatarUrl,
  ResourceAvatarPicker,
} from "../../../components/AvatarPicker";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "../../../components/ResourceVisibilityFields";
import { TextAssistBar } from "../../../components/TextAssistBar";
import type { ResourceVisibilityMode } from "../../../api/modules/userGroups";
import { apiErrorMessage } from "../../../utils/apiError";
import {
  bridgeApi,
  type BridgeConnection,
  type BridgeProbeResult,
} from "../../../api/modules/bridge";
import type { Dispatch, SetStateAction } from "react";
import type { FormInstance } from "@/ui";
import {
  CREATE_FORM_CLASS,
  CREATE_SECTION_CLASS,
  CREATE_SECTION_DIVIDED_CLASS,
  CREATE_SECTION_TITLE_CLASS,
  DEFAULT_BRIDGE_ICON,
  DRAWER_HINT_CLASS,
  FIELD_ICON,
  MAX_BRIDGE_CONNECTIONS,
  PROBE_PANEL_CLASS,
  PROBE_PANEL_HEAD_CLASS,
  ProbeAgentList,
  bridgePhotoUrl,
  isInboundConnection,
} from "./bridgeWidgets";

export function BridgeDrawers({
  atConnectionLimit,
  avatarBusy,
  closeCreateDrawer,
  closeEditDrawer,
  createGroupIds,
  createIconName,
  createIconUrl,
  createOpen,
  createVisibility,
  creating,
  editForm,
  editGroupIds,
  editIconName,
  editIconUrl,
  editOpen,
  editProbeResult,
  editProbing,
  editTarget,
  editVisibility,
  editing,
  form,
  isMobile,
  onCreate,
  onEditProbe,
  onProbe,
  onSaveEdit,
  pendingCreateAvatar,
  probeResult,
  probing,
  setAvatarBusy,
  setCreateGroupIds,
  setCreateVisibility,
  setEditGroupIds,
  setEditTarget,
  setEditVisibility,
  setPendingCreateAvatar,
}: {
  atConnectionLimit: boolean;
  avatarBusy: boolean;
  closeCreateDrawer: () => void;
  closeEditDrawer: () => void;
  createGroupIds: string[];
  createIconName: string | undefined;
  createIconUrl: string | undefined;
  createOpen: boolean;
  createVisibility: ResourceVisibilityMode;
  creating: boolean;
  editForm: FormInstance;
  editGroupIds: string[];
  editIconName: string | undefined;
  editIconUrl: string | undefined;
  editOpen: boolean;
  editProbeResult: BridgeProbeResult | null;
  editProbing: boolean;
  editTarget: BridgeConnection | null;
  editVisibility: ResourceVisibilityMode;
  editing: boolean;
  form: FormInstance;
  isMobile: boolean;
  onCreate: () => void | Promise<void>;
  onEditProbe: () => void | Promise<void>;
  onProbe: () => void | Promise<void>;
  onSaveEdit: () => void | Promise<void>;
  pendingCreateAvatar: File | null;
  probeResult: BridgeProbeResult | null;
  probing: boolean;
  setAvatarBusy: Dispatch<SetStateAction<boolean>>;
  setCreateGroupIds: Dispatch<SetStateAction<string[]>>;
  setCreateVisibility: Dispatch<SetStateAction<ResourceVisibilityMode>>;
  setEditGroupIds: Dispatch<SetStateAction<string[]>>;
  setEditTarget: Dispatch<SetStateAction<BridgeConnection | null>>;
  setEditVisibility: Dispatch<SetStateAction<ResourceVisibilityMode>>;
  setPendingCreateAvatar: Dispatch<SetStateAction<File | null>>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Sheet
        open={createOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeCreateDrawer();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("advancedSettings.bridge.add")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <p className={DRAWER_HINT_CLASS}>
              {t("advancedSettings.bridge.drawerHint")}
            </p>
            <p className={DRAWER_HINT_CLASS}>
              {t("advancedSettings.bridge.directionHint")}
            </p>
            <p className={DRAWER_HINT_CLASS}>
              {t("advancedSettings.bridge.limitHint", {
                limit: MAX_BRIDGE_CONNECTIONS,
              })}
            </p>
            <Form
              form={form}
              layout="vertical"
              requiredMark={false}
              className={CREATE_FORM_CLASS}
              initialValues={{
                icon_name: DEFAULT_BRIDGE_ICON,
                icon_url: "",
              }}
            >
              <div className={CREATE_SECTION_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("advancedSettings.bridge.sectionIdentity")}
                </div>
                <Form.Item name="icon_name" hidden>
                  <Input />
                </Form.Item>
                <Form.Item name="icon_url" hidden>
                  <Input />
                </Form.Item>
                <Form.Item
                  label={t("advancedSettings.bridge.icon")}
                  tooltip={t("advancedSettings.bridge.iconHint")}
                  className={avatarPickerStyles.formItem}
                >
                  <ResourceAvatarPicker
                    imageUrl={
                      bridgePhotoUrl(createIconUrl) ||
                      (pendingCreateAvatar ? createIconUrl : null)
                    }
                    presetId={createIconName || DEFAULT_BRIDGE_ICON}
                    presets={BRIDGE_AVATAR_PRESETS}
                    disabled={creating || avatarBusy}
                    onPick={(file) => {
                      setPendingCreateAvatar(file);
                      form.setFieldsValue({
                        icon_url: URL.createObjectURL(file),
                      });
                    }}
                    onSelectPreset={(presetId) => {
                      setPendingCreateAvatar(null);
                      form.setFieldsValue({
                        icon_name: presetId ?? DEFAULT_BRIDGE_ICON,
                        icon_url: "",
                      });
                    }}
                    onRemove={
                      createIconUrl || pendingCreateAvatar
                        ? () => {
                            setPendingCreateAvatar(null);
                            form.setFieldsValue({ icon_url: "" });
                          }
                        : undefined
                    }
                  />
                </Form.Item>
                <Form.Item
                  name="display_name"
                  label={t("advancedSettings.bridge.displayName")}
                  tooltip={t("advancedSettings.bridge.displayNameHint")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.displayNameRequired"),
                    },
                    { max: 64 },
                  ]}
                >
                  <Input
                    prefix={<TagIcon {...FIELD_ICON} />}
                    placeholder={t(
                      "advancedSettings.bridge.displayNamePlaceholder",
                    )}
                    maxLength={64}
                    autoFocus
                  />
                </Form.Item>
                <Form.Item
                  name="notes"
                  label={t("advancedSettings.bridge.notes")}
                  className="mb-1!"
                >
                  <Input.TextArea
                    placeholder={t("advancedSettings.bridge.notesPlaceholder")}
                    autoSize={{ minRows: 2, maxRows: 5 }}
                  />
                </Form.Item>
                <TextAssistBar
                  kind="bridge.notes"
                  getName={() =>
                    String(form.getFieldValue("display_name") ?? "")
                  }
                  getText={() => String(form.getFieldValue("notes") ?? "")}
                  onApply={(text) =>
                    form.setFieldsValue({ notes: text.slice(0, 500) })
                  }
                />
              </div>

              <div className={CREATE_SECTION_DIVIDED_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("advancedSettings.bridge.sectionRemote")}
                </div>
                <Form.Item
                  name="peer_base_url"
                  label={t("advancedSettings.bridge.peerUrl")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.peerUrlRequired"),
                    },
                  ]}
                >
                  <Input
                    prefix={<Globe {...FIELD_ICON} />}
                    placeholder={t(
                      "advancedSettings.bridge.peerUrlPlaceholder",
                    )}
                    autoComplete="url"
                  />
                </Form.Item>
                <Form.Item
                  name="peer_username"
                  label={t("advancedSettings.bridge.peerAccount")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.usernameRequired"),
                    },
                  ]}
                >
                  <Input
                    prefix={<User {...FIELD_ICON} />}
                    placeholder={t("advancedSettings.bridge.peerAccount")}
                    autoComplete="username"
                  />
                </Form.Item>
                <Form.Item
                  name="password"
                  label={t("advancedSettings.bridge.password")}
                  rules={[
                    {
                      required: true,
                      message: t("advancedSettings.bridge.passwordRequired"),
                    },
                  ]}
                >
                  <Input.Password
                    prefix={<Lock {...FIELD_ICON} />}
                    placeholder={t("advancedSettings.bridge.password")}
                    autoComplete="current-password"
                  />
                </Form.Item>
              </div>

              <ResourceVisibilityGate allowOwner visibility={createVisibility}>
                <div className="mt-2 flex flex-col gap-0 overflow-hidden rounded-md border border-border">
                  <div className="flex flex-col items-stretch gap-2.5 bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        {t("resourceVisibility.label")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={createVisibility}
                      groupIds={createGroupIds}
                      onChange={(next) => {
                        setCreateVisibility(next.visibility);
                        setCreateGroupIds(
                          next.visibility === "groups" ? next.groupIds : [],
                        );
                      }}
                    />
                  </div>
                </div>
              </ResourceVisibilityGate>
            </Form>

            {probeResult ? (
              <div className={PROBE_PANEL_CLASS}>
                <div className={PROBE_PANEL_HEAD_CLASS}>
                  <Activity size={14} />
                  {t("advancedSettings.bridge.probeResultTitle", {
                    name: probeResult.peer_display_name,
                    count: probeResult.agent_count,
                  })}
                </div>
                <ProbeAgentList agents={probeResult.agents} />
              </div>
            ) : null}
          </div>
          <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-border">
            <Button onClick={closeCreateDrawer}>{t("common.cancel")}</Button>
            <Button
              icon={<Activity size={14} />}
              loading={probing}
              onClick={() => void onProbe()}
            >
              {t("advancedSettings.bridge.probe")}
            </Button>
            <Button
              type="primary"
              loading={creating}
              disabled={atConnectionLimit}
              icon={<Cloudy size={14} />}
              onClick={() => void onCreate()}
            >
              {t("advancedSettings.bridge.addConfirm")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Sheet
        open={editOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeEditDrawer();
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("advancedSettings.bridge.editTitle")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <p className={DRAWER_HINT_CLASS}>
              {t(
                editTarget && isInboundConnection(editTarget)
                  ? "advancedSettings.bridge.editHintInbound"
                  : "advancedSettings.bridge.editHint",
              )}
            </p>
            <Form
              form={editForm}
              layout="vertical"
              requiredMark={false}
              className={CREATE_FORM_CLASS}
            >
              <div className={CREATE_SECTION_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("advancedSettings.bridge.sectionIdentity")}
                </div>
                <Form.Item name="icon_name" hidden>
                  <Input />
                </Form.Item>
                <Form.Item name="icon_url" hidden>
                  <Input />
                </Form.Item>
                <Form.Item
                  label={t("advancedSettings.bridge.icon")}
                  tooltip={t("advancedSettings.bridge.iconHint")}
                  className={avatarPickerStyles.formItem}
                >
                  <ResourceAvatarPicker
                    imageUrl={bridgePhotoUrl(editIconUrl)}
                    presetId={editIconName || DEFAULT_BRIDGE_ICON}
                    presets={BRIDGE_AVATAR_PRESETS}
                    disabled={editing || avatarBusy}
                    onPick={(file) => {
                      if (!editTarget) return;
                      void (async () => {
                        setAvatarBusy(true);
                        try {
                          const result = await bridgeApi.uploadAvatar(
                            editTarget.connection_id,
                            file,
                          );
                          editForm.setFieldsValue({
                            icon_url: result.icon_url,
                          });
                          setEditTarget((prev) =>
                            prev
                              ? { ...prev, icon_url: result.icon_url }
                              : prev,
                          );
                        } catch (err) {
                          message.error(
                            apiErrorMessage(
                              err,
                              t("experts.avatarUploadFailed"),
                              t,
                            ),
                          );
                          throw err;
                        } finally {
                          setAvatarBusy(false);
                        }
                      })();
                    }}
                    onSelectPreset={(presetId) => {
                      void (async () => {
                        const nextName = presetId ?? DEFAULT_BRIDGE_ICON;
                        if (editTarget && isUploadedAvatarUrl(editIconUrl)) {
                          setAvatarBusy(true);
                          try {
                            await bridgeApi.deleteAvatar(
                              editTarget.connection_id,
                            );
                          } catch {
                            // Preset still applied on save.
                          } finally {
                            setAvatarBusy(false);
                          }
                        }
                        editForm.setFieldsValue({
                          icon_name: nextName,
                          icon_url: "",
                        });
                        setEditTarget((prev) =>
                          prev
                            ? { ...prev, icon_name: nextName, icon_url: "" }
                            : prev,
                        );
                      })();
                    }}
                    onRemove={
                      editIconUrl
                        ? () => {
                            void (async () => {
                              if (
                                editTarget &&
                                isUploadedAvatarUrl(editIconUrl)
                              ) {
                                setAvatarBusy(true);
                                try {
                                  await bridgeApi.deleteAvatar(
                                    editTarget.connection_id,
                                  );
                                } catch (err) {
                                  message.error(
                                    apiErrorMessage(
                                      err,
                                      t("experts.avatarRemoveFailed"),
                                      t,
                                    ),
                                  );
                                } finally {
                                  setAvatarBusy(false);
                                }
                              }
                              editForm.setFieldsValue({ icon_url: "" });
                              setEditTarget((prev) =>
                                prev ? { ...prev, icon_url: "" } : prev,
                              );
                            })();
                          }
                        : undefined
                    }
                  />
                </Form.Item>
                <Form.Item
                  name="display_name"
                  label={t("advancedSettings.bridge.displayName")}
                  tooltip={t("advancedSettings.bridge.displayNameHint")}
                  rules={[
                    {
                      required: true,
                      whitespace: true,
                      message: t("advancedSettings.bridge.displayNameRequired"),
                    },
                    { max: 64 },
                  ]}
                >
                  <Input
                    prefix={<TagIcon {...FIELD_ICON} />}
                    placeholder={t(
                      "advancedSettings.bridge.displayNamePlaceholder",
                    )}
                    maxLength={64}
                    autoFocus
                  />
                </Form.Item>
                <Form.Item
                  name="notes"
                  label={t("advancedSettings.bridge.notes")}
                  className="mb-1!"
                >
                  <Input.TextArea
                    placeholder={t("advancedSettings.bridge.notesPlaceholder")}
                    autoSize={{ minRows: 2, maxRows: 5 }}
                  />
                </Form.Item>
                <TextAssistBar
                  kind="bridge.notes"
                  getName={() =>
                    String(editForm.getFieldValue("display_name") ?? "")
                  }
                  getText={() => String(editForm.getFieldValue("notes") ?? "")}
                  onApply={(text) =>
                    editForm.setFieldsValue({ notes: text.slice(0, 500) })
                  }
                />
              </div>

              {editTarget && !isInboundConnection(editTarget) ? (
                <div className={CREATE_SECTION_DIVIDED_CLASS}>
                  <div className={CREATE_SECTION_TITLE_CLASS}>
                    {t("advancedSettings.bridge.sectionRemote")}
                  </div>
                  <Form.Item
                    name="peer_base_url"
                    label={t("advancedSettings.bridge.peerUrl")}
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: t("advancedSettings.bridge.peerUrlRequired"),
                      },
                    ]}
                  >
                    <Input
                      prefix={<Globe {...FIELD_ICON} />}
                      placeholder={t(
                        "advancedSettings.bridge.peerUrlPlaceholder",
                      )}
                      autoComplete="url"
                    />
                  </Form.Item>
                  <Form.Item
                    name="peer_username"
                    label={t("advancedSettings.bridge.peerAccount")}
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: t("advancedSettings.bridge.usernameRequired"),
                      },
                    ]}
                  >
                    <Input
                      prefix={<User {...FIELD_ICON} />}
                      placeholder={t("advancedSettings.bridge.peerAccount")}
                      autoComplete="username"
                    />
                  </Form.Item>
                  <Form.Item
                    name="password"
                    label={t("advancedSettings.bridge.password")}
                    extra={t("advancedSettings.bridge.passwordKeepHint")}
                    rules={[{ max: 256 }]}
                  >
                    <Input.Password
                      prefix={<Lock {...FIELD_ICON} />}
                      placeholder={t(
                        "advancedSettings.bridge.passwordKeepPlaceholder",
                      )}
                      autoComplete="new-password"
                    />
                  </Form.Item>
                </div>
              ) : null}

              <ResourceVisibilityGate allowOwner visibility={editVisibility}>
                <div className="mt-2 flex flex-col gap-0 overflow-hidden rounded-md border border-border">
                  <div className="flex flex-col items-stretch gap-2.5 bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        {t("resourceVisibility.label")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={editVisibility}
                      groupIds={editGroupIds}
                      onChange={(next) => {
                        setEditVisibility(next.visibility);
                        setEditGroupIds(
                          next.visibility === "groups" ? next.groupIds : [],
                        );
                      }}
                    />
                  </div>
                </div>
              </ResourceVisibilityGate>
            </Form>

            {editProbeResult ? (
              <div className={PROBE_PANEL_CLASS}>
                <div className={PROBE_PANEL_HEAD_CLASS}>
                  <Activity size={14} />
                  {t("advancedSettings.bridge.probeResultTitle", {
                    name: editProbeResult.peer_display_name,
                    count: editProbeResult.agent_count,
                  })}
                </div>
                <ProbeAgentList agents={editProbeResult.agents} />
              </div>
            ) : null}
          </div>
          <SheetFooter className="shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t border-border">
            <Button onClick={closeEditDrawer}>{t("common.cancel")}</Button>
            {editTarget && !isInboundConnection(editTarget) ? (
              <Button
                loading={editProbing}
                onClick={() => void onEditProbe()}
                icon={<Activity size={14} />}
              >
                {t("advancedSettings.bridge.probe")}
              </Button>
            ) : null}
            <Button
              type="primary"
              loading={editing}
              icon={<Cloudy size={14} />}
              onClick={() => void onSaveEdit()}
            >
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}
