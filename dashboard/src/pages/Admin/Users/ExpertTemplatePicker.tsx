import { useEffect, useMemo, useRef, useState } from "react";
import { Input, Spin, Tag, type FormInstance } from "antd";
import { Check, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "../../../api/request";
import { publishedExpertsApi } from "../../../api/modules/publishedExperts";
import { ExpertIcon } from "../../Experts/components/iconForName";
import styles from "./index.module.less";

export const DEFAULT_EXPERT_TEMPLATE_ID = "general-assistant";
export const PUBLISHED_EXPERT_PREFIX = "published:";

export interface ExpertTemplateOption {
  id: string;
  label: string;
  description?: string;
  icon_url?: string | null;
  icon_name?: string | null;
  isPublished?: boolean;
}

interface HubExpertsResponse {
  items?: Array<{
    slug: string;
    label?: { zh?: string; en?: string };
    description?: { zh?: string; en?: string };
    icon_url?: string | null;
    icon_name?: string | null;
  }>;
}

export function defaultExpertTemplateId(
  options: ExpertTemplateOption[],
): string {
  if (options.some((item) => item.id === DEFAULT_EXPERT_TEMPLATE_ID)) {
    return DEFAULT_EXPERT_TEMPLATE_ID;
  }
  return options[0]?.id ?? DEFAULT_EXPERT_TEMPLATE_ID;
}

export function useExpertTemplates(
  open: boolean,
  form: FormInstance,
): { options: ExpertTemplateOption[]; loading: boolean } {
  const { i18n } = useTranslation();
  const [options, setOptions] = useState<ExpertTemplateOption[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const lang = i18n.language.startsWith("zh") ? "zh" : "en";

    void Promise.allSettled([
      request<HubExpertsResponse>("/experts/hub"),
      publishedExpertsApi.list(),
    ])
      .then(([hubRes, publishedRes]) => {
        if (cancelled) return;
        const hubRows =
          hubRes.status === "fulfilled" && Array.isArray(hubRes.value.items)
            ? hubRes.value.items
            : [];
        const publishedRows =
          publishedRes.status === "fulfilled" &&
          Array.isArray(publishedRes.value)
            ? publishedRes.value
            : [];

        const hubOptions: ExpertTemplateOption[] = hubRows.map((row) => ({
          id: row.slug,
          label: row.label?.[lang] || row.label?.en || row.slug,
          description:
            row.description?.[lang] || row.description?.en || undefined,
          icon_url: row.icon_url,
          icon_name: row.icon_name,
        }));
        const publishedOptions: ExpertTemplateOption[] = publishedRows.map(
          (row) => ({
            id: `${PUBLISHED_EXPERT_PREFIX}${row.id}`,
            label: row.name || row.slug,
            description: row.description || undefined,
            icon_url: row.icon_url,
            icon_name: row.icon_name,
            isPublished: true,
          }),
        );

        // Place user-published templates right after the default general-assistant
        // so admins see custom published templates without scrolling past dozens of hub entries.
        const defaultHub = hubOptions.filter(
          (item) => item.id === DEFAULT_EXPERT_TEMPLATE_ID,
        );
        const otherHub = hubOptions.filter(
          (item) => item.id !== DEFAULT_EXPERT_TEMPLATE_ID,
        );
        const merged = [...defaultHub, ...publishedOptions, ...otherHub];

        setOptions(merged);
        const ids = new Set(merged.map((item) => item.id));
        const current = form.getFieldValue("expert_template_id");
        if (typeof current !== "string" || !ids.has(current)) {
          form.setFieldValue(
            "expert_template_id",
            merged.length > 0 ? defaultExpertTemplateId(merged) : undefined,
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, form, i18n.language]);

  return { options, loading };
}

export function ExpertTemplatePicker({
  value,
  onChange,
  options,
  loading = false,
}: {
  value?: string;
  onChange?: (id: string) => void;
  options: ExpertTemplateOption[];
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);
  const needle = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!needle) return options;
    return options.filter((item) =>
      `${item.label} ${item.description ?? ""}`.toLowerCase().includes(needle),
    );
  }, [needle, options]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !value || scrolledFor.current === value) return;
    const selected = list.querySelector<HTMLElement>("[aria-selected='true']");
    if (!selected) return;
    const listRect = list.getBoundingClientRect();
    const itemRect = selected.getBoundingClientRect();
    if (itemRect.top < listRect.top) {
      list.scrollTop -= listRect.top - itemRect.top;
    } else if (itemRect.bottom > listRect.bottom) {
      list.scrollTop += itemRect.bottom - listRect.bottom;
    }
    scrolledFor.current = value;
  }, [value, visible]);

  return (
    <div className={styles.expertTemplatePicker}>
      <Input
        allowClear
        value={query}
        prefix={<Search size={14} />}
        placeholder={t("experts.searchPlaceholder")}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div
        ref={listRef}
        className={styles.expertTemplateList}
        role="listbox"
        aria-label={t("adminUsers.expertTemplate")}
      >
        {loading && options.length === 0 ? (
          <div className={styles.expertTemplateEmpty}>
            <Spin size="small" />
          </div>
        ) : visible.length === 0 ? (
          <div className={styles.expertTemplateEmpty}>
            {t("experts.searchEmpty")}
          </div>
        ) : (
          visible.map((item) => {
            const selected = item.id === value;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={
                  selected
                    ? `${styles.expertTemplateRow} ${styles.expertTemplateRowSelected}`
                    : styles.expertTemplateRow
                }
                onClick={() => onChange?.(item.id)}
              >
                <span className={styles.expertTemplateAvatar}>
                  <ExpertIcon
                    iconUrl={item.icon_url}
                    iconName={item.icon_name}
                    size={40}
                  />
                </span>
                <span className={styles.expertTemplateMeta}>
                  <span className={styles.expertTemplateName}>
                    {item.label}
                    {item.isPublished ? (
                      <Tag
                        style={{
                          marginLeft: 6,
                          fontSize: 11,
                          lineHeight: "16px",
                        }}
                      >
                        {t("adminUsers.expertTemplateUserPublished")}
                      </Tag>
                    ) : null}
                  </span>
                  {item.description ? (
                    <span className={styles.expertTemplateDesc}>
                      {item.description}
                    </span>
                  ) : null}
                </span>
                {selected ? (
                  <Check
                    size={16}
                    strokeWidth={2.5}
                    className={styles.expertTemplateCheck}
                    aria-hidden
                  />
                ) : null}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
