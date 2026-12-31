import {
  Button,
  Form,
  Input,
  Select,
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Switch,
  Typography,
  type FormInstance,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
import { TextAssistBar } from "@/components/TextAssistBar";
import { userGroupsApi, type UserGroup } from "@/api/modules/userGroups";
import { ProfileAvatar, ProfileAvatarPicker } from "./ProfileAvatar";
import {
  ROLE_ID_FIELD_CLASS,
  ROLE_SELECT_ICON_CLASS,
  ROLE_SELECT_NAME_CLASS,
  ROLE_SELECT_OPTION_CLASS,
  TEXT_ASSIST_FIELD_CLASS,
} from "./userStyles";
import {
  AccessDetail,
  GROUP_ID_RE,
  accountLabel,
  type Account,
  type GroupFormValues,
} from "./groupAccess";

export function GroupDrawerSheet({
  open,
  editing,
  saving,
  pendingAvatar,
  pendingIcon,
  users,
  usersById,
  form,
  setOpen,
  setEditing,
  setPendingAvatar,
  setPendingIcon,
  onReload,
  onSave,
}: {
  open: boolean;
  editing: UserGroup | null;
  saving: boolean;
  pendingAvatar: File | null;
  pendingIcon: string | null;
  users: Account[];
  usersById: Map<number, Account>;
  form: FormInstance<GroupFormValues>;
  setOpen: (open: boolean) => void;
  setEditing: (editing: UserGroup | null) => void;
  setPendingAvatar: (file: File | null) => void;
  setPendingIcon: (icon: string | null) => void;
  onReload: () => void;
  onSave: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setOpen(false);
      }}
    >
      <SheetContent
        side="right"
        className="sm:max-w-none"
        style={{ width: 520, maxWidth: "100vw" }}
      >
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle className="min-w-0 truncate text-base leading-6">
            {editing
              ? t("adminUsers.groupEditTitle", { name: editing.name })
              : t("adminUsers.groupCreateTitle")}
          </SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
          <ProfileAvatarPicker
            kind="role"
            avatarUrl={pendingAvatar ? undefined : editing?.avatar_url}
            icon={editing ? editing.avatar_icon : pendingIcon}
            onSelectIcon={async (icon) => {
              if (!editing) {
                setPendingIcon(icon);
                setPendingAvatar(null);
                return;
              }
              const updated = await userGroupsApi.update(
                editing.user_group_id,
                {
                  avatar_icon: icon,
                },
              );
              if (editing.avatar_url) {
                await userGroupsApi.deleteAvatar(editing.user_group_id);
              }
              setEditing({ ...editing, ...updated, avatar_url: null });
              onReload();
            }}
            onPick={async (file) => {
              if (!editing) {
                setPendingAvatar(file);
                setPendingIcon(null);
                return;
              }
              const uploaded = await userGroupsApi.uploadAvatar(
                editing.user_group_id,
                file,
              );
              setEditing({ ...editing, avatar_url: uploaded.avatar_url });
              onReload();
            }}
            onRemove={
              editing
                ? async () => {
                    await userGroupsApi.deleteAvatar(editing.user_group_id);
                    setEditing({ ...editing, avatar_url: null });
                    onReload();
                  }
                : pendingAvatar
                  ? () => setPendingAvatar(null)
                  : undefined
            }
          />
          <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
            {editing ? (
              <Form.Item label={t("adminUsers.groupColId")}>
                <Typography.Text
                  code
                  copyable={{ text: editing.user_group_id }}
                  className={ROLE_ID_FIELD_CLASS}
                >
                  {editing.user_group_id}
                </Typography.Text>
              </Form.Item>
            ) : (
              <Form.Item
                name="user_group_id"
                label={t("adminUsers.groupColId")}
                extra={t("adminUsers.groupIdHint")}
                rules={[
                  {
                    validator: (_: unknown, value: string | undefined) => {
                      const id = value?.trim() ?? "";
                      if (!id) return Promise.resolve();
                      if (!GROUP_ID_RE.test(id)) {
                        return Promise.reject(
                          new Error(t("adminUsers.groupIdInvalid")),
                        );
                      }
                      return Promise.resolve();
                    },
                  },
                ]}
              >
                <Input
                  maxLength={64}
                  allowClear
                  placeholder={t("adminUsers.groupIdPlaceholder")}
                />
              </Form.Item>
            )}
            <Form.Item
              name="name"
              label={t("adminUsers.groupName")}
              rules={[{ required: true, whitespace: true }]}
            >
              <Input maxLength={64} autoFocus />
            </Form.Item>
            <Form.Item
              name="description"
              label={t("adminUsers.groupDescription")}
              className={TEXT_ASSIST_FIELD_CLASS}
            >
              <Input.TextArea rows={3} />
            </Form.Item>
            <TextAssistBar
              kind="user_group.description"
              getName={() => String(form.getFieldValue("name") ?? "")}
              getText={() => String(form.getFieldValue("description") ?? "")}
              onApply={(text) =>
                form.setFieldsValue({ description: text.slice(0, 500) })
              }
            />
            <Form.Item name="user_ids" label={t("adminUsers.groupMembers")}>
              <Select
                mode="multiple"
                optionFilterProp="label"
                options={users.map((user) => ({
                  value: user.id,
                  label: accountLabel(user),
                  disabled: user.disabled,
                }))}
                optionRender={(option) => {
                  const user = usersById.get(Number(option.value));
                  if (!user) return option.label;
                  return (
                    <span className={ROLE_SELECT_OPTION_CLASS}>
                      <ProfileAvatar
                        url={user.avatar_url}
                        icon={user.avatar_icon}
                        kind="user"
                        className={ROLE_SELECT_ICON_CLASS}
                      />
                      <span className={ROLE_SELECT_NAME_CLASS}>
                        {accountLabel(user)}
                      </span>
                    </span>
                  );
                }}
                labelRender={(option) => {
                  const user = usersById.get(Number(option.value));
                  if (!user) return option.label;
                  return (
                    <span className={ROLE_SELECT_OPTION_CLASS}>
                      <ProfileAvatar
                        url={user.avatar_url}
                        icon={user.avatar_icon}
                        kind="user"
                        className={ROLE_SELECT_ICON_CLASS}
                      />
                      <span className={ROLE_SELECT_NAME_CLASS}>
                        {accountLabel(user)}
                      </span>
                    </span>
                  );
                }}
              />
            </Form.Item>
            <Form.Item
              name="enabled"
              label={t("adminUsers.groupEnabled")}
              valuePropName="checked"
            >
              <Switch />
            </Form.Item>
          </Form>
          {editing ? <AccessDetail access={editing.access} /> : null}
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-2 border-t border-border">
          <Button onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
          <Button type="primary" loading={saving} onClick={onSave}>
            {t("common.save")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
