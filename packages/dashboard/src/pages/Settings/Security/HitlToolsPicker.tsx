import { useMemo } from "react";
import { Button, Checkbox, Space, Typography } from "@/ui";
import { useTranslation } from "react-i18next";
import type { HitlToolCatalogItem } from "../../../api/modules/security";

const TILE_CLASS =
  "!m-0 min-w-0 !items-start overflow-hidden rounded-md border border-border bg-muted px-3 py-2.5 transition-colors duration-150 hover:border-border [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1 [&>span:last-child]:overflow-hidden";

const { Text } = Typography;

function localizedLabel(item: HitlToolCatalogItem, locale: string): string {
  return locale.startsWith("zh") ? item.label_zh : item.label_en;
}

interface HitlToolsPickerProps {
  catalog: HitlToolCatalogItem[];
  defaultTools?: string[];
  value?: string[];
  onChange?: (tools: string[]) => void;
  disabled?: boolean;
}

export default function HitlToolsPicker({
  catalog,
  defaultTools = [],
  value = [],
  onChange,
  disabled,
}: HitlToolsPickerProps) {
  const { t, i18n } = useTranslation();

  const options = useMemo(() => {
    const known = new Set(catalog.map((item) => item.name));
    const extras = value.filter((name) => !known.has(name));
    return [
      ...catalog,
      ...extras.map((name) => ({
        name,
        label_zh: name,
        label_en: name,
      })),
    ];
  }, [catalog, value]);

  const handleSelectAll = () => {
    onChange?.(options.map((item) => item.name));
  };

  const handleDeselectAll = () => {
    onChange?.([]);
  };

  const handleSelectDefaults = () => {
    const known = new Set(options.map((item) => item.name));
    onChange?.(defaultTools.filter((name) => known.has(name)));
  };

  if (options.length === 0) {
    return <Text type="secondary">{t("security.hitlToolsEmpty")}</Text>;
  }

  return (
    <div className="flex w-full flex-col gap-2.5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <Text
          type="secondary"
          className="min-w-[220px] flex-1 text-xs leading-[1.5]"
        >
          {t("security.hitlToolsPickerHint")}
        </Text>
        <Space size={4} wrap>
          <Button
            type="link"
            size="small"
            disabled={disabled}
            onClick={handleSelectDefaults}
          >
            {t("security.hitlToolsSelectDefaults")}
          </Button>
          <Button
            type="link"
            size="small"
            disabled={disabled}
            onClick={handleSelectAll}
          >
            {t("security.hitlToolsSelectAll")}
          </Button>
          <Button
            type="link"
            size="small"
            disabled={disabled}
            onClick={handleDeselectAll}
          >
            {t("security.hitlToolsDeselectAll")}
          </Button>
        </Space>
      </div>
      <Checkbox.Group
        className="grid w-full grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2"
        value={value}
        disabled={disabled}
        onChange={(names) => onChange?.(names as string[])}
      >
        {options.map((item) => (
          <Checkbox key={item.name} value={item.name} className={TILE_CLASS}>
            <span className="block truncate text-[13px] leading-[1.45] text-foreground">
              {localizedLabel(item, i18n.language)}
            </span>
            <span className="mt-0.5 block max-w-full truncate font-mono text-[11px] leading-[1.35] text-muted-foreground">
              {item.name}
            </span>
          </Checkbox>
        ))}
      </Checkbox.Group>
    </div>
  );
}
