import type { KnowledgeBasesPageModel } from "./useKnowledgeBasesPage";
import {
  Button,
  Form,
  Input,
  InputNumber,
  Switch,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@octop/ui";
import { knowledgeBasesApi } from "@/api/modules/knowledgeBases";
import {
  isUploadedAvatarUrl,
  KNOWLEDGE_AVATAR_PRESETS,
  ResourceAvatarPicker,
  avatarPickerStyles,
} from "@/components/AvatarPicker";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "@/components/ResourceVisibilityFields";
import { TextAssistBar } from "@/components/TextAssistBar";
import { apiErrorMessage } from "@/utils/apiError";
import { KnowledgeBaseConfigFields } from "./KnowledgeBaseConfigFields";
import {
  FORM_OPTIONS_CLASS,
  FORM_OPTION_COPY_CLASS,
  FORM_OPTION_HINT_CLASS,
  FORM_OPTION_ROW_CLASS,
  SWITCH_LABEL_CLASS,
} from "./knowledgeBasesShared";

export function KnowledgeBaseSheet({
  kbPage,
}: {
  kbPage: KnowledgeBasesPageModel;
}) {
  const {
    avatarBusy,
    baseConfig,
    baseDrawerOpen,
    baseForm,
    baseGroupIds,
    baseVisibility,
    privateOnly,
    capability,
    defaultOpenChecked,
    editingBaseId,
    iconName,
    iconUrl,
    isMobile,
    message,
    pendingAvatarFile,
    saveBase,
    setAvatarBusy,
    setBaseConfig,
    setBaseDrawerOpen,
    setBaseGroupIds,
    setBaseVisibility,
    setDefaultOpenChecked,
    setPendingAvatarFile,
    t,
  } = kbPage;
  return (
    <Sheet
      open={baseDrawerOpen}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setBaseDrawerOpen(false);
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="shrink-0 border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {t(editingBaseId ? "knowledgeBases.edit" : "knowledgeBases.create")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <Form
            form={baseForm}
            layout="vertical"
            requiredMark={false}
            className="flex flex-col gap-3"
          >
            <Form.Item name="icon_name" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="icon_url" hidden>
              <Input />
            </Form.Item>
            <Form.Item
              label={t("knowledgeBases.icon")}
              className={avatarPickerStyles.formItem}
            >
              <ResourceAvatarPicker
                imageUrl={
                  iconUrl?.trim() &&
                  (isUploadedAvatarUrl(iconUrl) ||
                    Boolean(pendingAvatarFile) ||
                    iconUrl.startsWith("blob:") ||
                    /^https?:\/\//i.test(iconUrl))
                    ? iconUrl
                    : null
                }
                presetId={iconName || null}
                presets={KNOWLEDGE_AVATAR_PRESETS}
                disabled={avatarBusy}
                onPick={(file) => {
                  if (editingBaseId) {
                    void (async () => {
                      setAvatarBusy(true);
                      try {
                        const result = await knowledgeBasesApi.uploadAvatar(
                          editingBaseId,
                          file,
                        );
                        baseForm.setFieldsValue({
                          icon_url: result.icon_url,
                        });
                        setPendingAvatarFile(null);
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
                    return;
                  }
                  setPendingAvatarFile(file);
                  baseForm.setFieldsValue({
                    icon_url: URL.createObjectURL(file),
                  });
                }}
                onSelectPreset={(presetId) => {
                  void (async () => {
                    setPendingAvatarFile(null);
                    const nextName = presetId ?? "book-open";
                    if (editingBaseId && isUploadedAvatarUrl(iconUrl)) {
                      setAvatarBusy(true);
                      try {
                        await knowledgeBasesApi.deleteAvatar(editingBaseId);
                      } catch {
                        // Preset still applied locally / on save.
                      } finally {
                        setAvatarBusy(false);
                      }
                    }
                    baseForm.setFieldsValue({
                      icon_name: nextName,
                      icon_url: "",
                    });
                  })();
                }}
                onRemove={
                  iconUrl || pendingAvatarFile
                    ? () => {
                        void (async () => {
                          setPendingAvatarFile(null);
                          if (editingBaseId && isUploadedAvatarUrl(iconUrl)) {
                            setAvatarBusy(true);
                            try {
                              await knowledgeBasesApi.deleteAvatar(
                                editingBaseId,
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
                          baseForm.setFieldsValue({ icon_url: "" });
                        })();
                      }
                    : undefined
                }
              />
            </Form.Item>
            <Form.Item
              name="name"
              label={t("knowledgeBases.name")}
              rules={[
                {
                  required: true,
                  whitespace: true,
                  message: t("knowledgeBases.nameRequired"),
                },
              ]}
            >
              <Input autoFocus maxLength={200} />
            </Form.Item>
            <Form.Item
              name="description"
              label={t("knowledgeBases.description")}
              className="mb-1!"
            >
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} />
            </Form.Item>
            <TextAssistBar
              kind="knowledge_base.description"
              getName={() => String(baseForm.getFieldValue("name") ?? "")}
              getText={() =>
                String(baseForm.getFieldValue("description") ?? "")
              }
              onApply={(text) =>
                baseForm.setFieldsValue({ description: text.slice(0, 2000) })
              }
            />
            <Form.Item
              name="max_documents"
              label={t("knowledgeBases.maxDocuments")}
              tooltip={t("knowledgeBases.maxDocumentsHint")}
            >
              <InputNumber
                min={0}
                max={10000}
                step={1}
                precision={0}
                style={{ width: "100%" }}
              />
            </Form.Item>
            <div className={FORM_OPTIONS_CLASS}>
              <div className={FORM_OPTION_ROW_CLASS}>
                <div className={FORM_OPTION_COPY_CLASS}>
                  <span className={SWITCH_LABEL_CLASS}>
                    {t("knowledgeBases.defaultOpen")}
                  </span>
                  <span className={FORM_OPTION_HINT_CLASS}>
                    {t("knowledgeBases.defaultOpenHint")}
                  </span>
                </div>
                <Switch
                  size="small"
                  checked={defaultOpenChecked}
                  onChange={setDefaultOpenChecked}
                />
              </div>
              {privateOnly ? (
                <p className="px-3.5 py-3 text-sm text-muted-foreground">
                  {t("knowledgeBases.privateOnly")}
                </p>
              ) : (
                <ResourceVisibilityGate allowOwner visibility={baseVisibility}>
                  <div className="flex flex-col items-stretch gap-2.5 border-t border-border bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-none flex-col gap-1">
                      <span className={SWITCH_LABEL_CLASS}>
                        {t("resourceVisibility.label")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={baseVisibility}
                      groupIds={baseGroupIds}
                      onChange={(next) => {
                        setBaseVisibility(next.visibility);
                        setBaseGroupIds(next.groupIds);
                      }}
                    />
                  </div>
                </ResourceVisibilityGate>
              )}
            </div>
            <div className="border-t border-border pt-3">
              <KnowledgeBaseConfigFields
                key={`${editingBaseId ?? "create"}-${baseDrawerOpen ? "open" : "closed"}`}
                value={baseConfig}
                globalDefaults={capability ?? undefined}
                isEditing={Boolean(editingBaseId)}
                onChange={setBaseConfig}
              />
            </div>
          </Form>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={() => setBaseDrawerOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="primary" onClick={() => void saveBase()}>
            {t(editingBaseId ? "common.save" : "common.create")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
