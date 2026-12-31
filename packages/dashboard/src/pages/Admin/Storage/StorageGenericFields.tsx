import { Form, Input } from "@octop/ui";
import { useTranslation } from "react-i18next";
import type { StorageBackendRow, StorageTypeDef } from "./useStorageBackends";

export function StorageGenericFields({
  typeDef,
  isEdit,
  editing,
  hideBucket,
}: {
  typeDef: StorageTypeDef | undefined;
  isEdit: boolean;
  editing?: StorageBackendRow;
  hideBucket?: boolean;
}) {
  const { t } = useTranslation();

  const fieldLabel = (key: string, fallbackKey: string) => {
    if (typeDef) {
      const f = typeDef.fields.find((fd) => fd.key === key);
      if (f) return t(f.labelKey);
    }
    return t(fallbackKey);
  };

  const fieldPlaceholder = (key: string, fallback: string) => {
    if (typeDef) {
      const f = typeDef.fields.find((fd) => fd.key === key);
      if (f?.placeholder) return f.placeholder;
    }
    return fallback;
  };

  const fieldRequired = (key: string, defaultRequired: boolean) => {
    if (isEdit) return false;
    if (typeDef) {
      const f = typeDef.fields.find((fd) => fd.key === key);
      if (f !== undefined) return !!f.required;
    }
    return defaultRequired;
  };

  const fieldRequiredMessage = (key: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    if (f?.requiredMessageKey) return t(f.requiredMessageKey);
    const defaults: Record<string, string> = {
      access_key: "storage.pleaseEnterAccessKey",
      secret_key: "storage.pleaseEnterSecretKey",
      bucket: "storage.pleaseEnterBucket",
      region: "storage.pleaseEnterRegion",
      endpoint: "storage.pleaseEnterEndpoint",
    };
    return t(defaults[key] ?? "storage.pleaseEnterField");
  };

  const hasField = (key: string) => {
    if (!typeDef) return true;
    return typeDef.fields.some((f) => f.key === key);
  };

  const fieldIsSecret = (key: string) => {
    const f = typeDef?.fields.find((fd) => fd.key === key);
    if (f?.secret !== undefined) return !!f.secret;
    return key === "secret_key";
  };

  return (
    <>
      {hasField("access_key") && (
        <Form.Item
          name="access_key"
          label={fieldLabel("access_key", "storage.accessKeyLabel")}
          rules={
            fieldRequired("access_key", false)
              ? [
                  {
                    required: true,
                    message: fieldRequiredMessage("access_key"),
                  },
                ]
              : []
          }
          extra={isEdit && editing?.access_key ? editing.access_key : undefined}
        >
          {fieldIsSecret("access_key") ? (
            <Input.Password
              placeholder={
                isEdit
                  ? t("common.unchanged")
                  : fieldPlaceholder("access_key", "AKIDxxx")
              }
              visibilityToggle
            />
          ) : (
            <Input
              autoComplete="username"
              placeholder={
                isEdit
                  ? t("common.unchanged")
                  : fieldPlaceholder("access_key", "AKIDxxx")
              }
            />
          )}
        </Form.Item>
      )}

      {hasField("secret_key") && (
        <Form.Item
          name="secret_key"
          label={fieldLabel("secret_key", "storage.secretKeyLabel")}
          rules={
            fieldRequired("secret_key", false)
              ? [
                  {
                    required: true,
                    message: fieldRequiredMessage("secret_key"),
                  },
                ]
              : []
          }
        >
          {fieldIsSecret("secret_key") ? (
            <Input.Password
              placeholder={
                isEdit
                  ? t("common.unchanged")
                  : fieldPlaceholder("secret_key", "SKEYxxx")
              }
              visibilityToggle
            />
          ) : (
            <Input
              placeholder={
                isEdit
                  ? t("common.unchanged")
                  : fieldPlaceholder("secret_key", "SKEYxxx")
              }
            />
          )}
        </Form.Item>
      )}

      {hasField("bucket") && !hideBucket && (
        <Form.Item
          name="bucket"
          label={fieldLabel("bucket", "storage.bucketLabel")}
          rules={
            fieldRequired("bucket", false)
              ? [
                  {
                    required: true,
                    message: fieldRequiredMessage("bucket"),
                  },
                ]
              : []
          }
        >
          <Input
            placeholder={fieldPlaceholder(
              "bucket",
              t("storage.bucketPlaceholder"),
            )}
          />
        </Form.Item>
      )}

      {hasField("region") && (
        <Form.Item
          name="region"
          label={fieldLabel("region", "storage.regionLabel")}
          rules={
            fieldRequired("region", false)
              ? [
                  {
                    required: true,
                    message: fieldRequiredMessage("region"),
                  },
                ]
              : []
          }
        >
          <Input
            placeholder={fieldPlaceholder(
              "region",
              t("storage.regionPlaceholder"),
            )}
          />
        </Form.Item>
      )}

      {hasField("endpoint") && (
        <Form.Item
          name="endpoint"
          label={fieldLabel("endpoint", "storage.endpointLabel")}
          rules={
            fieldRequired("endpoint", false)
              ? [
                  {
                    required: true,
                    message: fieldRequiredMessage("endpoint"),
                  },
                ]
              : []
          }
          extra={
            typeDef?.kind === "docker"
              ? t("storage.dockerHostExtra")
              : undefined
          }
        >
          <Input
            placeholder={fieldPlaceholder(
              "endpoint",
              t("storage.endpointPlaceholder"),
            )}
          />
        </Form.Item>
      )}
    </>
  );
}
