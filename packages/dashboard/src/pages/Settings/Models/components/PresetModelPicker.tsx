/**
 * Card-grid picker for preset initial models (name, hint, context, modalities).
 */
import { Button, Checkbox, Space, Typography } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { enrichWizardModel } from "../wizardModelMeta";
import type { ProviderPresetModel } from "../useProviders";
import { ModelMetaTags } from "../modelMeta";

const { Text } = Typography;

interface PresetModelPickerProps {
  models: ProviderPresetModel[];
  value?: string[];
  onChange?: (ids: string[]) => void;
}

function ModelTileBody({ model }: { model: ProviderPresetModel }) {
  const { t } = useTranslation();
  const meta = enrichWizardModel(model, t);

  return (
    <div className="flex w-full min-w-0 flex-col gap-1">
      <span className="text-[13px] leading-[1.35] font-semibold wrap-break-word text-foreground">
        {model.name}
      </span>
      {model.name !== model.id && (
        <span className="font-mono text-[11px] leading-[1.3] break-all text-muted-foreground">
          {model.id}
        </span>
      )}
      <span className="line-clamp-2 min-h-[2.8em] text-[11px] leading-[1.4] text-muted-foreground">
        {meta.description}
      </span>
      <ModelMetaTags
        includeText
        input={meta.input}
        reasoning={meta.reasoning}
        context_window={meta.context_window}
        max_tokens={meta.max_tokens}
      />
    </div>
  );
}

export function PresetModelPicker({
  models,
  value = [],
  onChange,
}: PresetModelPickerProps) {
  const { t } = useTranslation();

  const handleSelectAll = () => {
    onChange?.(models.map((m) => m.id));
  };

  const handleDeselectAll = () => {
    onChange?.([]);
  };

  if (models.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-input px-4 py-6 text-center text-[13px] text-muted-foreground">
        {t("models.noModels")}
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="mb-2.5 flex items-start justify-between gap-3">
        <Text type="secondary" style={{ fontSize: 12 }}>
          {t("models.initialModelsHint")}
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

      <Checkbox.Group
        className="grid max-h-80 w-full grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2.5 overflow-y-auto p-0.5"
        value={value}
        onChange={(ids) => onChange?.(ids as string[])}
      >
        {models.map((m) => (
          <Checkbox key={m.id} value={m.id}>
            <ModelTileBody model={m} />
          </Checkbox>
        ))}
      </Checkbox.Group>
    </div>
  );
}
