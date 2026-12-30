import type { TFunction } from "i18next";
import { Space, Tag } from "@octop/ui";
import { calendarDaysAgo, formatServerYmd } from "@/utils/formatMessageTime";
import type { AtomItem } from "@/api/modules/memoryDashboard";

export interface ConceptItem {
  id: string;
  /** Owning entity_id used to auto-expand the topic when jumping to the memory library. */
  entityId: string;
  title: string;
  meta?: React.ReactNode;
}

export function kindColor(k: string): string {
  switch (k) {
    case "Fact":
      return "default";
    case "Decision":
      return "geekblue";
    case "Task":
      return "orange";
    case "Preference":
      return "default";
    case "ConflictCandidate":
      return "red";
    default:
      return "default";
  }
}

export function kindLabel(k: string, t: TFunction): string {
  switch (k) {
    case "Fact":
      return t("memory.kind.fact", "事实");
    case "Decision":
      return t("memory.kind.decision", "决定");
    case "Task":
      return t("memory.kind.task", "任务");
    case "Preference":
      return t("memory.kind.preference", "偏好");
    case "ConflictCandidate":
      return t("memory.kind.conflict", "可能矛盾");
    default:
      return k;
  }
}

export function confidenceLabel(c: string, t: TFunction): string {
  switch (c) {
    case "high":
      return t("memory.confidence.high", "高置信");
    case "medium":
      return t("memory.confidence.medium", "中置信");
    default:
      return t("memory.confidence.low", "低置信");
  }
}

/** Format occurred_at as today, yesterday, N days ago, or yyyy-MM-dd; returns null when absent. */
export function relTime(
  s: string | null | undefined,
  t: TFunction,
  timeZone: string,
): string | null {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const diff = calendarDaysAgo(d, timeZone);
  if (Number.isNaN(diff)) return null;
  if (diff <= 0) return t("memory.time.today", "今天");
  if (diff === 1) return t("memory.time.yesterday", "昨天");
  if (diff < 7)
    return t("memory.time.daysAgo", "{{n}} 天前").replace(
      "{{n}}",
      String(diff),
    );
  return formatServerYmd(d, timeZone);
}

export function entityTypeLabel(raw: string, t: TFunction): string {
  switch ((raw || "").toLowerCase()) {
    case "person":
      return t("memory.entityType.person", "人物");
    case "place":
      return t("memory.entityType.place", "地点");
    case "project":
      return t("memory.entityType.project", "项目");
    case "tool":
      return t("memory.entityType.tool", "工具");
    case "concept":
      return t("memory.entityType.concept", "概念");
    case "organization":
      return t("memory.entityType.organization", "组织");
    case "event":
      return t("memory.entityType.event", "事件");
    default:
      return raw || t("memory.entityType.other", "其它");
  }
}

export function importanceLabel(importance: string, t: TFunction) {
  return importance === "high"
    ? t("memory.importance.high", "非常重要")
    : importance === "medium"
      ? t("memory.importance.medium", "重要")
      : t("memory.importance.low", "一般");
}

export function ImportanceStars({
  importance,
  t,
}: {
  importance: string;
  t: TFunction;
}) {
  const n = importance === "high" ? 3 : importance === "medium" ? 2 : 1;
  const label = importanceLabel(importance, t);
  return (
    <span
      title={`${t("memory.importance.title", "重要程度")}：${label}`}
      style={{
        color: "var(--warning)",
        fontSize: 13,
        letterSpacing: 1,
      }}
    >
      {"★".repeat(n)}
      <span style={{ color: "var(--border)" }}>{"★".repeat(3 - n)}</span>
    </span>
  );
}

export function atomToConceptItem(
  a: AtomItem,
  t: TFunction,
  timeZone: string,
  compact: boolean,
): ConceptItem {
  const time = relTime(a.occurred_at, t, timeZone);
  return {
    id: a.id,
    entityId: a.entity_id,
    title: a.assertion,
    meta: compact ? (
      <span className="text-[11px] leading-normal text-(--mem-muted)">
        {[
          a.kind && kindLabel(a.kind, t),
          confidenceLabel(a.confidence, t),
          importanceLabel(a.importance, t),
          time,
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    ) : (
      <Space size={6}>
        {a.kind ? (
          <Tag color={kindColor(a.kind)} style={{ marginRight: 0 }}>
            {kindLabel(a.kind, t)}
          </Tag>
        ) : null}
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          {confidenceLabel(a.confidence, t)}
          {time ? ` · ${time}` : ""}
        </span>
        <ImportanceStars importance={a.importance} t={t} />
      </Space>
    ),
  };
}
