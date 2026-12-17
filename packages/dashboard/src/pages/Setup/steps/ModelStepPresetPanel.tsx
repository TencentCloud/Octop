import {
  Button,
  Checkbox,
  Divider,
  Form,
  Input,
  Modal,
  Space,
  Tag,
  Typography,
} from "@/ui";
import { Plus, Trash2 } from "lucide-react";
import { cn } from "@octop/ui";
import { customProviderLogo, getProviderLogo } from "../../../assets/providers";
import { interactiveDivProps } from "@/utils/a11y";
import {
  presetLogoId,
  presetVariantLabel,
} from "../../Settings/Models/presetUtils";
import type { ProviderPreset as AdminProviderPreset } from "../../Settings/Models/useProviders";
import type { PresetFormValues, ProviderPreset } from "./modelStepTypes";
import {
  DELETE_FAB_CLASS,
  handleAddPresetModel,
  renderAddModelForm,
  renderModelTileBody,
  type ModelStepView,
} from "./ModelStepPanels";

const { Text } = Typography;

const PRESET_CARD_CLASS =
  "flex items-center gap-3 px-4 py-3.5 border border-border rounded-md cursor-pointer text-left bg-card transition-[border-color,background] duration-150 ease-in-out hover:border-[color-mix(in_srgb,var(--foreground)_25%,var(--border))] hover:bg-accent hover:shadow-none";
const PRESET_CARD_ACTIVE_CLASS =
  "border-primary bg-[color-mix(in_srgb,var(--primary)_6%,var(--card))] shadow-[0_0_0_1px_var(--primary)]";

