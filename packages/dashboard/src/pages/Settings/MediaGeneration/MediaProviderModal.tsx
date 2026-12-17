import { useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  Typography,
} from "@/ui";
import { CheckCircle2, RefreshCw, Zap } from "lucide-react";
import type { FormInstance } from "@/ui";
import { useTranslation } from "react-i18next";
import type { Dispatch, SetStateAction } from "react";
import type {
  MediaProviderName,
  MediaProviderPreset,
} from "../../../api/modules/mediaGeneration";
import {
  type MediaProviderDraft,
  type ProviderModalMode,
} from "./mediaProviderDraft";

const { Text } = Typography;

interface ModelSelectorProps {
  value?: string;
  onChange?: (value: string) => void;
  models: string[];
  placeholder?: string;
  customOptionLabel: (model: string) => string;
}

/**
 * Searchable Select that always opens the full model list on click while still
 * letting users enter and pick an arbitrary custom model ID.
 */
function ModelSelector({
  value,
  onChange,
  models,
  placeholder,
  customOptionLabel,
}: ModelSelectorProps) {
  const [search, setSearch] = useState("");
  const trimmedSearch = search.trim();
  const options = useMemo(() => {
    const items: Array<{ value: string; label: string }> = [];
    const seen = new Set<string>();
    for (const model of models) {
      if (!seen.has(model)) {
        seen.add(model);
        items.push({ value: model, label: model });
      }
    }
    if (value && !seen.has(value)) {
      seen.add(value);
      items.unshift({ value, label: value });
    }
    if (trimmedSearch && !seen.has(trimmedSearch)) {
      items.unshift({
        value: trimmedSearch,
        label: customOptionLabel(trimmedSearch),
      });
    }
    return items;
  }, [models, value, trimmedSearch, customOptionLabel]);

  return (
    <Select
      showSearch
      allowClear
      style={{ width: "100%" }}
      value={value || undefined}
      options={options}
      placeholder={placeholder}
      optionFilterProp="value"
      filterOption={(input, option) =>
        String(option?.value ?? "")
          .toLowerCase()
          .includes(input.trim().toLowerCase())
      }
      onSearch={setSearch}
      onChange={(next) => {
        setSearch("");
        onChange?.(next ?? "");
      }}
      onDropdownVisibleChange={(open) => {
        if (!open) setSearch("");
      }}
    />
  );
}

