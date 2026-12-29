import {
  Button,
  Modal,
  Form,
  Input,
  Switch,
  Typography,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
} from "@octop/ui";
import { message } from "@/utils/message";

import {
  CircleHelp,
  IdCard,
  Lock,
  LockOpen,
  ShieldCheck,
  Mail,
} from "lucide-react";
import { request } from "@/api/request";
import { userRoleDrift } from "@/api/modules/userRoles";
import { apiErrorMessage } from "@/utils/apiError";
import { PERM_ADMIN_HINT_CLASS, PERM_SECTION_HINT_CLASS } from "./userStyles";

import {
  deleteUserAvatar,
  ProfileAvatarPicker,
  uploadUserAvatar,
} from "./ProfileAvatar";
import { useUsersListContext } from "./usersListContext";
import { UserRoleField } from "./UserRoleField";
import { ResourcePolicyFields } from "./ResourcePolicyFields";
import { CollapsiblePermissionsField } from "./UserPermissionFields";
import {
  CREATE_SECTION_CLASS,
  CREATE_SECTION_TITLE_CLASS,
  FIELD_ICON_PROPS,
} from "./userFormStyles";
import {
  BatchMaxAgentsFormValues,
  BatchTokenFormValues,
  EditValues,
  ResetValues,
  UserRow,
} from "./userListModel";
import {
  MaxAgentsInput,
  TokenPeriodSelect,
  TokenQuotaInput,
} from "./UserQuotaFields";

