import type { ReactNode, RefObject } from "react";
import { Dropdown } from "@/ui";
import { Focus, Layers, Minus, MousePointer2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AtlasGroup, Box } from "./memoryAtlasLayout";
import type { Camera } from "./atlasGeometry";
import { memoryAtlasStyles as styles } from "./memoryAtlasStyles";

type Landmark = {
  x: number;
  y: number;
  width: number;
  topics: { x: number; y: number; group: AtlasGroup }[];
};

export function AtlasLandmarks({
  landmarks,
  skipClick,
  select,
  viewport,
}: {
  landmarks: Landmark[];
  skipClick: RefObject<boolean>;
  select: (id: string) => void;
  viewport: HTMLDivElement | null;
}) {
  const { t } = useTranslation();
  return (
    <>
        {landmarks.length > 0 && (
          <svg className={styles.labelLeaders} aria-hidden>
            {landmarks.map(({ x, y, topics }) => {
              const anchor = topics[0];
              return (
                topics.length === 1 &&
                Math.hypot(x - anchor.x, y - anchor.y) > 14 && (
                  <line
                    key={anchor.group.id}
                    x1={anchor.x}
                    y1={anchor.y}
                    x2={x}
                    y2={y}
                  />
                )
              );
            })}
          </svg>
        )}
        {landmarks.map(({ topics, x, y, width }) => {
          const { group } = topics[0];
          const stacked = topics.length > 1;
          const name = stacked
            ? t("memory.atlas.nearbyTopics", "附近 {{n}} 个主题", {
                n: topics.length,
              })
            : group.name;
          const button = (
            <button
              type="button"
              key={group.id}
              className={styles.landmark}
              data-atlas-label={group.id}
              data-topic-count={topics.length}
              style={{ left: x, top: y, maxWidth: width }}
              data-tone={
                topics.every((item) => item.group.proposed)
                  ? "candidate"
                  : "memory"
              }
              title={name}
              aria-haspopup={stacked ? "menu" : undefined}
              onPointerDown={(e) => {
                skipClick.current = false;
                e.stopPropagation();
              }}
              onClick={stacked ? undefined : () => select(group.id)}
            >
              {stacked ? (
                <Layers size={12} aria-hidden />
              ) : (
                <i className={styles.dot} />
              )}
              <strong>{name}</strong>
              {!stacked && <b>{group.cards.length}</b>}
            </button>
          );
          return stacked ? (
            <Dropdown
              key={group.id}
              trigger={["click"]}
              menu={{
                items: topics.map(({ group: g }) => ({
                  key: g.id,
                  label: (
                    <span className={styles.topicChoice}>
                      <strong>{g.name}</strong>
                      <span>{g.cards.length}</span>
                    </span>
                  ),
                })),
                onClick: ({ key }) => {
                  viewport?.focus({ preventScroll: true });
                  select(key);
                },
                style: {
                  maxHeight: "min(300px,48vh)",
                  maxWidth: "min(320px,85vw)",
                  overflowY: "auto",
                },
              }}
            >
              {button}
            </Dropdown>
          ) : (
            button
          );
        })}
    </>
  );
}

export function AtlasMinimap({
  atlas,
  boxes,
  bounds,
  camera,
  fitted,
  fly,
  label,
  live,
  reset,
  size,
}: {
  atlas: { groups: { id: string }[] };
  boxes: Box[];
  bounds: Box;
  camera: Camera;
  fitted: Camera;
  fly: (next: Camera) => void;
  label: (key: string, fallback: string) => string;
  live: RefObject<Camera>;
  reset: () => void;
  size: { w: number; h: number };
}) {
  return (
    <>
      {atlas.groups.length > 1 && camera.k > fitted.k * 1.35 && (
        <button
          type="button"
          className={styles.mini}
          title={label("minimap", "在缩略图中定位")}
          aria-label={label("minimap", "在缩略图中定位")}
          onClick={(e) => {
            if (e.detail === 0) {
              reset();
              return;
            }
            const svg = e.currentTarget.querySelector("svg"),
              matrix = svg?.getScreenCTM();
            if (!svg || !matrix) return;
            const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
              matrix.inverse(),
            );
            const k = live.current.k;
            fly({ x: size.w / 2 - p.x * k, y: size.h / 2 - p.y * k, k });
          }}
        >
          <svg
            viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`}
            aria-hidden
          >
            {boxes.map((b, i) => (
              <rect
                key={atlas.groups[i].id}
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                rx={Math.min(12, b.h * 0.1)}
              />
            ))}
            <rect
              className={styles.miniLens}
              x={-camera.x / camera.k}
              y={-camera.y / camera.k}
              width={size.w / camera.k}
              height={size.h / camera.k}
            />
          </svg>
        </button>
      )}
    </>
  );
}

export function AtlasFoot({
  atlas,
  camera,
  focused,
  hint,
  label,
  onOpenTopic,
  reset,
  tool,
  zoom,
}: {
  atlas: { count: number };
  camera: Camera;
  focused: AtlasGroup | undefined;
  hint: string;
  label: (key: string, fallback: string) => string;
  onOpenTopic?: (id: string) => void;
  reset: () => void;
  tool: (name: string, action: () => void, icon: ReactNode) => ReactNode;
  zoom: (factor: number) => void;
}) {
  const { t } = useTranslation();
  return (
      <div className={styles.foot}>
        <span className={styles.hint} id={hint}>
          <MousePointer2 size={14} />
          <span className={styles.pointerHint}>
            {label("hint", "拖动画布或卡片 · 滚轮或双指缩放")}
          </span>
          <span className={styles.touchHint}>
            {label("touchHint", "双指缩放")}
          </span>
        </span>
        <span className={styles.shown}>
          {t("memory.atlas.visible", "当前 {{n}} 张", { n: atlas.count })}
        </span>
        {focused && !focused.proposed && onOpenTopic && (
          <button
            className={styles.jump}
            type="button"
            onClick={() => onOpenTopic(focused.id)}
          >
            {t("memory.topicBrowser.openTopic", "在记忆树中查看此主题")}
          </button>
        )}
        <div className={styles.zoom}>
          {tool(
            label("zoomOut", "缩小"),
            () => zoom(1 / 1.45),
            <Minus size={15} />,
          )}
          <output>{Math.round(camera.k * 100)}%</output>
          {tool(label("zoomIn", "放大"), () => zoom(1.45), <Plus size={15} />)}
          {tool(label("fit", "回到全景"), reset, <Focus size={16} />)}
        </div>
      </div>
  );
}
