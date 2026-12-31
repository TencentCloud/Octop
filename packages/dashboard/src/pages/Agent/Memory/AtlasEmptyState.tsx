import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";
import type { AtlasScope } from "./memoryAtlasLayout";
import { AtlasLandmarks } from "./AtlasCanvasDecor";
import { Island } from "./AtlasIsland";
import type {
  ComponentProps,
  MouseEventHandler,
  KeyboardEventHandler,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";
import type { Camera } from "./atlasGeometry";

export function AtlasEmptyState({
  searchFailed,
  onRetrySearch,
  searchLoading,
  scope,
  candidatesLoading,
  hasFilter,
  atomsCount,
  candidateCount,
  label,
}: {
  searchFailed: boolean;
  onRetrySearch: () => void;
  searchLoading: boolean;
  scope: AtlasScope;
  candidatesLoading: boolean;
  hasFilter: boolean;
  atomsCount: number;
  candidateCount: number;
  label: (key: string, fallback: string) => string;
}) {
  const { t } = useTranslation();

  return (
    <div className={styles.empty} role="status">
      {searchFailed ? (
        <button onClick={onRetrySearch}>{t("common.retry", "重试")}</button>
      ) : searchLoading || (scope !== "memory" && candidatesLoading) ? (
        t("common.loading", "加载中…")
      ) : hasFilter ? (
        label("noMatches", "当前筛选下没有匹配的卡片。")
      ) : scope === "memory" ? (
        label("noFormed", "记忆树里暂时没有记忆。")
      ) : scope === "candidate" ? (
        label("noCandidates", "当前没有待处理的记忆草稿。")
      ) : scope === "conflict" ? (
        label("noConflicts", "当前没有可能冲突的草稿。")
      ) : (
        label("empty", "有了记忆，这里就会出现第一张卡片。")
      )}
      {scope === "memory" &&
        atomsCount === 0 &&
        candidateCount > 0 &&
        !hasFilter && (
          <span>
            {t(
              "memory.atlas.draftsInMore",
              "{{n}} 条记忆草稿可在「更多视图」中查看。",
              {
                n: candidateCount,
              },
            )}
          </span>
        )}
    </div>
  );
}

export function atlasToolButton(
  name: string,
  action: () => void,
  icon: ReactNode,
) {
  return (
    <button type="button" title={name} aria-label={name} onClick={action}>
      {icon}
    </button>
  );
}

export function AtlasStage({
  viewport,
  setViewport,
  label,
  hint,
  level,
  drag,
  camera,
  size,
  hasGroups,
  islands,
  landmarks,
  offsets,
  selected,
  details,
  retryDetail,
  select,
  openRecord,
  inspect,
  skipClick,
  down,
  move,
  up,
  onClickCapture,
  onDoubleClick,
  onKeyDown,
  emptyProps,
}: {
  viewport: HTMLDivElement | null;
  setViewport: (el: HTMLDivElement | null) => void;
  label: (key: string, fallback: string) => string;
  hint: string;
  level: "topics" | "marks" | "cards";
  drag: boolean;
  camera: Camera;
  size: { w: number; h: number };
  hasGroups: boolean;
  islands: {
    group: ComponentProps<typeof Island>["group"];
    cards: ComponentProps<typeof Island>["cards"];
  }[];
  landmarks: ComponentProps<typeof AtlasLandmarks>["landmarks"];
  offsets: ComponentProps<typeof Island>["offsets"];
  selected: string;
  details: ComponentProps<typeof Island>["details"];
  retryDetail: ComponentProps<typeof Island>["onRetry"];
  select: ComponentProps<typeof Island>["onSelect"];
  openRecord: ComponentProps<typeof Island>["onOpen"];
  inspect: ComponentProps<typeof Island>["onPeek"];
  skipClick: RefObject<boolean>;
  down: (e: ReactPointerEvent<HTMLDivElement>) => void;
  move: (e: ReactPointerEvent<HTMLDivElement>) => void;
  up: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onClickCapture: MouseEventHandler<HTMLDivElement>;
  onDoubleClick: MouseEventHandler<HTMLDivElement>;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  emptyProps: ComponentProps<typeof AtlasEmptyState>;
}) {
  return (
    <div
      className={styles.stage}
      ref={setViewport}
      role="region"
      tabIndex={0}
      aria-label={label("title", "记忆全景画布")}
      aria-describedby={hint}
      data-detail={level}
      data-drag={drag}
      data-labels={landmarks.length > 0}
      data-zoom={camera.k.toFixed(3)}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onClickCapture={onClickCapture}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    >
      <div
        className={styles.grain}
        style={{
          backgroundPosition: `${camera.x % 22}px ${camera.y % 22}px`,
        }}
      />
      {!hasGroups ? (
        <AtlasEmptyState {...emptyProps} />
      ) : (
        size.w > 0 && (
          <div
            className={styles.world}
            style={{
              transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.k})`,
            }}
          >
            {islands.map(({ group: g, cards }) => (
              <Island
                key={g.id}
                group={g}
                offsets={offsets}
                selected={selected === g.id}
                muted={!!selected && selected !== g.id}
                level={level}
                cards={cards}
                details={details}
                onRetry={retryDetail}
                onSelect={select}
                onOpen={openRecord}
                onPeek={inspect}
              />
            ))}
          </div>
        )
      )}
      <AtlasLandmarks
        landmarks={landmarks}
        skipClick={skipClick}
        select={select}
        viewport={viewport}
      />
    </div>
  );
}