export function UserEditSheet() {
  const {
    editTarget,
    setEditTarget,
    editForm,
    t,
    onEditSubmit,
    syncSelfAvatar,
    refreshUsers,
    userRoles,
    workspaceRootAllowed,
    actorIsAdmin,
    isSelfAdmin,
    permCatalog,
    fsTreeRoots,
    editSubmitting,
    resetTarget,
    setResetTarget,
    resetForm,
    resetSubmitting,
    onResetSubmit,
    selectedIds,
    batchTokenOpen,
    setBatchTokenOpen,
    batchTokenForm,
    batchSubmitting,
    submitBatchToken,
    batchMaxAgentsOpen,
    setBatchMaxAgentsOpen,
    batchMaxAgentsForm,
    submitBatchMaxAgents,
    timeZone,
  } = useUsersListContext();

  const { Text } = Typography;

  return (
    <>
      <Sheet
        open={editTarget !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setEditTarget(null);
            editForm.resetFields();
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
              {editTarget
                ? t("adminUsers.modalEditTitle", {
                    username: editTarget.username,
                  })
                : t("common.edit")}
            </SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 text-sm">
            <Form<EditValues>
              form={editForm}
              layout="vertical"
              requiredMark={false}
              onFinish={onEditSubmit}
            >
              <div data-create-section="" className={CREATE_SECTION_CLASS}>
                <div className={CREATE_SECTION_TITLE_CLASS}>
                  {t("adminUsers.createSectionAccount")}
                </div>
                {editTarget ? (
                  <ProfileAvatarPicker
                    kind="user"
                    avatarUrl={editTarget.avatar_url}
                    icon={editTarget.avatar_icon}
                    onSelectIcon={async (icon) => {
                      try {
                        const updated = await request<UserRow>(
                          `/users/${editTarget.id}`,
                          {
                            method: "PATCH",
                            body: JSON.stringify({ avatar_icon: icon }),
                          },
                        );
                        setEditTarget({
                          ...editTarget,
                          avatar_url: updated.avatar_url,
                          avatar_icon: updated.avatar_icon,
                        });
                        syncSelfAvatar(editTarget.id, updated);
                        void refreshUsers();
                      } catch (err) {
                        message.error(
                          apiErrorMessage(
                            err,
                            t("experts.avatarUploadFailed"),
                            t,
                          ),
                        );
                        throw err;
                      }
                    }}
                    onPick={async (file) => {
                      try {
                        const result = await uploadUserAvatar(
                          editTarget.id,
                          file,
                        );
                        setEditTarget({
                          ...editTarget,
                          avatar_url: result.avatar_url,
                        });
                        syncSelfAvatar(editTarget.id, {
                          avatar_url: result.avatar_url,
                        });
                        void refreshUsers();
                      } catch (err) {
                        message.error(
                          apiErrorMessage(
                            err,
                            t("experts.avatarUploadFailed"),
                            t,
                          ),
                        );
                        throw err;
                      }
                    }}
                    onRemove={async () => {
                      try {
                        await deleteUserAvatar(editTarget.id);
                        setEditTarget({ ...editTarget, avatar_url: null });
                        syncSelfAvatar(editTarget.id, { avatar_url: null });
                        void refreshUsers();
                      } catch (err) {
                        message.error(
                          apiErrorMessage(
                            err,
                            t("experts.avatarRemoveFailed"),
                            t,
                          ),
                        );
                        throw err;
                      }
                    }}
                  />
                ) : null}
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
                  confirmOverwrite
                  actorIsAdmin={actorIsAdmin}
                  disabled={Boolean(editTarget && isSelfAdmin(editTarget))}
                  diverged={
                    Boolean(editTarget) &&
                    userRoleDrift(editTarget as UserRow, userRoles) ===
                      "changed"
                  }
                  snapshotName={editTarget?.role_name}
                  staleName={
                    editTarget?.role_name &&
                    !userRoles.some(
                      (role) =>
                        role.user_role_id === editTarget.role ||
                        role.user_role_name === editTarget.role_name,
                    )
                      ? editTarget.role_name
                      : null
                  }
                />
                {editTarget && isSelfAdmin(editTarget) ? (
                  <div className={PERM_ADMIN_HINT_CLASS}>
                    <span>{t("adminUsers.demoteSelf")}</span>
                  </div>
                ) : null}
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

              <ResourcePolicyFields
                fsTreeRoots={fsTreeRoots}
                workspaceRootAllowed={workspaceRootAllowed}
              />
            </Form>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
            <Button
              onClick={() => {
                setEditTarget(null);
                editForm.resetFields();
              }}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="primary"
              loading={editSubmitting}
              onClick={() => editForm.submit()}
            >
              {t("common.save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Modal
        title={
          resetTarget
            ? t("adminUsers.modalResetTitle", {
                username: resetTarget.username,
              })
            : ""
        }
        open={resetTarget !== null}
        onCancel={() => {
          setResetTarget(null);
          resetForm.resetFields();
        }}
        onOk={() => resetForm.submit()}
        okText={t("common.reset")}
        cancelText={t("common.cancel")}
        confirmLoading={resetSubmitting}
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 8 }}>
          {t("adminUsers.resetHint")}
        </Text>
        <Form<ResetValues>
          form={resetForm}
          layout="vertical"
          onFinish={onResetSubmit}
        >
          <Form.Item
            label={t("adminUsers.newPassword")}
            name="password"
            rules={[
              { required: true, message: t("adminUsers.newPasswordRequired") },
            ]}
          >
            <Input.Password
              autoComplete="new-password"
              prefix={
                <Lock size={14} style={{ color: "var(--muted-foreground)" }} />
              }
            />
          </Form.Item>
          <Form.Item
            label={t("adminUsers.formPasswordConfirm")}
            name="confirm"
            dependencies={["password"]}
            rules={[
              { required: true, message: t("adminUsers.formPasswordConfirm") },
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
              autoComplete="new-password"
              prefix={
                <LockOpen
                  size={14}
                  style={{ color: "var(--muted-foreground)" }}
                />
              }
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t("adminUsers.batchSetTokenTitle", {
          count: selectedIds.length,
        })}
        open={batchTokenOpen}
        onCancel={() => {
          setBatchTokenOpen(false);
          batchTokenForm.resetFields();
        }}
        onOk={() => batchTokenForm.submit()}
        okText={t("common.confirm")}
        cancelText={t("common.cancel")}
        confirmLoading={batchSubmitting}
        destroyOnHidden
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          {t("adminUsers.batchSetTokenHint")}
        </Text>
        <Form<BatchTokenFormValues>
          form={batchTokenForm}
          layout="vertical"
          onFinish={(values) => void submitBatchToken(values)}
        >
          <Form.Item
            label={t("adminUsers.policyTokenQuota")}
            extra={t("adminUsers.policyTokenQuotaHint", { timezone: timeZone })}
          >
            <Form.Item name="limit_token_quota" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) =>
              prev.limit_token_quota !== cur.limit_token_quota
            }
          >
            {({ getFieldValue }) =>
              getFieldValue("limit_token_quota") ? (
                <>
                  <Form.Item
                    name="token_quota"
                    rules={[
                      {
                        required: true,
                        message: t("adminUsers.policyTokenQuotaRequired"),
                      },
                    ]}
                  >
                    <TokenQuotaInput />
                  </Form.Item>
                  <Form.Item
                    name="token_period"
                    label={t("adminUsers.tokenPeriodLabel")}
                  >
                    <TokenPeriodSelect />
                  </Form.Item>
                </>
              ) : null
            }
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t("adminUsers.batchSetMaxAgentsTitle", {
          count: selectedIds.length,
        })}
        open={batchMaxAgentsOpen}
        onCancel={() => {
          setBatchMaxAgentsOpen(false);
          batchMaxAgentsForm.resetFields();
        }}
        onOk={() => batchMaxAgentsForm.submit()}
        okText={t("common.confirm")}
        cancelText={t("common.cancel")}
        confirmLoading={batchSubmitting}
        destroyOnHidden
      >
        <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
          {t("adminUsers.batchSetMaxAgentsHint")}
        </Text>
        <Form<BatchMaxAgentsFormValues>
          form={batchMaxAgentsForm}
          layout="vertical"
          onFinish={(values) => void submitBatchMaxAgents(values)}
        >
          <Form.Item
            label={t("adminUsers.policyMaxAgents")}
            extra={t("adminUsers.policyMaxAgentsHint")}
          >
            <Form.Item name="limit_max_agents" valuePropName="checked" noStyle>
              <Switch />
            </Form.Item>
          </Form.Item>
          <Form.Item
            noStyle
            shouldUpdate={(prev, cur) =>
              prev.limit_max_agents !== cur.limit_max_agents
            }
          >
            {({ getFieldValue }) =>
              getFieldValue("limit_max_agents") ? (
                <Form.Item
                  name="max_agents"
                  rules={[
                    {
                      required: true,
                      message: t("adminUsers.policyMaxAgentsRequired"),
                    },
                  ]}
                >
                  <MaxAgentsInput />
                </Form.Item>
              ) : null
            }
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
