import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Form, Input, Select } from "@octop/ui";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { request } from "@/api/request";

interface CubeTemplateRow {
  template_id: string;
  name: string;
  status: string;
  image_info: string;
}

interface CubeTemplatesResult {
  ok: boolean;
  detail?: string;
  templates: CubeTemplateRow[];
}

function templateReady(status: string): boolean {
  const value = status.trim().toUpperCase();
  return value === "" || value === "READY";
}

function optionLabel(row: CubeTemplateRow): string {
  const title = row.name ? `${row.name} (${row.template_id})` : row.template_id;
  if (templateReady(row.status)) return title;
  return `${title} · ${row.status}`;
}

export function CubeTemplateSelect({
  isEdit,
  backendId,
  value,
  onChange,
}: {
  isEdit: boolean;
  backendId?: number;
  value?: string;
  onChange?: (value: string) => void;
}) {
  const { t } = useTranslation();
  const form = Form.useFormInstance();
  const endpoint = Form.useWatch("endpoint", form) as string | undefined;
  const secretKey = Form.useWatch("secret_key", form) as string | undefined;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [detail, setDetail] = useState("");
  const [templates, setTemplates] = useState<CubeTemplateRow[]>([]);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const load = useCallback(async () => {
    const apiUrl = endpoint?.trim() || undefined;
    const apiKey = secretKey?.trim() || undefined;
    setLoading(true);
    try {
      const result = await request<CubeTemplatesResult>(
        "/admin/storage-backends/cube-templates",
        {
          method: "POST",
          body: JSON.stringify({
            api_url: apiUrl,
            api_key: apiKey,
            backend_id: backendId,
          }),
        },
      );
      if (!result.ok) {
        let failDetail = t("storage.cubesandboxTemplateLoadFailed");
        if (result.detail) failDetail = result.detail;
        setFailed(true);
        setDetail(failDetail);
        setTemplates([]);
      } else {
        let rows = result.templates;
        if (!rows) rows = [];
        setFailed(false);
        setDetail("");
        setTemplates(rows);
        const ready = rows.filter((row) => templateReady(row.status));
        const bucketValue = form.getFieldValue("bucket");
        let current = "";
        if (bucketValue) current = String(bucketValue).trim();
        if (!isEdit) {
          if (!current) {
            if (ready.length === 1) {
              const pick = onChangeRef.current;
              if (pick) pick(ready[0].template_id);
            }
          }
        }
      }
    } catch (err) {
      let failDetail = t("storage.cubesandboxTemplateLoadFailed");
      if (err instanceof Error) failDetail = err.message;
      setFailed(true);
      setDetail(failDetail);
      setTemplates([]);
    }
    setLoading(false);
  }, [backendId, endpoint, form, isEdit, secretKey, t]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void load();
    }, 400);
    return () => window.clearTimeout(handle);
  }, [load]);

  const options = useMemo(() => {
    const rows = templates.map((row) => ({
      value: row.template_id,
      label: optionLabel(row),
      disabled: !templateReady(row.status),
    }));
    const current = value?.trim();
    if (current && !rows.some((row) => row.value === current)) {
      rows.unshift({ value: current, label: current, disabled: false });
    }
    return rows;
  }, [templates, value]);

  const refreshButton = (
    <Button
      className="shrink-0"
      icon={<RefreshCw size={14} />}
      loading={loading}
      onClick={() => void load()}
    >
      {t("storage.cubesandboxTemplateRefresh")}
    </Button>
  );

  if (failed) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex w-full items-center gap-2">
          <Input
            className="min-w-0 flex-1"
            value={value}
            onChange={(event) => onChange?.(event.target.value)}
            placeholder="tpl-…"
          />
          {refreshButton}
        </div>
        {detail ? (
          <div className="text-xs text-muted-foreground">{detail}</div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex w-full items-center gap-2">
        <Select
          className="min-w-0 flex-1"
          style={{ width: "100%" }}
          value={value || undefined}
          onChange={(next: string) => onChange?.(next ?? "")}
          options={options}
          loading={loading}
          showSearch
          allowClear
          placeholder={t("storage.cubesandboxTemplatePlaceholder")}
          notFoundContent={
            loading
              ? t("storage.cubesandboxTemplateLoading")
              : t("storage.cubesandboxTemplateEmpty")
          }
        />
        {refreshButton}
      </div>
      {detail ? (
        <div className="text-xs text-muted-foreground">{detail}</div>
      ) : null}
    </div>
  );
}
