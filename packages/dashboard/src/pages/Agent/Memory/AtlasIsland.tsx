import { memo, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import type { AtlasAtomIndex } from "../../../api/modules/memoryDashboard";
import type { AtlasRecord } from "./memoryAtlasLayout";
import {
  CARD,
  HUB,
  isCandidate,
  recordId,
  type AtlasGroup,
} from "./memoryAtlasLayout";
import { Signals, evidenceCount, toneOf } from "./AtlasRecordInfo";
import { cardKey, groupKey, zero, type Offsets } from "./atlasGeometry";
import { memoryTopicIcon } from "./memoryTopicIcon";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";

type IslandProps = {
  group: AtlasGroup;
  offsets: Offsets;
  selected: boolean;
  muted: boolean;
  level: "topics" | "marks" | "cards";
  cards: AtlasGroup["cards"];
  details: ReadonlyMap<string, AtlasRecord | null>;
  onRetry: (id: string) => void;
  onSelect: (id: string) => void;
  onOpen: (node: AtlasRecord) => void;
  onPeek: (node?: AtlasRecord, topic?: string) => void;
};
export const Island = memo(function Island({
  group: g,
  offsets,
  selected,
  muted,
  level,
  cards,
  details,
  onRetry,
  onSelect,
  onOpen,
  onPeek,
}: IslandProps) {
  const { t, i18n } = useTranslation();
  const Icon = memoryTopicIcon(g.type);
  const delta = offsets[groupKey(g.id)] ?? zero;
  const { x: hx, y: hy } = g.hub;
  const placed = cards.map((c) => {
    const d = offsets[cardKey(recordId(c.record))] ?? zero;
    const x = c.x + d.x,
      y = c.y + d.y;
    const bend = (y - hy) * 0.14;
    return {
      ...c,
      x,
      y,
      path: `M${hx},${hy} Q${(hx + x) / 2 - bend},${(hy + y) / 2 + (x - hx) * 0.13} ${x},${y}`,
    };
  });
  const locatedDrafts = new Map(
    placed.filter((c) => isCandidate(c.record)).map((c) => [c.record.id, c]),
  );
  return (
    <div
      className={`group/island ${styles.island}`}
      data-proposed={g.proposed}
      data-selected={selected}
      data-muted={muted}
      style={{
        left: g.x + delta.x,
        top: g.y + delta.y,
        width: g.w,
        height: g.h,
      }}
    >
      <div
        className={styles.cluster}
        style={{ "--phase": -(g.name.length % 7) + "s" } as CSSProperties}
      >
        <svg className={styles.wires} width={g.w} height={g.h} aria-hidden>
          {level === "topics" && g.cards.length > 0 && (
            <g
              className={styles.topicHalo}
              transform={`translate(${hx} ${hy})`}
            >
              {[0, 1].map((ring) => (
                <circle
                  key={ring}
                  r={
                    45 +
                    Math.min(75, Math.log2(1 + g.cards.length) * 13) +
                    ring * 18
                  }
                />
              ))}
            </g>
          )}
          {placed.map((c) => (
            <path
              key={recordId(c.record)}
              d={c.path}
              data-wire={toneOf(c.record)}
            />
          ))}
          {placed
            .filter((c) => !isCandidate(c.record) && c.record.candidate_id)
            .map((c) => {
              const atom = c.record as AtlasAtomIndex;
              const from = locatedDrafts.get(atom.candidate_id);
              return (
                from && (
                  <path
                    key={atom.id}
                    className={styles.lineage}
                    d={`M${from.x} ${from.y} Q${(from.x + c.x) / 2} ${
                      Math.min(from.y, c.y) - 30
                    } ${c.x} ${c.y}`}
                  />
                )
              );
            })}
          {level === "marks" &&
            placed.map((c) => (
              <g
                key={recordId(c.record)}
                data-atlas-mark={recordId(c.record)}
                data-tone={toneOf(c.record)}
                className={styles.mapMark}
                transform={`translate(${c.x} ${c.y})`}
              >
                <rect x="-28" y="-10" width="56" height="20" rx="8" />
                <circle cx="-14" r="3" />
                <path d="M-4 0 H16" />
              </g>
            ))}
          {placed.length > 0 && (
            <path
              className={styles.current}
              d={placed[0].path}
              pathLength="1"
            />
          )}
        </svg>
        {level === "cards" &&
          placed.map(({ record: index, x, y, tilt }, i) => {
            const key = recordId(index),
              record = details.get(key);
            if (!record) {
              const style = {
                left: x - CARD.w / 2,
                top: y - CARD.h / 2,
                width: CARD.w,
                height: CARD.h,
              };
              return record === null ? (
                <button
                  key={key}
                  type="button"
                  className={styles.placeholder}
                  style={style}
                  onClick={() => onRetry(key)}
                >
                  {t("common.retry", "重试")}
                </button>
              ) : (
                <span
                  key={key}
                  aria-hidden
                  data-atlas-placeholder={key}
                  className={styles.placeholder}
                  data-tone={toneOf(index)}
                  style={style}
                >
                  <i />
                  <i />
                </span>
              );
            }
            const draft = isCandidate(record);
            const kind = draft ? record.candidate_type : record.kind;
            const title = record.assertion || (draft ? record.title : "");
            return (
              <button
                key={recordId(record)}
                data-atlas-card={recordId(record)}
                data-layer={draft ? "candidate" : "memory"}
                data-tone={toneOf(record)}
                data-importance={record.importance}
                type="button"
                title={title}
                aria-label={title}
                aria-description={[
                  record.importance,
                  record.confidence,
                  draft ? record.status : kind,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                className={styles.card}
                style={
                  {
                    left: x - CARD.w / 2,
                    top: y - CARD.h / 2,
                    width: CARD.w,
                    height: CARD.h,
                    "--angle": tilt + "deg",
                    "--dx": hx - x + "px",
                    "--dy": hy - y + "px",
                    "--delay": Math.min(i, 12) * 18 + "ms",
                  } as CSSProperties
                }
                onPointerEnter={(e) => {
                  if (e.pointerType !== "touch") onPeek(record, g.name);
                }}
                onPointerLeave={() => onPeek()}
                onFocus={() => onPeek(record, g.name)}
                onBlur={() => onPeek()}
                onClick={() => {
                  onPeek();
                  onOpen(record);
                }}
              >
                <span className={styles.flight}>
                  <span className={styles.paper}>
                    <span className={styles.cardMeta}>
                      <span className={styles.mark} />
                      <span>
                        {draft
                          ? t(
                              "memory.atlas.states." + record.status,
                              record.status,
                            )
                          : t("memory.atlas.formal", "记忆")}
                      </span>
                      <em>
                        {kind ? t("memory.atlas.kinds." + kind, kind) : ""}
                      </em>
                    </span>
                    <strong>{title}</strong>
                    <Signals record={record} />
                    {
                      <span className={styles.date}>
                        <time>{record.created_at?.slice(0, 10)}</time>
                        <span>
                          {t("memory.atlas.events", "{{n}} 个来源事件", {
                            n: evidenceCount(record),
                          })}
                        </span>
                      </span>
                    }
                  </span>
                </span>
              </button>
            );
          })}
        <button
          type="button"
          className={styles.hub}
          data-atlas-topic={g.id}
          aria-pressed={selected}
          aria-label={t("memory.atlas.focusTopic", "聚焦 {{name}}", {
            name: g.name,
          })}
          title={g.name}
          style={{
            left: hx - HUB.w / 2,
            top: hy - HUB.h / 2,
            width: HUB.w,
            height: HUB.h,
          }}
          onClick={() => onSelect(g.id)}
        >
          <Icon size={22} strokeWidth={1.6} aria-hidden />
          <strong>
            {g.proposed && !g.unassigned && (
              <small>{t("memory.atlas.proposed", "提议主题")}</small>
            )}
            {g.name}
          </strong>
          <span>
            {new Intl.NumberFormat(i18n.language).format(g.cards.length)}
          </span>
        </button>
      </div>
    </div>
  );
});
