import {
  Radio,
  Button,
  Form,
  Input,
  Switch,
  Typography,
  Tabs,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { message } from "@/utils/message";
import { skillPackagesApi } from "@/api/modules/skillPackages";
import {
  isUploadedAvatarUrl,
  ResourceAvatarPicker,
  avatarPickerStyles,
  SKILL_PACKAGE_AVATAR_PRESETS,
} from "@/components/AvatarPicker";
import { TextAssistBar } from "@/components/TextAssistBar";
import PageShell from "@/layouts/PageShell";
import { apiErrorMessage } from "@/utils/apiError";
import { SkillDrawer } from "../Agent/Skills/components/SkillDrawer";
import { SkillImportModal } from "../Agent/Skills/components/SkillImportModal";
import SkillHubTab from "../Agent/Skills/components/SkillHubTab";
import {
  ResourceVisibilityFields,
  ResourceVisibilityGate,
} from "@/components/ResourceVisibilityFields";
import { SkillPackageMarketPanel } from "./SkillPackageMarketPanel";
import TabLabel from "@/components/TabLabel";
import { SKILL_URL_PREFIXES } from "./useSkillPackagesPage";
import { useSkillPackagesPage } from "./useSkillPackagesPage";
import { SkillPackagesBrowser } from "./SkillPackagesBrowser";

export default function SkillPackagesPage() {
  const kbPage = useSkillPackagesPage();
  const {
    avatarBusy,
    canManagePackages,
    canMutate,
    confirmImport,
    confirmImportZip,
    drawerOpen,
    editingPackageId,
    editingSkill,
    hubOpen,
    iconName,
    iconUrl,
    importModalOpen,
    importing,
    isMobile,
    loadPackages,
    packageDrawerOpen,
    packageForm,
    packageGroupIds,
    packageVisibility,
    pageTab,
    pendingAvatarFile,
    refreshSelected,
    savePackage,
    saveSkill,
    selected,
    setAvatarBusy,
    setDrawerOpen,
    setHubOpen,
    setImportModalOpen,
    setMobilePane,
    setPackageDrawerOpen,
    setPackageGroupIds,
    setPackageVisibility,
    setPageTab,
    setPendingAvatarFile,
    setSelected,
    setSelectedId,
    skillForm,
    t,
  } = kbPage;
  return (
    <PageShell.FillTabs
      title={t("skillPackages.title")}
      subtitle={
        isMobile
          ? undefined
          : t(
              canManagePackages
                ? "skillPackages.subtitle"
                : "skillPackages.useSubtitle",
            )
      }
    >
      <Tabs
        className={cn(
          pageTab === "my" &&
            "md:**:data-[slot=tabs-content]:flex md:**:data-[slot=tabs-content]:flex-col md:**:data-[slot=tabs-content]:overflow-hidden md:**:data-[slot=tabs-content]:pr-0! md:[&_[data-slot=tabs-panel]:not([hidden])]:flex md:[&_[data-slot=tabs-panel]:not([hidden])]:h-full md:[&_[data-slot=tabs-panel]:not([hidden])]:min-h-0 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex-1 md:[&_[data-slot=tabs-panel]:not([hidden])]:flex-col md:[&_[data-slot=tabs-panel]:not([hidden])]:overflow-hidden",
        )}
        activeKey={canManagePackages ? pageTab : "my"}
        onChange={(key) => setPageTab(key as "my" | "market")}
        items={[
          {
            key: "my",
            label: <TabLabel>{t("skillPackages.myTab")}</TabLabel>,
            children: <SkillPackagesBrowser kbPage={kbPage} />,
          },
          {
            key: "market",
            label: <TabLabel>{t("skillPackages.marketTab")}</TabLabel>,
            children: (
              <SkillPackageMarketPanel
                onCreated={async (pkg) => {
                  await loadPackages({ silent: true });
                  setSelected(pkg);
                  setSelectedId(pkg.id);
                  if (isMobile) setMobilePane("detail");
                  setPageTab("my");
                  message.success(t("skillPackages.created"));
                  if (pkg.skipped_skills && pkg.skipped_skills.length > 0) {
                    message.warning(
                      t("skillPackages.importedWithSkipped", {
                        count: pkg.skipped_skills.length,
                        skills: pkg.skipped_skills.join(", "),
                      }),
                    );
                  }
                }}
              />
            ),
          },
        ].filter((tab) => canManagePackages || tab.key === "my")}
      />

      <Sheet
        open={canManagePackages && packageDrawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPackageDrawerOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: isMobile ? "100%" : 520, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t(
                editingPackageId
                  ? "skillPackages.editPackage"
                  : "skillPackages.createPackage",
              )}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            {!editingPackageId ? (
              <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
                {t("skillPackages.createPackageHint")}
              </Typography.Paragraph>
            ) : null}
            <Form
              form={packageForm}
              layout="vertical"
              requiredMark={false}
              onValuesChange={(changed) => {
                if (!("copy_policy" in changed)) return;
                packageForm.setFieldValue(
                  "allow_download",
                  changed.copy_policy === "snapshot",
                );
              }}
            >
              <Form.Item name="icon_name" hidden>
                <Input />
              </Form.Item>
              <Form.Item name="icon_url" hidden>
                <Input />
              </Form.Item>
              <Form.Item
                label={t("skillPackages.iconName")}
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
                  presets={SKILL_PACKAGE_AVATAR_PRESETS}
                  disabled={avatarBusy}
                  onPick={(file) => {
                    if (editingPackageId) {
                      void (async () => {
                        setAvatarBusy(true);
                        try {
                          const result = await skillPackagesApi.uploadAvatar(
                            editingPackageId,
                            file,
                          );
                          packageForm.setFieldsValue({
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
                    packageForm.setFieldsValue({
                      icon_url: URL.createObjectURL(file),
                    });
                  }}
                  onSelectPreset={(presetId) => {
                    void (async () => {
                      setPendingAvatarFile(null);
                      const nextName = presetId ?? "package";
                      if (editingPackageId && isUploadedAvatarUrl(iconUrl)) {
                        setAvatarBusy(true);
                        try {
                          await skillPackagesApi.deleteAvatar(editingPackageId);
                        } catch {
                          // Preset still applied locally / on save.
                        } finally {
                          setAvatarBusy(false);
                        }
                      }
                      packageForm.setFieldsValue({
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
                            if (
                              editingPackageId &&
                              isUploadedAvatarUrl(iconUrl)
                            ) {
                              setAvatarBusy(true);
                              try {
                                await skillPackagesApi.deleteAvatar(
                                  editingPackageId,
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
                            packageForm.setFieldsValue({ icon_url: "" });
                          })();
                        }
                      : undefined
                  }
                />
              </Form.Item>
              <Form.Item
                name="name"
                label={t("skillPackages.packageName")}
                rules={[
                  {
                    required: true,
                    whitespace: true,
                    message: t("skillPackages.packageNameRequired"),
                  },
                ]}
              >
                <Input
                  autoFocus
                  placeholder={t("skillPackages.packageNamePlaceholder")}
                />
              </Form.Item>
              <Form.Item
                name="description"
                label={t("skillPackages.packageDescription")}
                className="mb-1!"
              >
                <Input.TextArea
                  autoSize={{ minRows: 2, maxRows: 5 }}
                  placeholder={t("skillPackages.packageDescriptionPlaceholder")}
                />
              </Form.Item>
              <TextAssistBar
                kind="skill_package.description"
                getName={() => String(packageForm.getFieldValue("name") ?? "")}
                getText={() =>
                  String(packageForm.getFieldValue("description") ?? "")
                }
                onApply={(text) =>
                  packageForm.setFieldsValue({ description: text })
                }
              />
              <Form.Item
                name="copy_policy"
                label={t("skillPackages.copyPolicy")}
                tooltip={t("skillPackages.copyPolicyHint")}
              >
                <Radio.Group
                  options={[
                    {
                      value: "snapshot",
                      label: t("skillPackages.copyPolicySnapshot"),
                    },
                    { value: "lock", label: t("skillPackages.copyPolicyLock") },
                    { value: "deny", label: t("skillPackages.copyPolicyDeny") },
                  ]}
                />
              </Form.Item>
              <Form.Item
                name="allow_download"
                label={t("skillPackages.allowDownload")}
                tooltip={t("skillPackages.allowDownloadHint")}
                valuePropName="checked"
              >
                <Switch />
              </Form.Item>
              <ResourceVisibilityGate allowOwner visibility={packageVisibility}>
                <div className="mt-1 flex flex-col gap-0 overflow-hidden rounded-md border border-border">
                  <div className="flex flex-col items-stretch gap-2.5 bg-background px-3.5 py-3">
                    <div className="flex min-w-0 flex-none flex-col gap-1">
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
                        {t("resourceVisibility.label")}
                      </span>
                      <span className="text-xs leading-normal text-muted-foreground">
                        {t("skillPackages.visibilityHint")}
                      </span>
                    </div>
                    <ResourceVisibilityFields
                      allowOwner
                      visibility={packageVisibility}
                      groupIds={packageGroupIds}
                      onChange={(next) => {
                        setPackageVisibility(next.visibility);
                        setPackageGroupIds(
                          next.visibility === "groups" ? next.groupIds : [],
                        );
                      }}
                    />
                  </div>
                </div>
              </ResourceVisibilityGate>
            </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button onClick={() => setPackageDrawerOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="primary" onClick={() => void savePackage()}>
              {t(editingPackageId ? "common.save" : "common.create")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <SkillImportModal
        open={canManagePackages && importModalOpen}
        importing={importing}
        onClose={() => setImportModalOpen(false)}
        onImportUrl={confirmImport}
        onImportZip={confirmImportZip}
        urlPrefixes={SKILL_URL_PREFIXES}
      />

      <SkillDrawer
        open={drawerOpen}
        editingSkill={
          editingSkill
            ? {
                slug: editingSkill.slug,
                name: editingSkill.name,
                description: editingSkill.description,
                enabled: true,
                kind: "package",
                frontmatter: editingSkill.frontmatter,
                body: editingSkill.body,
                raw: editingSkill.raw,
              }
            : null
        }
        form={skillForm}
        packageId={selected?.id}
        onClose={() => setDrawerOpen(false)}
        onSubmit={(values) => void saveSkill(values)}
        readOnly={!canMutate}
      />

      <Sheet
        open={canManagePackages && hubOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setHubOpen(false);
        }}
      >
        <SheetContent
          side="right"
          className="sm:max-w-none"
          style={{ width: 860, maxWidth: "100vw" }}
        >
          <SheetHeader className="shrink-0 border-b border-border pr-12">
            <SheetTitle className="min-w-0 truncate text-base leading-none">
              {t("skills.tencentSkillHub")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 text-sm">
            {selected ? (
              <SkillHubTab
                target={{ type: "package", packageId: selected.id }}
                onInstalled={() => void refreshSelected()}
              />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </PageShell.FillTabs>
  );
}
