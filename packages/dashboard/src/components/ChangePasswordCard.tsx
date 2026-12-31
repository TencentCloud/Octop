import { useState } from "react";
import { Button, Form, Input } from "@octop/ui";
import { Lock, LockOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { authApi } from "../api/modules/auth";
import { apiErrorMessage } from "../utils/apiError";
import {
  MIN_PASSWORD_LENGTH,
  passwordPolicyIssue,
} from "../utils/passwordPolicy";
import {
  CARD_ACTIONS_CLASS,
  CARD_CLASS,
  CARD_DESC_CLASS,
  CARD_LEAD_CLASS,
  CARD_TITLE_CLASS,
} from "./accountSecurityStyles";
import { ICON_WRAP_CLASS } from "./accountSecurityStyles";

const PASSWORD_FIELD_ICON_PROPS = {
  size: 14 as const,
  style: { color: "var(--muted-foreground)" },
};

export function ChangePasswordCard() {
  const { t } = useTranslation();
  const [changing, setChanging] = useState(false);
  const [form] = Form.useForm<{
    old_password: string;
    new_password: string;
    confirm: string;
  }>();

  const policyMessage = (issue: ReturnType<typeof passwordPolicyIssue>) => {
    switch (issue) {
      case "same_as_old":
        return t("account.passwordSameAsOld");
      case "too_short":
        return t("account.passwordTooShort", { min: MIN_PASSWORD_LENGTH });
      case "need_letter_and_digit":
        return t("account.passwordNeedLetterAndDigit");
      case "too_common":
        return t("account.passwordTooCommon");
      default:
        return t("account.passwordTooWeak");
    }
  };

  const onFinish = async (values: {
    old_password: string;
    new_password: string;
  }) => {
    setChanging(true);
    try {
      await authApi.changePassword(values.old_password, values.new_password);
      message.success(t("account.passwordChanged"));
      form.resetFields();
    } catch (err) {
      message.error(apiErrorMessage(err, t("account.passwordChangeFailed"), t));
    } finally {
      setChanging(false);
    }
  };

  return (
    <section className={CARD_CLASS}>
      <div className={CARD_LEAD_CLASS}>
        <span className={ICON_WRAP_CLASS} aria-hidden>
          <Lock size={18} strokeWidth={1.75} />
        </span>
        <h3 className={CARD_TITLE_CLASS}>{t("account.changePassword")}</h3>
      </div>
      <p className={CARD_DESC_CLASS}>{t("account.changePasswordHint")}</p>
      <Form
        form={form}
        onFinish={onFinish}
        layout="vertical"
        requiredMark={false}
        className="[&_.octop-form-item]:mb-3"
      >
        <Form.Item
          name="old_password"
          label={t("account.currentPassword")}
          rules={[
            { required: true, message: t("account.currentPasswordRequired") },
          ]}
        >
          <Input.Password
            autoComplete="current-password"
            prefix={<Lock {...PASSWORD_FIELD_ICON_PROPS} />}
          />
        </Form.Item>
        <Form.Item
          name="new_password"
          label={t("account.newPassword")}
          dependencies={["old_password"]}
          rules={[
            { required: true, message: t("account.newPasswordRequired") },
            ({ getFieldValue }) => ({
              validator(_, value: string) {
                if (!value) return Promise.resolve();
                const issue = passwordPolicyIssue(
                  value,
                  getFieldValue("old_password") as string | undefined,
                );
                if (issue) {
                  return Promise.reject(new Error(policyMessage(issue)));
                }
                return Promise.resolve();
              },
            }),
          ]}
        >
          <Input.Password
            autoComplete="new-password"
            prefix={<Lock {...PASSWORD_FIELD_ICON_PROPS} />}
          />
        </Form.Item>
        <Form.Item
          name="confirm"
          label={t("account.confirmPassword")}
          dependencies={["new_password"]}
          rules={[
            { required: true, message: t("account.confirmPasswordRequired") },
            ({ getFieldValue }) => ({
              validator(_, value: string) {
                if (!value || getFieldValue("new_password") === value) {
                  return Promise.resolve();
                }
                return Promise.reject(new Error(t("account.passwordMismatch")));
              },
            }),
          ]}
        >
          <Input.Password
            autoComplete="new-password"
            prefix={<LockOpen {...PASSWORD_FIELD_ICON_PROPS} />}
          />
        </Form.Item>
        <div className={CARD_ACTIONS_CLASS}>
          <Button type="primary" htmlType="submit" loading={changing}>
            {t("account.changePassword")}
          </Button>
        </div>
      </Form>
    </section>
  );
}
