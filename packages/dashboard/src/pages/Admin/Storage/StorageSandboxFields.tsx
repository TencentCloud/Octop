import { Form, Input, Select } from "@octop/ui";
import { useTranslation } from "react-i18next";

export function StorageSandboxFields({
  activeKind,
  sandboxLifecycle,
  sandboxScope,
}: {
  activeKind: string;
  sandboxLifecycle: string;
  sandboxScope: string;
}) {
  const { t } = useTranslation();
  return (
    <>
      {activeKind === "e2b_compat" && (
        <Form.Item
          name="sandbox_lifecycle"
          label={t("storage.sandboxLifecycleLabel")}
          extra={t("storage.sandboxLifecycleExtra")}
          initialValue="ephemeral"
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
        (activeKind === "e2b_compat" && sandboxLifecycle === "persistent")) && (
        <Form.Item
          name="sandbox_scope"
          label={t("storage.sandboxScopeLabel")}
          extra={
            activeKind === "cubesandbox"
              ? t("storage.cubeScopeExtra")
              : activeKind === "e2b_compat"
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
        </>
      )}
    </>
  );
}