export function renderPresetPanel(view: ModelStepView) {
  const {
    t,
    addingPresetModel,
    apiKeySectionRef,
    applyPreset,
    extraPresetModels,
    handleDeselectAll,
    handleSelectAll,
    handleSelectedModelsChange,
    isOllama,
    modelForm,
    morePresetCount,
    preset,
    presetForm,
    resetTest,
    selectedModelIds,
    selectedPresetId,
    setAddingPresetModel,
    setExtraPresetModels,
    setSelectedModelIds,
    setShowAllPresets,
    setVariantGroup,
    showAllPresets,
    variantGroup,
    visibleDisplayItems,
  } = view;

  if (!preset) return null;

  const allExtraModels = extraPresetModels;

  return (
    <>
      <Form<PresetFormValues>
        form={presetForm}
        layout="vertical"
        requiredMark={false}
        onValuesChange={resetTest}
        initialValues={{
          name: preset.name,
          base_url: preset.base_url,
          selectedModels: preset.models.map((m) => m.id),
        }}
      >
        <div className="mt-0 mb-2.5 text-xs font-semibold tracking-[0.02em] text-muted-foreground uppercase">
          {t("wizard.model.choosePreset")}
        </div>
        <Text
          type="secondary"
          style={{ fontSize: 12, display: "block", marginBottom: 10 }}
        >
          {t("wizard.model.choosePresetHint")}
        </Text>

        <div className="mb-4 grid grid-cols-2 gap-3">
          {visibleDisplayItems.map((item) => {
            if (item.kind === "group") {
              const { group } = item;
              const logoId = presetLogoId(group.presets[0]);
              const logo = getProviderLogo(logoId) ?? customProviderLogo;
              const active = group.presets.some(
                (p) => p.id === selectedPresetId,
              );
              const modelCount = Math.max(
                ...group.presets.map((p) => p.models.length),
              );
              return (
                <div
                  key={`group-${group.groupKey}`}
                  className={cn(
                    PRESET_CARD_CLASS,
                    active && PRESET_CARD_ACTIVE_CLASS,
                  )}
                  {...interactiveDivProps(() => setVariantGroup(group))}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setVariantGroup(group);
                    }
                  }}
                >
                  {logo && (
                    <img
                      src={logo}
                      alt={group.groupName}
                      className="size-9 shrink-0 rounded-lg object-contain"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm leading-[1.3] font-semibold text-foreground">
                      {group.groupName}
                    </div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {t("models.modelsCount", { count: modelCount })}
                      {" · "}
                      {t("wizard.model.siteCount", {
                        count: group.presets.length,
                      })}
                    </div>
                  </div>
                </div>
              );
            }

            const p = item.preset;
            const logo =
              getProviderLogo(presetLogoId(p as AdminProviderPreset)) ??
              customProviderLogo;
            const active = p.id === selectedPresetId;
            return (
              <div
                key={p.id}
                className={cn(
                  PRESET_CARD_CLASS,
                  active && PRESET_CARD_ACTIVE_CLASS,
                )}
                {...interactiveDivProps(() => applyPreset(p))}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") applyPreset(p);
                }}
              >
                {logo && (
                  <img
                    src={logo}
                    alt={p.name}
                    className="size-9 shrink-0 rounded-lg object-contain"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-sm leading-[1.3] font-semibold text-foreground">
                    {p.name}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {t("models.modelsCount", { count: p.models.length })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {morePresetCount > 0 && (
          <Button
            type="link"
            size="small"
            className="mt-2 mb-1 block w-full text-xs"
            onClick={() => setShowAllPresets((v) => !v)}
          >
            {showAllPresets
              ? t("wizard.model.hideMorePresets")
              : t("wizard.model.showMorePresets", {
                  count: morePresetCount,
                })}
          </Button>
        )}

        <Modal
          title={
            variantGroup
              ? t("models.selectVariant", { name: variantGroup.groupName })
              : undefined
          }
          open={!!variantGroup}
          footer={null}
          onCancel={() => setVariantGroup(null)}
          destroyOnHidden
        >
          {variantGroup && (
            <div className="flex flex-col gap-2">
              {variantGroup.presets.map((p) => (
                <div
                  key={p.id}
                  className="flex cursor-pointer flex-col gap-1 rounded-md border border-border px-3.5 py-3 transition-[border-color,background] duration-150 ease-in-out hover:border-primary hover:bg-primary/10"
                  {...interactiveDivProps(() => {
                    applyPreset(p as ProviderPreset);
                    setVariantGroup(null);
                  })}
                >
                  <span className="text-sm font-semibold text-foreground">
                    {presetVariantLabel(p)}
                  </span>
                  <span className="text-xs break-all text-muted-foreground">
                    {p.base_url}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Modal>

        <Divider style={{ margin: "12px 0 16px" }} />

        <Form.Item
          name="name"
          label={t("wizard.model.providerName")}
          rules={[
            {
              required: true,
              message: t("wizard.model.providerNameRequired"),
            },
          ]}
        >
          <Input placeholder={preset.name} />
        </Form.Item>

        <Form.Item label={t("models.kindLabel")}>
          <Tag color="blue">{preset.protocol}</Tag>
        </Form.Item>

        <div ref={apiKeySectionRef}>
          <Form.Item
            name="api_key"
            label="API Key"
            rules={
              isOllama
                ? []
                : [{ required: true, message: t("models.pleaseEnterApiKey") }]
            }
            extra={isOllama ? t("models.apiKeyExtraOptional") : undefined}
            getValueFromEvent={(e) =>
              typeof e === "string" ? e : String(e?.target?.value ?? "")
            }
          >
            <Input.Password
              placeholder={
                preset.api_key_prefix
                  ? `${preset.api_key_prefix}...`
                  : t("models.apiKeyExtraOptional")
              }
              autoComplete="new-password"
            />
          </Form.Item>
        </div>

        <Form.Item name="base_url" label="Base URL">
          <Input placeholder={preset.base_url} />
        </Form.Item>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <Text strong style={{ fontSize: 13 }}>
            {t("models.initialModelsLabel")}
          </Text>
          <Space size={4}>
            <Button type="link" size="small" onClick={handleSelectAll}>
              {t("models.selectAllModels")}
            </Button>
            <Button type="link" size="small" onClick={handleDeselectAll}>
              {t("models.deselectAllModels")}
            </Button>
          </Space>
        </div>

        <Text
          type="secondary"
          style={{ fontSize: 12, display: "block", marginBottom: 8 }}
        >
          {t("models.initialModelsHint")}
        </Text>

        <div style={{ marginBottom: 12 }}>
          <Checkbox.Group
            value={selectedModelIds}
            onChange={handleSelectedModelsChange}
          >
            {preset.models.map((m) => (
              <Checkbox key={m.id} value={m.id}>
                {renderModelTileBody(view, m)}
              </Checkbox>
            ))}
            {allExtraModels.map((m) => (
              <div key={m.id} className="relative min-h-28">
                <Checkbox value={m.id} className="size-full">
                  {renderModelTileBody(view, m, true)}
                </Checkbox>
                <Button
                  type="text"
                  size="small"
                  danger
                  className={DELETE_FAB_CLASS}
                  icon={<Trash2 size={14} />}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    resetTest();
                    setExtraPresetModels((prev) =>
                      prev.filter((x) => x.id !== m.id),
                    );
                    const nextSelected = selectedModelIds.filter(
                      (mid) => mid !== m.id,
                    );
                    setSelectedModelIds(nextSelected);
                    presetForm.setFieldsValue({
                      selectedModels: nextSelected,
                    });
                  }}
                />
              </div>
            ))}
            {preset.models.length === 0 && allExtraModels.length === 0 && (
              <div className="col-span-full px-4 py-7 text-center text-[13px] text-muted-foreground">
                {t("models.noModels")}
              </div>
            )}
          </Checkbox.Group>
        </div>

        <Button
          type="dashed"
          block
          icon={<Plus size={14} />}
          onClick={() => setAddingPresetModel(true)}
          style={{ display: addingPresetModel ? "none" : undefined }}
        >
          {t("models.addModel")}
        </Button>
      </Form>
      {addingPresetModel &&
        renderAddModelForm(
          view,
          () => void handleAddPresetModel(view),
          () => {
            setAddingPresetModel(false);
            modelForm.resetFields();
          },
        )}
    </>
  );
}