export function MediaProviderModal({
  form,
  presets,
  providerModalOpen,
  setProviderModalOpen,
  providerModalMode,
  editingProvider,
  saving,
  testing,
  fetchingModels,
  modalHasKey,
  modalSupportsThreeD,
  modalImageEnabled,
  modalVideoEnabled,
  modalThreeDEnabled,
  modalImageModels,
  modalVideoModels,
  modalThreeDModels,
  handleProviderTypeChange,
  handleSaveProvider,
  handleFetchModels,
  handleModalTest,
}: {
  form: FormInstance;
  presets: MediaProviderPreset[];
  providerModalOpen: boolean;
  setProviderModalOpen: Dispatch<SetStateAction<boolean>>;
  providerModalMode: ProviderModalMode;
  editingProvider: MediaProviderDraft | null;
  saving: boolean;
  testing: string | null;
  fetchingModels: boolean;
  modalHasKey: boolean;
  modalSupportsThreeD: boolean;
  modalImageEnabled: boolean;
  modalVideoEnabled: boolean;
  modalThreeDEnabled: boolean;
  modalImageModels: string[];
  modalVideoModels: string[];
  modalThreeDModels: string[];
  handleProviderTypeChange: (providerName: MediaProviderName) => void;
  handleSaveProvider: () => void | Promise<void>;
  handleFetchModels: () => void | Promise<void>;
  handleModalTest: (
    kind: "credentials" | "image" | "video" | "3d",
  ) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      title={t(
        providerModalMode === "create"
          ? "mediaGeneration.addProvider"
          : "mediaGeneration.editProvider",
      )}
      open={providerModalOpen}
      onCancel={() => setProviderModalOpen(false)}
      width={640}
      footer={
        <div className="flex items-center justify-end gap-1.5">
          <Button onClick={() => setProviderModalOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            type="primary"
            loading={saving}
            onClick={() => void handleSaveProvider()}
          >
            {t("common.save")}
          </Button>
        </div>
      }
    >
      <Form form={form} layout="vertical" requiredMark={false}>
        {providerModalMode === "create" && (
          <Form.Item
            name="provider"
            label={t("mediaGeneration.providerType")}
            rules={[{ required: true }]}
          >
            <Select
              options={presets.map((preset) => ({
                value: preset.provider,
                label: preset.display_name,
              }))}
              onChange={handleProviderTypeChange}
            />
          </Form.Item>
        )}

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: "0 16px",
          }}
        >
          <Form.Item label={t("mediaGeneration.instanceId")}>
            <Input value={editingProvider?.id} disabled />
          </Form.Item>
          <Form.Item
            name="display_name"
            label={t("mediaGeneration.displayName")}
            rules={[{ required: true, whitespace: true }]}
          >
            <Input />
          </Form.Item>
        </div>

        <Form.Item
          name="base_url"
          label={t("mediaGeneration.baseUrl")}
          rules={[{ required: true, type: "url" }]}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="api_key"
          label={t("mediaGeneration.apiKey")}
          extra={
            editingProvider?.api_key_set ? (
              <Text type="secondary">
                <CheckCircle2 size={12} style={{ marginRight: 4 }} />
                {t("mediaGeneration.apiKeySet")}
              </Text>
            ) : null
          }
          rules={[
            {
              validator: async (_, value: string) => {
                if (editingProvider?.api_key_set || value?.trim()) return;
                throw new Error(t("mediaGeneration.apiKeyRequired"));
              },
            },
          ]}
        >
          <Input.Password
            autoComplete="new-password"
            placeholder={
              editingProvider?.api_key_set
                ? t("mediaGeneration.apiKeyKeepPlaceholder")
                : t("mediaGeneration.apiKeyPlaceholder")
            }
          />
        </Form.Item>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
            gap: 16,
          }}
        >
          <Card size="small">
            <Space style={{ width: "100%", justifyContent: "space-between" }}>
              <Text strong>{t("mediaGeneration.enableImage")}</Text>
              <Form.Item name="image_enabled" valuePropName="checked" noStyle>
                <Switch size="small" />
              </Form.Item>
            </Space>
            {modalImageEnabled && (
              <Form.Item
                name="image_model"
                label={
                  <span>
                    {t("mediaGeneration.imageModel")}{" "}
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      ({modalImageModels.length})
                    </Text>
                  </span>
                }
                style={{ marginTop: 12, marginBottom: 0 }}
                rules={[{ required: true, whitespace: true }]}
              >
                <ModelSelector
                  models={modalImageModels}
                  placeholder={t("mediaGeneration.customModelPlaceholder")}
                  customOptionLabel={(model) =>
                    t("mediaGeneration.useCustomModel", { model })
                  }
                />
              </Form.Item>
            )}
          </Card>

          <Card size="small">
            <Space style={{ width: "100%", justifyContent: "space-between" }}>
              <Text strong>{t("mediaGeneration.enableVideo")}</Text>
              <Form.Item name="video_enabled" valuePropName="checked" noStyle>
                <Switch size="small" />
              </Form.Item>
            </Space>
            {modalVideoEnabled && (
              <Form.Item
                name="video_model"
                label={
                  <span>
                    {t("mediaGeneration.videoModel")}{" "}
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      ({modalVideoModels.length})
                    </Text>
                  </span>
                }
                style={{ marginTop: 12, marginBottom: 0 }}
                rules={[{ required: true, whitespace: true }]}
              >
                <ModelSelector
                  models={modalVideoModels}
                  placeholder={t("mediaGeneration.customModelPlaceholder")}
                  customOptionLabel={(model) =>
                    t("mediaGeneration.useCustomModel", { model })
                  }
                />
              </Form.Item>
            )}
          </Card>

          {modalSupportsThreeD && (
            <Card size="small">
              <Space style={{ width: "100%", justifyContent: "space-between" }}>
                <Text strong>{t("mediaGeneration.enableThreeD")}</Text>
                <Form.Item
                  name="three_d_enabled"
                  valuePropName="checked"
                  noStyle
                >
                  <Switch size="small" />
                </Form.Item>
              </Space>
              {modalThreeDEnabled && (
                <Form.Item
                  name="three_d_model"
                  label={
                    <span>
                      {t("mediaGeneration.threeDModel")}{" "}
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        ({modalThreeDModels.length})
                      </Text>
                    </span>
                  }
                  style={{ marginTop: 12, marginBottom: 0 }}
                  rules={[{ required: true, whitespace: true }]}
                >
                  <ModelSelector
                    models={modalThreeDModels}
                    placeholder={t("mediaGeneration.customModelPlaceholder")}
                    customOptionLabel={(model) =>
                      t("mediaGeneration.useCustomModel", { model })
                    }
                  />
                </Form.Item>
              )}
            </Card>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          <Button
            icon={<RefreshCw size={14} />}
            loading={fetchingModels}
            disabled={!modalHasKey}
            onClick={() => void handleFetchModels()}
          >
            {t("mediaGeneration.fetchModels")}
          </Button>
          <Button
            icon={<Zap size={14} />}
            loading={
              editingProvider != null &&
              testing === `${editingProvider.id}:credentials`
            }
            disabled={!modalHasKey}
            onClick={() => void handleModalTest("credentials")}
          >
            {t("mediaGeneration.testCredentials")}
          </Button>
          {modalImageEnabled && (
            <Button
              loading={
                editingProvider != null &&
                testing === `${editingProvider.id}:image`
              }
              disabled={!modalHasKey}
              onClick={() => void handleModalTest("image")}
            >
              {t("mediaGeneration.testImageModel")}
            </Button>
          )}
          {modalVideoEnabled && (
            <Button
              loading={
                editingProvider != null &&
                testing === `${editingProvider.id}:video`
              }
              disabled={!modalHasKey}
              onClick={() => void handleModalTest("video")}
            >
              {t("mediaGeneration.testVideoModel")}
            </Button>
          )}
          {modalSupportsThreeD && modalThreeDEnabled && (
            <Button
              loading={
                editingProvider != null &&
                testing === `${editingProvider.id}:3d`
              }
              disabled={!modalHasKey}
              onClick={() => void handleModalTest("3d")}
            >
              {t("mediaGeneration.testThreeDModel")}
            </Button>
          )}
        </div>

        <Alert
          type="warning"
          showIcon
          style={{ marginTop: 16 }}
          message={t("mediaGeneration.modelTestBillingHint")}
        />
      </Form>
    </Modal>
  );
}
