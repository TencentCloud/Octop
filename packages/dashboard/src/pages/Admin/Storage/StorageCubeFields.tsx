import { Form, Input } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { CubeCertFileField } from "./CubeCertFileField";
import { CubeTemplateSelect } from "./CubeTemplateSelect";

export function StorageCubeFields({
  isEdit,
  backendId,
}: {
  isEdit: boolean;
  backendId?: number;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item
        name="endpoint"
        label={t("storage.cubesandboxApiUrlLabel")}
        extra={t("storage.cubesandboxApiUrlExtra")}
        rules={[
          {
            required: !isEdit,
            message: t("storage.cubesandboxApiUrlRequired"),
          },
        ]}
      >
        <Input placeholder="http://127.0.0.1:3000" />
      </Form.Item>
      <Form.Item
        name="secret_key"
        label={t("storage.cubesandboxApiKeyLabel")}
        extra={t("storage.cubesandboxApiKeyExtra")}
        rules={[
          {
            required: !isEdit,
            message: t("storage.cubesandboxApiKeyRequired"),
          },
        ]}
      >
        <Input.Password
          placeholder={isEdit ? t("common.unchanged") : "e2b_000000"}
          visibilityToggle
        />
      </Form.Item>
      <Form.Item
        name="bucket"
        label={t("storage.cubesandboxTemplateLabel")}
        extra={t("storage.cubesandboxTemplateExtra")}
        rules={[
          {
            required: !isEdit,
            message: t("storage.cubesandboxTemplateRequired"),
          },
        ]}
      >
        <CubeTemplateSelect isEdit={isEdit} backendId={backendId} />
      </Form.Item>
      <Form.Item
        name="ssl_cert_file"
        label={t("storage.cubesandboxSslCertLabel")}
        extra={t("storage.cubesandboxSslCertExtra")}
      >
        <CubeCertFileField />
      </Form.Item>
    </>
  );
}
