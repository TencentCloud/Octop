/**
 * Audit log panel — filters + table/list for GET /api/admin/audit-log.
 * Used as the last tab on Admin → Security.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useCallback,
} from "react";
import {
  Table,
  Button,
  Select,
  Space,
  Tooltip,
  Typography,
  DatePicker,
  Form,
  Tag,
} from "@octop/ui";
import { message } from "@/utils/message";

import { RefreshCw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import { request } from "@/api/request";

const FIELD_CLASS = "flex flex-col gap-0.5 text-xs";
const FIELD_LABEL_CLASS =
  "text-[10px] font-semibold uppercase tracking-[0.04em] text-muted-foreground";

const { Text } = Typography;

interface AuditRow {
  id: number;
  ts: number;
  actor: string;
  action: string;
  target: string | null;
  payload: string | null;
}

interface FilterValues {
  actor?: string;
  action?: string;
  since?: string;
  limit?: number;
}

/** Actions whose target is an agent_id — used to format target as "name (id)". */
const AGENT_ACTIONS = new Set([
  "agent.create",
  "agent.delete",
  "agent.stream.error",
]);

/** All known audit actions for the filter dropdown. */
const ACTION_OPTIONS = [
  "agent.create",
  "agent.delete",
  "agent.stream.error",
  "auth.failed",
  "auth.login",
  "auth.logout",
  "backup.restore",
  "connector.instance.create",
  "connector.instance.delete",
  "cron.create",
  "cron.delete",
  "cron.run_ok",
  "cron.run_failed",
  "security.policy.update",
  "security.tool_guard_rules.update",
  "security.tool_guard_rules.reset",
  "user.create",
  "user.delete",
  "user.disable",
  "user.enable",
  "user.unlock_login",
  "user.password_changed",
  "user.password_reset",
  "user.set_role",
];

function formatTs(ts: number, timeZone: string): string {
  return formatServerDateTime(ts, timeZone);
}

