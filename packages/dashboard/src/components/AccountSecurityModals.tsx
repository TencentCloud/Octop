import type { ReactNode } from "react";
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Space,
  type FormInstance,
} from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { MfaPasskeyInfo } from "../api/modules/auth";
import {
  formatServerDateTime,
  formatServerIsoDateTime,
} from "../utils/formatMessageTime";

/** Official Microsoft Authenticator page, with iPhone and Android downloads. */
const AUTHENTICATOR_APP_URL =
  "https://www.microsoft.com/security/mobile-authenticator-app";

export type ReauthAction =
  | { kind: "totp_begin" }
  | { kind: "totp_disable" }
  | { kind: "passkey_add"; name: string }
  | { kind: "passkey_remove"; credentialId: string }
  | { kind: "recovery_regen" };

export function AuthenticatorDownload({ label }: { label: string }) {
  return (
    <p className="mt-1.5 mb-0 text-xs leading-[1.45] break-all text-foreground/80">
      {label}
      <a
        href={AUTHENTICATOR_APP_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-0.5 block text-primary underline underline-offset-2"
      >
        {AUTHENTICATOR_APP_URL}
      </a>
    </p>
  );
}

export function UsageTips({
  label,
  items,
  extra,
}: {
  label: string;
  items: string[];
  extra?: ReactNode;
}) {
  return (
    <div className="rounded-lg bg-muted/60 px-2.5 py-2">
      <p className="mt-0 mb-1 text-xs leading-[1.4] font-semibold text-foreground">
        {label}
      </p>
      <ul className="m-0 flex flex-col gap-0.5 pl-[1.15em] [&_li]:text-xs [&_li]:leading-[1.45] [&_li]:text-pretty [&_li]:text-foreground/80">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      {extra}
    </div>
  );
}

export function formatPasskeyLastUsed(
  raw: MfaPasskeyInfo["last_used_at"],
  timeZone: string,
  t: (key: string, opts?: Record<string, string>) => string,
): string {
  if (raw == null || raw === "") {
    return t("account.securityPasskeyNeverUsed");
  }
  let formatted = "";
  if (typeof raw === "string" && Number.isNaN(Number(raw))) {
    formatted = formatServerIsoDateTime(raw, timeZone);
  } else {
    const n = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(n) && n > 0) {
      const epochSec = n > 1e12 ? Math.floor(n / 1000) : n;
      formatted = formatServerDateTime(epochSec, timeZone);
    }
  }
  if (!formatted || formatted === "—") {
    return t("account.securityPasskeyNeverUsed");
  }
  return t("account.securityPasskeyLastUsed", { time: formatted });
}

export function AccountSecurityModals({
  reauthOpen,
  setReauthOpen,
  busy,
  reauthForm,
  reauthAction,
  onRunWithReauth,
  recoveryCodes,
  setRecoveryCodes,
}: {
  reauthOpen: boolean;
  setReauthOpen: (open: boolean) => void;
  busy: boolean;
  reauthForm: FormInstance<{ password: string; passkeyName?: string }>;
  reauthAction: ReauthAction | null;
  onRunWithReauth: (password: string, action: ReauthAction) => void;
  recoveryCodes: string[] | null;
  setRecoveryCodes: (codes: string[] | null) => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <Modal
        title={t("account.securityReauthTitle")}
        open={reauthOpen}
        onCancel={() => setReauthOpen(false)}
        confirmLoading={busy}
        okText={t("account.securityReauthSubmit")}
        onOk={() => reauthForm.submit()}
        destroyOnHidden
      >
        <p className="mt-0 mb-3.5 text-[13px] leading-[1.55] text-foreground/80">
          {t("account.securityReauthHint")}
        </p>
        <Form
          form={reauthForm}
          layout="vertical"
          onFinish={(values) => {
            if (!reauthAction) return;
            const action =
              reauthAction.kind === "passkey_add"
                ? {
                    ...reauthAction,
                    name: (values.passkeyName ?? "").trim(),
                  }
                : reauthAction;
            onRunWithReauth(values.password, action);
          }}
        >
          {reauthAction?.kind === "passkey_add" ? (
            <Form.Item
              name="passkeyName"
              label={t("account.securityPasskeyName")}
              extra={t("account.securityPasskeyNameHint")}
            >
              <Input
                placeholder={t("account.securityPasskeyNamePlaceholder")}
                maxLength={64}
                autoFocus
              />
            </Form.Item>
          ) : null}
          <Form.Item
            name="password"
            label={t("account.currentPassword")}
            rules={[
              {
                required: true,
                message: t("account.currentPasswordRequired"),
              },
            ]}
          >
            <Input.Password
              autoComplete="current-password"
              autoFocus={reauthAction?.kind !== "passkey_add"}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={t("account.securityRecovery")}
        open={recoveryCodes != null}
        closable={false}
        maskClosable={false}
        footer={
          <Space>
            <Button
              onClick={() => {
                const codes = recoveryCodes ?? [];
                if (codes.length === 0) return;
                const blob = new Blob([codes.join("\n") + "\n"], {
                  type: "text/plain;charset=utf-8",
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "octop-recovery-codes.txt";
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              {t("account.securityRecoveryDownload")}
            </Button>
            <Button type="primary" onClick={() => setRecoveryCodes(null)}>
              {t("account.securityRecoverySaved")}
            </Button>
          </Space>
        }
      >
        <Alert
          className="mb-3"
          type="warning"
          showIcon
          message={t("account.securityRecoveryShowOnce")}
        />
        <ul className="m-0 grid list-none grid-cols-2 gap-1.5 rounded-xl bg-muted p-1.5 max-sm:grid-cols-1 [&_li]:m-0 [&_li]:rounded-lg [&_li]:bg-card [&_li]:px-2.5 [&_li]:py-2 [&_li]:text-center [&_li]:font-mono [&_li]:text-[13px] [&_li]:leading-[1.4] [&_li]:tracking-[0.01em] [&_li]:break-all [&_li]:text-foreground">
          {(recoveryCodes ?? []).map((code, index) => (
            <li key={`${index}-${code}`}>{code}</li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
