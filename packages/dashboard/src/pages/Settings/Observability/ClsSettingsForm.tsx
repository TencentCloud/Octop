import type { Dispatch, SetStateAction } from "react";
import {
  AutoComplete,
  Button,
  Form,
  Input,
  Radio,
  Select,
  Space,
  Switch,
  Typography,
} from "@/ui";
import type { FormInstance } from "@/ui";
import { CheckCircle2, Plus, RefreshCw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type {
  ClsApplicationItem,
  ClsAuthMode,
} from "../../../api/modules/observability";

const { Text } = Typography;

export type ClsAppMode = "create" | "existing";

const CLS_REGION_OPTIONS = [
  { value: "ap-guangzhou", label: "ap-guangzhou (广州)" },
  { value: "ap-shanghai", label: "ap-shanghai (上海)" },
  { value: "ap-beijing", label: "ap-beijing (北京)" },
  { value: "ap-nanjing", label: "ap-nanjing (南京)" },
  { value: "ap-chengdu", label: "ap-chengdu (成都)" },
  { value: "ap-chongqing", label: "ap-chongqing (重庆)" },
  { value: "ap-hongkong", label: "ap-hongkong (香港)" },
  { value: "ap-singapore", label: "ap-singapore (新加坡)" },
  { value: "ap-tokyo", label: "ap-tokyo (东京)" },
  { value: "ap-seoul", label: "ap-seoul (首尔)" },
  { value: "na-siliconvalley", label: "na-siliconvalley (硅谷)" },
  { value: "na-ashburn", label: "na-ashburn (弗吉尼亚)" },
  { value: "eu-frankfurt", label: "eu-frankfurt (法兰克福)" },
];

export function ClsSettingsForm({
  clsForm,
  clsEnabled,
  clsAuthMode,
  setClsAuthMode,
  clsAppMode,
  setClsAppMode,
  clsBoundAppId,
  clsApiKeySet,
  clsSecretIdSet,
  clsSecretKeySet,
  clsApiKeyMasked,
  clsSecretIdMasked,
  clsApps,
  clsEndpointPreview,
  creatingClsApp,
  fetchingClsApps,
  savingCls,
  testingCls,
  fetchConfig,
  handleCreateClsApp,
  handleFetchClsApps,
  handleSaveCls,
  handleSelectExistingClsApp,
  handleTestCls,
}: {
  clsForm: FormInstance;
  clsEnabled: boolean | undefined;
  clsAuthMode: ClsAuthMode;
  setClsAuthMode: Dispatch<SetStateAction<ClsAuthMode>>;
  clsAppMode: ClsAppMode;
  setClsAppMode: Dispatch<SetStateAction<ClsAppMode>>;
  clsBoundAppId: string | undefined;
  clsApiKeySet: boolean;
  clsSecretIdSet: boolean;
  clsSecretKeySet: boolean;
  clsApiKeyMasked: string;
  clsSecretIdMasked: string;
  clsApps: ClsApplicationItem[];
  clsEndpointPreview: string;
  creatingClsApp: boolean;
  fetchingClsApps: boolean;
  savingCls: boolean;
  testingCls: boolean;
  fetchConfig: () => void | Promise<void>;
  handleCreateClsApp: () => void | Promise<void>;
  handleFetchClsApps: () => void | Promise<void>;
  handleSaveCls: () => void | Promise<void>;
  handleSelectExistingClsApp: (appId: string) => void;
  handleTestCls: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <Form form={clsForm} layout="vertical" className="max-w-140">
      <Form.Item
        name="enabled"
        label={t("observability.clsEnable")}
        valuePropName="checked"
      >
        <Switch />
      </Form.Item>

      {clsEnabled && (
        <>
          <Form.Item label={t("observability.clsAuthMode")}>
            <Radio.Group
              value={clsAuthMode}
              onChange={(e) => setClsAuthMode(e.target.value as ClsAuthMode)}
              optionType="button"
              buttonStyle="solid"
              options={[
                {
                  value: "api_key",
                  label: t("observability.clsAuthModeApiKey"),
                },
                {
                  value: "aksk",
                  label: t("observability.clsAuthModeAksk"),
                },
              ]}
            />
          </Form.Item>

          <Form.Item
            name="region"
            label={t("observability.clsRegion")}
            rules={[
              {
                required: true,
                message: t("observability.clsRegionRequired"),
              },
            ]}
          >
            <AutoComplete
              options={CLS_REGION_OPTIONS}
              placeholder="ap-guangzhou"
              filterOption={(inputValue, option) =>
                String(option?.label || "")
                  .toLowerCase()
                  .includes(inputValue.toLowerCase()) ||
                String(option?.value || "")
                  .toLowerCase()
                  .includes(inputValue.toLowerCase())
              }
            />
          </Form.Item>

          {clsAuthMode === "api_key" ? (
            <Form.Item
              name="api_key"
              label={t("observability.clsApiKey")}
              extra={
                <Space direction="vertical" size={2}>
                  {clsApiKeySet && (
                    <Text type="secondary">
                      <CheckCircle2 size={12} style={{ marginRight: 4 }} />
                      {t("observability.clsApiKeySet", {
                        masked: clsApiKeyMasked || "****",
                      })}
                    </Text>
                  )}
                  <Text type="secondary">
                    {t("observability.clsApiKeyExtra")}
                  </Text>
                </Space>
              }
              rules={
                clsApiKeySet
                  ? []
                  : [
                      {
                        required: true,
                        message: t("observability.clsApiKeyRequired"),
                      },
                    ]
              }
            >
              <Input.Password
                placeholder="cls_ik_..."
                autoComplete="new-password"
              />
            </Form.Item>
          ) : (
            <>
              <Form.Item
                name="secret_id"
                label={t("observability.clsSecretId")}
                extra={
                  clsSecretIdSet ? (
                    <Text type="secondary">
                      <CheckCircle2 size={12} style={{ marginRight: 4 }} />
                      {t("observability.clsSecretIdSet", {
                        masked: clsSecretIdMasked || "****",
                      })}
                    </Text>
                  ) : null
                }
                rules={
                  clsSecretIdSet
                    ? []
                    : [
                        {
                          required: true,
                          message: t("observability.clsSecretIdRequired"),
                        },
                      ]
                }
              >
                <Input placeholder="AKID..." autoComplete="off" />
              </Form.Item>

              <Form.Item
                name="secret_key"
                label={t("observability.clsSecretKey")}
                extra={
                  clsSecretKeySet ? (
                    <Text type="secondary">
                      <CheckCircle2 size={12} style={{ marginRight: 4 }} />
                      {t("observability.clsSecretKeySet")}
                    </Text>
                  ) : null
                }
                rules={
                  clsSecretKeySet
                    ? []
                    : [
                        {
                          required: true,
                          message: t("observability.clsSecretKeyRequired"),
                        },
                      ]
                }
              >
                <Input.Password
                  placeholder="SecretKey"
                  autoComplete="new-password"
                />
              </Form.Item>

              <Form.Item label={t("observability.clsMode")}>
                <Radio.Group
                  value={clsAppMode}
                  onChange={(e) => setClsAppMode(e.target.value)}
                  optionType="button"
                  buttonStyle="solid"
                  options={[
                    {
                      value: "create",
                      label: t("observability.clsModeCreate"),
                    },
                    {
                      value: "existing",
                      label: t("observability.clsModeExisting"),
                    },
                  ]}
                />
              </Form.Item>
            </>
          )}

          <Form.Item
            name="application_name"
            label={t("observability.clsAppName")}
            rules={[
              {
                required: true,
                message: t("observability.clsAppNameRequired"),
              },
              {
                validator: (_, val: string) => {
                  const s = String(val || "").trim();
                  if (s.includes("|") || s.length > 64) {
                    return Promise.reject(
                      new Error(t("observability.clsAppNameInvalid")),
                    );
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input placeholder="octop" />
          </Form.Item>

          <Form.Item
            name="access_type"
            label={t("observability.clsAccessType")}
          >
            <Select
              options={[
                {
                  value: "Langfuse",
                  label: t("observability.clsAccessTypeLangfuse"),
                },
                {
                  value: "Agent",
                  label: t("observability.clsAccessTypeAgent"),
                },
              ]}
            />
          </Form.Item>

          {clsAuthMode === "aksk" &&
            (clsAppMode === "create" ? (
              <>
                <Form.Item
                  name="logset_id"
                  label={t("observability.clsLogsetId")}
                >
                  <Input
                    placeholder={t("observability.clsLogsetIdPlaceholder")}
                  />
                </Form.Item>
                <Form.Item>
                  <Button
                    icon={<Plus size={14} />}
                    loading={creatingClsApp}
                    onClick={() => void handleCreateClsApp()}
                  >
                    {t("observability.clsCreateApp")}
                  </Button>
                </Form.Item>
              </>
            ) : (
              <Form.Item label={t("observability.clsSelectExistingApp")}>
                <Space.Compact style={{ width: "100%" }}>
                  <Select
                    style={{ width: "100%" }}
                    placeholder={t(
                      "observability.clsSelectExistingPlaceholder",
                    )}
                    value={clsBoundAppId || undefined}
                    onChange={handleSelectExistingClsApp}
                    allowClear
                    options={clsApps.map((app) => ({
                      value: app.application_id,
                      label: `${app.application_name} (${app.access_type}) — ${app.topic_id}`,
                    }))}
                  />
                  <Button
                    icon={<Search size={14} />}
                    loading={fetchingClsApps}
                    onClick={() => void handleFetchClsApps()}
                  >
                    {t("observability.clsFetchApps")}
                  </Button>
                </Space.Compact>
              </Form.Item>
            ))}

          <Form.Item
            name="topic_id"
            label={t("observability.clsTopicId")}
            extra={
              <Space direction="vertical" size={2}>
                <Text type="secondary">
                  {clsAuthMode === "api_key"
                    ? t("observability.clsTopicIdExtraApiKey")
                    : t("observability.clsTopicIdExtra")}
                </Text>
                {clsBoundAppId && (
                  <Text type="secondary">
                    {t("observability.clsApplicationId")}:{" "}
                    <Text code>{clsBoundAppId}</Text>
                  </Text>
                )}
                <Text type="secondary">
                  {t("observability.clsEndpointPreview")}:{" "}
                  <Text code>{clsEndpointPreview}</Text>
                </Text>
              </Space>
            }
            rules={
              clsAuthMode === "api_key" || clsAppMode === "existing"
                ? [
                    {
                      required: true,
                      message: t("observability.clsTopicIdRequired"),
                    },
                  ]
                : []
            }
          >
            <Input placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
          </Form.Item>

          <Form.Item name="application_id" hidden>
            <Input />
          </Form.Item>

          <Form.Item
            name="use_internal_endpoint"
            label={t("observability.clsInternalEndpoint")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>

          <Form.Item
            name="mask_content"
            label={t("observability.clsMaskContent")}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </>
      )}

      <Space>
        <Button
          type="primary"
          loading={savingCls}
          onClick={() => void handleSaveCls()}
        >
          {t("common.save")}
        </Button>
        <Button
          loading={testingCls}
          disabled={!clsEnabled}
          onClick={() => void handleTestCls()}
        >
          {t("observability.testConnection")}
        </Button>
        <Button
          icon={<RefreshCw size={14} />}
          onClick={() => void fetchConfig()}
        >
          {t("common.refresh")}
        </Button>
      </Space>
    </Form>
  );
}
