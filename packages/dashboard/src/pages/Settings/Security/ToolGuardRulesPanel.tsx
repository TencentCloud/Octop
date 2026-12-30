import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Collapse,
  Popconfirm,
  Spin,
  Table,
  Tag,
  Typography,
  type ColumnsType,
} from "@octop/ui";
import { message } from "@/utils/message";

import { useTranslation } from "react-i18next";
import { securityApi, type ToolGuardRule } from "@/api/modules/security";

const { Text, Paragraph } = Typography;

const SEVERITY_COLOR: Record<string, string> = {
  CRITICAL: "red",
  HIGH: "orange",
  MEDIUM: "gold",
  LOW: "blue",
  INFO: "default",
};

export default function ToolGuardRulesPanel() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [rules, setRules] = useState<ToolGuardRule[]>([]);
  const [rulesPath, setRulesPath] = useState("");
  const [yamlDraft, setYamlDraft] = useState("");
  const [yamlDirty, setYamlDirty] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [catalog, raw] = await Promise.all([
        securityApi.getToolGuardRules(),
        securityApi.getToolGuardRulesRaw(),
      ]);
      setRules(catalog.rules);
      setRulesPath(catalog.path);
      setYamlDraft(raw.content);
      setYamlDirty(false);
    } catch (err) {
      console.error(err);
      message.error(t("security.toolGuardLoadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveYaml = async () => {
    setSaving(true);
    try {
      const saved = await securityApi.saveToolGuardRulesRaw(yamlDraft);
      message.success(
        t("security.toolGuardRulesSaved", { count: saved.rule_count }),
      );
      setYamlDirty(false);
      await loadAll();
    } catch (err: unknown) {
      let detail: string | null = null;
      if (err instanceof Error) {
        const jsonStart = err.message.indexOf("{");
        if (jsonStart >= 0) {
          try {
            const body = JSON.parse(err.message.slice(jsonStart)) as {
              detail?: { errors?: string[] };
            };
            if (body.detail?.errors?.length) {
              detail = body.detail.errors.join("\n");
            }
          } catch {
            /* ignore */
          }
        }
      }
      message.error(detail || t("security.toolGuardRulesSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setResetting(true);
    try {
      const raw = await securityApi.resetToolGuardRules();
      setYamlDraft(raw.content);
      setYamlDirty(false);
      message.success(t("security.toolGuardRulesReset"));
      await loadAll();
    } catch (err) {
      console.error(err);
      message.error(t("security.toolGuardRulesResetFailed"));
    } finally {
      setResetting(false);
    }
  };

  const columns: ColumnsType<ToolGuardRule> = useMemo(
    () => [
      {
        title: t("security.toolGuardColSeverity"),
        dataIndex: "severity",
        width: 96,
        render: (severity: string) => (
          <Tag color={SEVERITY_COLOR[severity] ?? "default"}>{severity}</Tag>
        ),
      },
      {
        title: t("security.toolGuardColDescription"),
        dataIndex: "description",
        render: (text: string, row) => (
          <div className="flex min-w-0 flex-col gap-1 whitespace-normal">
            <span className="text-[13px] leading-5 font-medium wrap-break-word text-foreground">
              {text || row.id}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] leading-4 text-muted-foreground">
                {row.id}
              </span>
              {row.tools.length > 0 ? (
                row.tools.map((name: string) => (
                  <Tag key={name} className="m-0! text-[11px]! leading-4!">
                    {name}
                  </Tag>
                ))
              ) : (
                <Tag className="m-0! text-[11px]! leading-4!">*</Tag>
              )}
            </div>
          </div>
        ),
      },
      {
        title: t("security.toolGuardColPatterns"),
        dataIndex: "patterns",
        width: 170,
        render: (patterns: string[]) => (
          <Text code className="text-[11px] leading-4 break-all">
            {patterns[0] ?? "—"}
            {patterns.length > 1 ? ` (+${patterns.length - 1})` : ""}
          </Text>
        ),
      },
    ],
    [t],
  );

  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Spin />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden max-md:block max-md:overflow-visible">
      <Alert
        className="shrink-0"
        type="info"
        showIcon
        message={t("security.toolGuardRulesTitle", { count: rules.length })}
        description={
          <Paragraph className="mb-0! whitespace-pre-line">
            {t("security.toolGuardRulesMaintain", { path: rulesPath })}
          </Paragraph>
        }
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 overflow-hidden max-md:block max-md:overflow-visible min-[1120px]:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.75fr)]">
        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden max-md:mb-3 max-md:block **:data-[slot=table-container]:min-h-0 **:data-[slot=table-container]:flex-1 **:data-[slot=table-container]:overflow-y-auto">
          <Table
            rootClassName="flex min-h-0 flex-1 flex-col overflow-hidden"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
            size="small"
            sticky
            rowKey="id"
            pagination={{
              defaultPageSize: 10,
              size: "small",
              showSizeChanger: true,
              hideOnSinglePage: rules.length <= 10,
            }}
            columns={columns}
            dataSource={rules}
            scroll={{ x: 520 }}
            expandable={{
              expandedRowRender: (row) => (
                <div className="max-w-240">
                  {row.remediation ? (
                    <Paragraph>
                      <Text strong>{t("security.toolGuardRemediation")}: </Text>
                      {row.remediation}
                    </Paragraph>
                  ) : null}
                  <Collapse
                    size="small"
                    items={[
                      {
                        key: "patterns",
                        label: t("security.toolGuardAllPatterns", {
                          count: row.patterns.length,
                        }),
                        children: (
                          <ul className="m-0 pl-4.5">
                            {row.patterns.map((pat) => (
                              <li key={pat}>
                                <Text code>{pat}</Text>
                              </li>
                            ))}
                          </ul>
                        ),
                      },
                    ]}
                  />
                </div>
              ),
            }}
          />
        </div>

        <div className="flex min-h-0 min-w-0 flex-col gap-2.5 overflow-hidden rounded-[12px] border border-border bg-muted/35 p-3.5 max-md:h-105">
          <div className="flex shrink-0 items-center justify-between gap-2.5">
            <Text strong className="text-[13px]">
              {t("security.toolGuardYamlEditor")}
            </Text>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="small"
                type="primary"
                loading={saving}
                disabled={!yamlDirty}
                onClick={() => void handleSaveYaml()}
              >
                {t("security.toolGuardSaveRules")}
              </Button>
              <Popconfirm
                title={t("security.toolGuardResetConfirm")}
                onConfirm={() => void handleReset()}
              >
                <Button size="small" loading={resetting}>
                  {t("security.toolGuardResetRules")}
                </Button>
              </Popconfirm>
            </div>
          </div>
          <textarea
            className="min-h-0 w-full flex-1 resize-none overflow-auto rounded-[8px] border border-input bg-background px-3 py-2 font-mono text-xs leading-[1.55] text-foreground shadow-(--shadow-surface) transition-[color,border-color,box-shadow] duration-150 outline-none focus-visible:border-border-focus-ring focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--color-border-focus-ring)_18%,transparent)]"
            style={{ fieldSizing: "fixed" }}
            value={yamlDraft}
            onChange={(e) => {
              setYamlDraft(e.target.value);
              setYamlDirty(true);
            }}
            spellCheck={false}
          />
        </div>
      </div>
    </div>
  );
}
