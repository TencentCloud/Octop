import { Form, Input, Select } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { CubeCertFileField } from "./CubeCertFileField";

export function StorageSandboxFields({
  activeKind,
  sandboxLifecycle,
  sandboxScope,
  dockerHost,
}: {
  activeKind: string;
  sandboxLifecycle: string;
  sandboxScope: string;
  dockerHost?: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(activeKind === "e2b_compat" || activeKind === "opensandbox") && (
        <Form.Item
          name="sandbox_lifecycle"
          label={t("storage.sandboxLifecycleLabel")}
          extra={
            activeKind === "opensandbox"
              ? t("storage.opensandboxLifecycleExtra")
              : t("storage.sandboxLifecycleExtra")
          }
          initialValue={
            activeKind === "opensandbox" ? "persistent" : "ephemeral"
          }
        >
          <Select
            options={[
              {
                value: "ephemeral",
                label: t("storage.sandboxLifecycleEphemeral"),
              },
              {
                value: "persistent",
                label: t("storage.sandboxLifecyclePersistent"),
              },
            ]}
          />
        </Form.Item>
      )}

      {(activeKind === "docker" ||
        activeKind === "cubesandbox" ||
        ((activeKind === "e2b_compat" || activeKind === "opensandbox") &&
          sandboxLifecycle === "persistent")) && (
        <Form.Item
          name="sandbox_scope"
          label={t("storage.sandboxScopeLabel")}
          extra={
            activeKind === "cubesandbox"
              ? t("storage.cubeScopeExtra")
              : activeKind === "e2b_compat" || activeKind === "opensandbox"
                ? t("storage.e2bCompatScopeExtra")
                : t("storage.sandboxScopeExtra")
          }
          initialValue="agent"
        >
          <Select
            options={[
              {
                value: "agent",
                label: t("storage.sandboxScopeAgent"),
              },
              {
                value: "user",
                label: t("storage.sandboxScopeUser"),
              },
              ...(activeKind === "docker"
                ? [
                    {
                      value: "fixed",
                      label: t("storage.sandboxScopeFixed"),
                    },
                  ]
                : []),
            ]}
          />
        </Form.Item>
      )}
      {activeKind === "docker" && (
        <>
          <Form.Item
            name="sandbox_prefix"
            label={t("storage.sandboxPrefixLabel")}
            extra={t("storage.sandboxPrefixExtra")}
            initialValue="octop_sandbox"
          >
            <Input placeholder="octop_sandbox" />
          </Form.Item>
          {sandboxScope === "fixed" && (
            <Form.Item
              name="sandbox_id"
              label={t("storage.sandboxIdLabel")}
              rules={[
                {
                  required: true,
                  message: t("storage.pleaseEnterSandboxId"),
                },
              ]}
            >
              <Input placeholder="my_shared_box" />
            </Form.Item>
          )}
          {sandboxScope === "user" && (
            <Form.Item
              name="username"
              label={t("storage.sandboxUsernameLabel")}
              extra={t("storage.sandboxUsernameExtra")}
            >
              <Input placeholder="alice" />
            </Form.Item>
          )}
          {dockerHost?.trim() ? (
            <Form.Item
              name="tls_cert_path"
              label={t("storage.dockerTlsCertPathLabel")}
              extra={t("storage.dockerTlsCertPathExtra")}
            >
              <CubeCertFileField directory placeholder="/etc/docker/certs" />
            </Form.Item>
          ) : null}
        </>
      )}
    </>
  );
}
