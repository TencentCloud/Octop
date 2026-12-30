import { uniq } from "es-toolkit";
import { useEffect, useState } from "react";
import { Button, Drawer, Skeleton, Space, Tag, Typography } from "@octop/ui";
import { BookOpen } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  memoryDashboardApi,
  isAtomDeprecated,
  type AtomItem,
  type EntityDetail,
  type EntityItem,
  type EntityPage,
} from "@/api/modules/memoryDashboard";
import Markdown from "@/components/Markdown/LazyMarkdown";
import { confirmDeprecateAtom } from "./shared/deprecateAtom";
import { confirmEditAtom } from "./shared/editAtom";
import LineageStrip from "./shared/LineageStrip";
import { libraryStyles as ui } from "./memoryStyles";

export function topicAliases(entity: EntityItem): string[] {
  const names = entity.aliases
    .map((name) => name.trim())
    .filter((name) => name && name !== entity.canonical_name.trim());
  return uniq(names);
}

export function AtomDetailDrawer({
  open,
  atom,
  agentId,
  onClose,
  onDeprecated,
  onReplaced,
  readOnly,
  isActive,
}: {
  readOnly: boolean;
  isActive?: () => boolean;
  open: boolean;
  atom: AtomItem | null;
  agentId: string;
  onClose: () => void;
  onDeprecated?: (atom: AtomItem) => void;
  onReplaced?: (atom: AtomItem) => void;
}) {
  const { t } = useTranslation();
  return (
    <Drawer
      rootClassName={ui.detailDrawer}
      title={t("memory.atomDetail", "记忆详情")}
      open={open}
      onClose={onClose}
      width={520}
    >
      {atom ? (
        <div>
          <Space size={4} wrap style={{ marginBottom: 12 }}>
            {atom.kind ? <Tag>{kindLabel(atom.kind)}</Tag> : null}
            <Tag>重要程度：{importanceLabel(atom.importance)}</Tag>
            <Tag>可信度：{confidenceLabel(atom.confidence)}</Tag>
            <Tag color={isAtomDeprecated(atom) ? "red" : "green"}>
              {isAtomDeprecated(atom) ? "已忘记" : "在用"}
            </Tag>
          </Space>
          <LineageStrip agentId={agentId} atom={atom} />
          <Typography.Title level={5}>记忆内容</Typography.Title>
          <Typography.Paragraph>{atom.assertion}</Typography.Paragraph>
          {(atom.search_terms ?? []).length > 0 ? (
            <>
              <Typography.Title level={5}>关联关键词</Typography.Title>
              <Space size={4} wrap>
                {(atom.search_terms ?? []).map((s) => (
                  <Tag key={s}>{s}</Tag>
                ))}
              </Space>
            </>
          ) : null}
          <Typography.Paragraph
            type="secondary"
            style={{ fontSize: 12, marginTop: 16 }}
          >
            首次记录于 {formatRelativeTime(atom.created_at)}
            {atom.occurred_at
              ? ` · 发生于 ${formatRelativeTime(atom.occurred_at)}`
              : ""}
          </Typography.Paragraph>

          {/* Actions, shown only for active atoms */}
          {!readOnly && !isAtomDeprecated(atom) ? (
            <>
              <Typography.Title level={5} style={{ marginTop: 12 }}>
                {t("memory.tree.actions")}
              </Typography.Title>
              <Space>
                <Button
                  onClick={() =>
                    confirmEditAtom({
                      agentId,
                      atom,
                      isActive,
                      onSuccess: onReplaced,
                    })
                  }
                >
                  {t("memory.edit.action", "编辑这条记忆")}
                </Button>
                <Button
                  danger
                  onClick={() =>
                    confirmDeprecateAtom({
                      agentId,
                      atom,
                      isActive,
                      onSuccess: () => onDeprecated?.(atom),
                    })
                  }
                >
                  {t("memory.tree.deprecate")}
                </Button>
              </Space>
            </>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}

// ---------------------------------------------------------------------------
// Entity summary (L3 page) drawer
// ---------------------------------------------------------------------------

export function EntitySummaryDrawer({
  agentId,
  entity,
  onClose,
}: {
  agentId: string;
  entity: EntityItem | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<EntityDetail | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!entity) return;
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setDetail(null);
    memoryDashboardApi
      .getEntity(agentId, entity.id)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, entity]);

  const page = detail?.page ?? null;
  const aliases = entity ? topicAliases(entity) : [];

  return (
    <Drawer
      title={t("memory.entitySummary", "主题摘要")}
      open={!!entity}
      onClose={onClose}
      width={560}
      styles={{ wrapper: { maxWidth: "100vw" } }}
    >
      {entity ? (
        <div>
          <Space size={4} wrap style={{ marginBottom: 4 }}>
            <BookOpen size={16} aria-hidden />
            <span style={{ fontSize: 16, fontWeight: 600 }}>
              {entity.canonical_name}
            </span>
            <Tag>{entityTypeLabel(entity.entity_type)}</Tag>
            <Tag color="blue">{entity.atom_count} 条记忆</Tag>
            {page?.dirty ? <Tag color="orange">待刷新</Tag> : null}
          </Space>
          {aliases.length > 0 ? (
            <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
              也叫 {aliases.join("、")}
            </Typography.Paragraph>
          ) : null}

          <EntitySummaryBody loading={loading} failed={failed} page={page} />
        </div>
      ) : null}
    </Drawer>
  );
}

function EntitySummaryBody({
  loading,
  failed,
  page,
}: {
  loading: boolean;
  failed: boolean;
  page: EntityPage | null;
}) {
  if (loading) return <Skeleton active paragraph={{ rows: 6 }} />;
  if (failed) {
    return (
      <Typography.Paragraph type="danger">
        摘要加载失败，请稍后重试。
      </Typography.Paragraph>
    );
  }
  if (!page || !page.summary_markdown.trim()) {
    return (
      <div style={{ marginTop: 12 }}>
        <Typography.Paragraph type="secondary">
          这个主题的摘要还没有生成。
        </Typography.Paragraph>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
          新建主题或有新记忆改动后，系统会在后台自动整理出一份长文摘要，稍后回来即可查看。
        </Typography.Paragraph>
      </div>
    );
  }
  return (
    <>
      {page.headline ? (
        <Typography.Paragraph
          style={{
            fontSize: 13,
            color: "var(--fn-text-secondary)",
            background: "var(--fn-bg-hover, #fafafa)",
            borderRadius: 6,
            padding: "8px 12px",
          }}
        >
          {page.headline}
        </Typography.Paragraph>
      ) : null}
      <div style={{ marginTop: 4 }}>
        <Markdown content={page.summary_markdown} />
      </div>
      <Typography.Paragraph
        type="secondary"
        style={{ fontSize: 12, marginTop: 16 }}
      >
        版本 v{page.summary_version} · 更新于{" "}
        {formatRelativeTime(page.updated_at)}
        {page.dirty ? " · 有新记忆改动，后台稍后会自动刷新这份摘要" : ""}
      </Typography.Paragraph>
    </>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function kindLabel(k: string): string {
  switch (k) {
    case "Fact":
      return "事实";
    case "Decision":
      return "决定";
    case "Task":
      return "任务";
    case "Preference":
      return "偏好";
    case "ConflictCandidate":
      return "可能矛盾";
    default:
      return k;
  }
}

export function entityTypeLabel(t: string): string {
  switch ((t || "").toLowerCase()) {
    case "person":
      return "人物";
    case "place":
      return "地点";
    case "project":
      return "项目";
    case "tool":
      return "工具";
    case "concept":
      return "概念";
    case "organization":
      return "组织";
    case "event":
      return "事件";
    default:
      return t || "其它";
  }
}

function importanceLabel(v: string): string {
  return v === "high" ? "非常重要" : v === "medium" ? "重要" : "一般";
}

export function confidenceLabel(v: string): string {
  return v === "high" ? "很有把握" : v === "medium" ? "一般把握" : "不太确定";
}

export function formatRelativeTime(iso: string): string {
  try {
    const then = new Date(iso).getTime();
    const now = Date.now();
    const diffSec = Math.max(0, Math.floor((now - then) / 1000));
    if (diffSec < 60) return "刚刚";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay} 天前`;
    const diffMonth = Math.floor(diffDay / 30);
    if (diffMonth < 12) return `${diffMonth} 个月前`;
    return `${Math.floor(diffMonth / 12)} 年前`;
  } catch {
    return iso;
  }
}