export default function AuditLogPanel() {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const timeZone = useServerTimezone();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm<FilterValues>();
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const [scrollY, setScrollY] = useState(360);

  useLayoutEffect(() => {
    if (isMobile) return;
    const wrap = tableWrapRef.current;
    if (!wrap) return;

    const update = () => {
      const wrapHeight = wrap.getBoundingClientRect().height;
      if (wrapHeight <= 0) return;
      const paginationEl = wrap.querySelector<HTMLElement>(
        '[data-slot="pagination"]',
      );
      let paginationH = 0;
      if (paginationEl) {
        const pStyle = getComputedStyle(paginationEl);
        const marginTop = parseFloat(pStyle.marginTop) || 0;
        const marginBottom = parseFloat(pStyle.marginBottom) || 0;
        const rectH = paginationEl.getBoundingClientRect().height;
        if (rectH > 0) {
          paginationH = rectH + marginTop + marginBottom;
        }
      }
      // @/ui Table applies scroll.y directly as maxHeight on the scrollable
      // container that includes the sticky <thead>, so only pagination is subtracted.
      const next = Math.floor(wrapHeight - paginationH - 2);
      setScrollY(Math.max(180, next));
    };

    update();
    const ro = new ResizeObserver(update);
    ro.observe(wrap);
    return () => {
      ro.disconnect();
    };
  }, [isMobile, rows.length, loading]);

  const fetchAudit = useCallback(
    async (values: FilterValues = {}) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (values.actor) qs.set("actor", values.actor);
        if (values.action) qs.set("action", values.action);
        if (values.since) {
          const parsed = Date.parse(values.since);
          if (!Number.isNaN(parsed))
            qs.set("since", String(Math.floor(parsed / 1000)));
        }
        qs.set("limit", String(values.limit ?? 100));
        const data = await request<AuditRow[]>(`/admin/audit-log?${qs}`);
        setRows(data);
      } catch (err) {
        message.error(
          err instanceof Error ? err.message : t("adminAudit.loadFailed"),
        );
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void fetchAudit();
  }, [fetchAudit]);

  const formatAction = useCallback(
    (action: string) => t(`adminAudit.actions.${action}`, action),
    [t],
  );

  const formatActor = useCallback(
    (actor: string) => {
      if (actor === "_system") return t("adminAudit.actorSystem");
      if (actor === "_admin") return t("adminAudit.actorAdmin");
      return actor;
    },
    [t],
  );

  const formatTarget = useCallback(
    (target: string | null, action: string) => {
      if (!target) return null;
      if (AGENT_ACTIONS.has(action)) {
        const row = rows.find(
          (r) => r.target === target && r.action === action,
        );
        const name = row?.payload;
        return name ? `${name} (${target})` : target;
      }
      return target;
    },
    [rows],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden pr-3 pb-3 max-md:block max-md:flex-none max-md:overflow-visible max-md:pr-0 max-md:pb-0">
      <div className="mb-3 shrink-0 rounded-md border border-border px-3.5 py-2.5">
        <Form<FilterValues>
          form={form}
          layout={isMobile ? "vertical" : "inline"}
          className="mb-0 grid grid-cols-2 items-end gap-2 md:flex md:flex-wrap md:items-center xl:flex-nowrap [&_label]:text-xs [&_label]:font-normal [&_label]:whitespace-nowrap [&_label]:text-muted-foreground [&>div]:py-0"
          onFinish={fetchAudit}
          initialValues={{ limit: 100 }}
        >
          <Form.Item
            label={t("adminAudit.actor")}
            name="actor"
            className="flex shrink-0 flex-row items-center gap-1.5 md:max-xl:min-h-9 max-md:w-full max-md:flex-col max-md:items-stretch max-md:gap-1"
          >
            <Select
              allowClear
              placeholder={t("adminAudit.actorPlaceholder")}
              options={[
                { value: "_system", label: t("adminAudit.actorSystem") },
                { value: "_admin", label: t("adminAudit.actorAdmin") },
              ]}
              className="w-30 min-w-0 max-md:w-full"
            />
          </Form.Item>
          <Form.Item
            label={t("adminAudit.action")}
            name="action"
            className="flex shrink-0 flex-row items-center gap-1.5 md:max-xl:min-h-9 max-md:w-full max-md:flex-col max-md:items-stretch max-md:gap-1"
          >
            <Select
              allowClear
              showSearch
              placeholder={t("adminAudit.actionPlaceholder")}
              options={ACTION_OPTIONS.map((a) => ({
                value: a,
                label: formatAction(a),
              }))}
              optionFilterProp="label"
              className="w-34 min-w-0 max-md:w-full"
            />
          </Form.Item>
          <Form.Item
            label={t("adminAudit.since")}
            name="since"
            getValueFromEvent={(_, s) => s}
            className="flex shrink-0 flex-row items-center gap-1.5 md:max-xl:min-h-9 max-md:w-full max-md:flex-col max-md:items-stretch max-md:gap-1"
          >
            <DatePicker
              showTime
              format="YYYY-MM-DDTHH:mm:ss"
              className="w-42 min-w-0 max-md:w-full"
            />
          </Form.Item>
          <Form.Item
            label={t("adminAudit.limit")}
            name="limit"
            className="flex shrink-0 flex-row items-center gap-1.5 md:max-xl:min-h-9 max-md:w-full max-md:flex-col max-md:items-stretch max-md:gap-1"
          >
            <Select
              options={[
                { value: 50, label: "50" },
                { value: 100, label: "100" },
                { value: 200, label: "200" },
                { value: 500, label: "500" },
              ]}
              className="w-[74px] min-w-0 max-md:w-full"
            />
          </Form.Item>
          <Form.Item className="shrink-0 max-xl:w-full max-xl:[&>div]:items-end md:max-xl:min-h-9 max-md:col-span-full">
            <Space>
              <Button
                type="primary"
                htmlType="submit"
                icon={<Search size={14} />}
              >
                {t("adminAudit.filter")}
              </Button>
              <Button
                icon={<RefreshCw size={14} />}
                onClick={() => void fetchAudit(form.getFieldsValue())}
              >
                {t("common.refresh")}
              </Button>
            </Space>
          </Form.Item>
        </Form>
      </div>

      {isMobile ? (
        <div className="flex flex-col gap-2.5 pb-4">
          {rows.map((row) => (
            <div
              key={row.id}
              className="flex flex-col gap-1.5 rounded-md border border-border bg-background px-3.5 py-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="whitespace-nowrap tabular-nums">
                  {formatTs(row.ts, timeZone)}
                </span>
                <span className="max-w-[60%] truncate font-mono font-medium text-muted-foreground">
                  {formatActor(row.actor)}
                </span>
              </div>
              <div className="text-[13px] font-semibold wrap-break-word text-foreground">
                <Tag>{formatAction(row.action)}</Tag>
              </div>
              {row.target && (
                <div className={FIELD_CLASS}>
                  <span className={FIELD_LABEL_CLASS}>
                    {t("adminAudit.colTarget")}
                  </span>
                  <span className="wrap-break-word text-muted-foreground">
                    {formatTarget(row.target, row.action)}
                  </span>
                </div>
              )}
              {row.payload && !AGENT_ACTIONS.has(row.action) && (
                <div className={FIELD_CLASS}>
                  <span className={FIELD_LABEL_CLASS}>
                    {t("adminAudit.colPayload")}
                  </span>
                  <Text code style={{ fontSize: 12, wordBreak: "break-all" }}>
                    {row.payload}
                  </Text>
                </div>
              )}
            </div>
          ))}
          {rows.length === 0 && !loading && (
            <div className="py-10 text-center text-[13px] text-muted-foreground">
              {t("adminAudit.empty", "No audit records")}
            </div>
          )}
        </div>
      ) : (
        <div ref={tableWrapRef} className="min-h-0 w-full min-w-0 flex-1">
          <Table<AuditRow>
            size="small"
            rowKey="id"
            loading={loading}
            dataSource={rows}
            pagination={{
              defaultPageSize: 10,
              size: "small",
              showSizeChanger: true,
              hideOnSinglePage: rows.length <= 10,
            }}
            scroll={{ x: "max-content", y: scrollY }}
            columns={[
              {
                title: t("adminAudit.colTime"),
                dataIndex: "ts",
                width: 205,
                render: (ts: number) => (
                  <span className="text-xs whitespace-nowrap tabular-nums text-muted-foreground">
                    {formatTs(ts, timeZone)}
                  </span>
                ),
              },
              {
                title: t("adminAudit.colActor"),
                dataIndex: "actor",
                width: 120,
                render: (actor: string) => formatActor(actor),
              },
              {
                title: t("adminAudit.colAction"),
                dataIndex: "action",
                width: 200,
                render: (action: string) => <Tag>{formatAction(action)}</Tag>,
              },
              {
                title: t("adminAudit.colTarget"),
                dataIndex: "target",
                render: (target: string | null, row: AuditRow) =>
                  formatTarget(target, row.action),
              },
              {
                title: t("adminAudit.colPayload"),
                dataIndex: "payload",
                ellipsis: { showTitle: false },
                render: (p: string | null, row: AuditRow) =>
                  p && !AGENT_ACTIONS.has(row.action) ? (
                    <Tooltip title={p}>
                      <Text
                        code
                        className="inline-block max-w-80 overflow-hidden align-bottom text-xs text-ellipsis whitespace-nowrap"
                      >
                        {p}
                      </Text>
                    </Tooltip>
                  ) : null,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}
