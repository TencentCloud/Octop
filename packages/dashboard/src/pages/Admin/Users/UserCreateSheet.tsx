import { Button, Form, Input, Switch } from "@/ui";

import {
  CircleHelp,
  IdCard,
  Lock,
  LockOpen,
  ShieldCheck,
  User,
  Mail,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import {
  DEFAULT_EXPERT_TEMPLATE_ID,
  ExpertTemplatePicker,
} from "./ExpertTemplatePicker";
import { PERM_ADMIN_HINT_CLASS, PERM_SECTION_HINT_CLASS } from "./userStyles";

import { ProfileAvatarPicker } from "./ProfileAvatar";
import { useUsersListContext } from "./usersListContext";
import { UserRoleField } from "./UserRoleField";
import { ResourcePolicyFields } from "./ResourcePolicyFields";
import { CollapsiblePermissionsField } from "./UserPermissionFields";
import {
  CREATE_SECTION_CLASS,
  CREATE_SECTION_TITLE_CLASS,
  FIELD_ICON_PROPS,
} from "./userFormStyles";
import { CreateValues } from "./userListModel";

export function UserCreateSheet() {
  const {
    createOpen,
    setCreateOpen,
    form,
    t,
    onCreate,
    pendingUserIcon,
    setPendingUserAvatar,
    setPendingUserIcon,
    ldapEnabled,
    directoryAccount,
    userRoles,
    workspaceRootAllowed,
    actorIsAdmin,
    permCatalog,
    expertTemplates,
    expertTemplatesLoading,
    fsTreeRoots,
    submitting,
  } = useUsersListContext();

  return (
    <>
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
                        {
                          required: true,
                          message: t("adminUsers.formPassword"),
                        },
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
                <div
                  className={cn(PERM_ADMIN_HINT_CLASS, PERM_SECTION_HINT_CLASS)}
                >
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
                    return (
                      <CollapsiblePermissionsField catalog={permCatalog} />
                    );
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
                                  message: t(
                                    "adminUsers.expertTemplateRequired",
                                  ),
                                },
                              ]
                            : []
                        }
                      >
                        <ExpertTemplatePicker
                          options={expertTemplates}
                          loading={expertTemplatesLoading}
                        />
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
    </>
  );
}
