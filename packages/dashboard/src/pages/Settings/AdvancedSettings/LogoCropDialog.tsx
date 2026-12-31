import { clamp } from "es-toolkit";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, Checkbox, cn, Modal } from "@octop/ui";
import { Minus, PanelLeftClose, Plus, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { readStoredUpdateStatus } from "../../../utils/updateStatusCache";
import type { LogoSlot } from "../../../api/modules/branding";
import {
  exportLogo,
  initialCrop,
  minZoom,
  maxZoom,
  outputSize,
  placement,
  transformCrop,
  type LogoDraft,
  type Point,
} from "./logoCrop";
import styles from "./LogoCropDialog.module.less";

interface Props {
  slot: LogoSlot;
  showVersion: boolean;
  draft: LogoDraft;
  url: string;
  linked: string[];
  onCancel: () => void;
  onApply: (value: LogoDraft, unlink: boolean) => void;
}

function framePoint(
  frame: HTMLDivElement,
  event: { clientX: number; clientY: number },
): Point {
  const rect = frame.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left - rect.width / 2) / rect.height,
    y: (event.clientY - rect.top) / rect.height - 0.5,
  };
}

function midpoint(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export default function LogoCropDialog({
  slot,
  showVersion,
  draft,
  url,
  linked,
  onCancel,
  onApply,
}: Props) {
  const { t } = useTranslation();
  const { source } = draft;
  const [crop, updateCrop] = useState(draft.crop);
  const [unlink, setUnlink] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const [version] = useState(() => readStoredUpdateStatus()?.current_version);
  const mark = slot === "mark";
  const { ratio, zoom } = crop;
  const box = placement(source, crop);
  const size = outputSize(source, crop);
  const style: CSSProperties = {
    left: (box.left / ratio) * 100 + "%",
    top: box.top * 100 + "%",
    width: (box.width / ratio) * 100 + "%",
    height: box.height * 100 + "%",
  };

  function zoomTo(next: number) {
    setError("");
    updateCrop((prev) => transformCrop(source, prev, next));
  }

  function move(from: Point, to: Point, factor = 1) {
    setError("");
    updateCrop((prev) =>
      transformCrop(source, prev, prev.zoom * factor, from, to),
    );
  }

  useEffect(() => {
    if (!stage || busy) return;
    function wheel(event: WheelEvent) {
      if (!frame.current || !event.deltaY) return;
      event.preventDefault();
      const anchor = framePoint(frame.current, event);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      const factor = Math.exp(-clamp(event.deltaY * unit, -200, 200) / 500);
      setError("");
      updateCrop((prev) =>
        transformCrop(source, prev, prev.zoom * factor, anchor),
      );
    }
    // React's delegated wheel handler is passive, so it cannot stop page scrolling.
    stage.addEventListener("wheel", wheel, { passive: false });
    return () => stage.removeEventListener("wheel", wheel);
  }, [stage, busy, source]);

  function release(event: { pointerId: number }) {
    pointers.current.delete(event.pointerId);
  }

  async function apply() {
    setBusy(true);
    try {
      const file = await exportLogo(image.current!, { ...draft, crop });
      if (!file) {
        setError(t("branding.emptyCrop"));
        return;
      }
      onApply({ source, crop, file }, unlink);
    } catch {
      setError(t("branding.cropFailed"));
    } finally {
      setBusy(false);
    }
  }

  const name = t(`branding.${slot}`);
  return (
    <Modal
      open
      centered
      width={720}
      rootClassName={styles.root}
      className={styles.dialog}
      title={t("branding.editTitle", { slot: name })}
      onCancel={onCancel}
      onOk={apply}
      confirmLoading={busy}
      closable={!busy}
      keyboard={!busy}
      maskClosable={false}
      cancelButtonProps={{ disabled: busy }}
      okText={t("branding.apply")}
      cancelText={t("branding.cancel")}
    >
      <div className={styles.source}>
        {t("branding.source", { width: source.width, height: source.height })}
      </div>
      <div className={styles.editor}>
        <div>
          <div
            ref={setStage}
            className={styles.stage}
            data-slot={slot}
            role="group"
            tabIndex={0}
            aria-label={t("branding.moveImage")}
            onKeyDown={(event) => {
              const delta: Record<string, number[]> = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
              };
              const direction = delta[event.key];
              if (!direction || busy) return;
              event.preventDefault();
              const step =
                (event.shiftKey ? 10 : 1) /
                frame.current!.getBoundingClientRect().height;
              move(
                { x: 0, y: 0 },
                { x: direction[0] * step, y: direction[1] * step },
              );
            }}
            onPointerDown={(event) => {
              if (busy || event.button !== 0 || pointers.current.size >= 2)
                return;
              event.currentTarget.setPointerCapture(event.pointerId);
              pointers.current.set(
                event.pointerId,
                framePoint(frame.current!, event),
              );
            }}
            onPointerMove={(event) => {
              const points = pointers.current;
              const start = points.get(event.pointerId);
              if (!start || busy) return;
              const next = framePoint(frame.current!, event);
              const other = [...points.values()].find(
                (point) => point !== start,
              );
              points.set(event.pointerId, next);
              if (!other) {
                move(start, next);
                return;
              }
              const before = Math.hypot(start.x - other.x, start.y - other.y);
              const after = Math.hypot(next.x - other.x, next.y - other.y);
              if (before && after)
                move(
                  midpoint(start, other),
                  midpoint(next, other),
                  after / before,
                );
            }}
            onPointerUp={release}
            onPointerCancel={release}
            onLostPointerCapture={release}
          >
            <div
              ref={frame}
              className={styles.frame}
              style={{
                width: `min(88cqw, ${ratio * 78}cqh)`,
                aspectRatio: ratio,
              }}
            >
              <img
                alt=""
                src={url}
                ref={image}
                style={style}
                draggable={false}
              />
            </div>
          </div>
          <div className={styles.zoom}>
            <Button
              type="text"
              aria-label={t("branding.zoomOut")}
              icon={<Minus size={17} />}
              disabled={busy || zoom <= minZoom}
              onClick={() => zoomTo((Math.round(zoom * 100) - 10) / 100)}
            />
            <input
              id="logo-zoom"
              type="range"
              min={minZoom * 100}
              max={maxZoom * 100}
              aria-label={t("branding.zoom")}
              aria-valuetext={String(Math.round(zoom * 100)) + "%"}
              value={Math.round(zoom * 100)}
              disabled={busy}
              onChange={(event) => zoomTo(event.target.valueAsNumber / 100)}
            />
            <Button
              type="text"
              aria-label={t("branding.zoomIn")}
              icon={<Plus size={17} />}
              disabled={busy || zoom >= maxZoom}
              onClick={() => zoomTo((Math.round(zoom * 100) + 10) / 100)}
            />
            <Button
              type="text"
              disabled={busy}
              icon={<RotateCcw size={14} />}
              onClick={() => {
                setError("");
                updateCrop(initialCrop(slot));
              }}
            >
              {t("branding.recenter")}
            </Button>
          </div>
        </div>
        <div className={styles.controls}>
          <p>{t("branding.cropHint")}</p>
          <div>
            <div className={styles.previewHeader}>
              <strong>{t("branding.preview")}</strong>
              <span>
                {size.width} × {size.height} px
              </span>
            </div>
            {mark ? (
              <div className={styles.icons}>
                {[16, 26, 56].map((side, index) => (
                  <div key={side}>
                    <div
                      className={styles.clip}
                      style={{ width: side, height: side }}
                    >
                      <img alt="" src={url} style={style} />
                    </div>
                    <span>
                      {t(
                        [
                          "branding.tabIcon",
                          "branding.sidebarIcon",
                          "branding.appIcon",
                        ][index],
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              [slot, slot === "light" ? "dark" : "light"].map((theme) => (
                <div key={theme} className={styles[theme]}>
                  <div
                    data-brand-row=""
                    data-aligned={!showVersion ? "true" : undefined}
                    className={cn(
                      styles.rail,
                      "relative flex min-w-0 shrink-0 items-center gap-1.5 pt-2 pr-2.5 pb-2 pl-3",
                      !showVersion && "h-12 items-center",
                    )}
                  >
                    <div
                      data-wordmark=""
                      className={cn(styles.clip, "block h-7 w-auto")}
                      style={{ aspectRatio: ratio }}
                    >
                      <img alt="" src={url} style={style} />
                    </div>
                    {showVersion && version && <span>v{version}</span>}
                    <PanelLeftClose size={16} aria-hidden />
                  </div>
                </div>
              ))
            )}
            <p>{t(mark ? "branding.iconHint" : "branding.sidebarHint")}</p>
            {mark && size.height < 512 && (
              <p className={styles.warning}>{t("branding.lowResolution")}</p>
            )}
          </div>
        </div>
      </div>
      {linked.length > 0 ? (
        <Checkbox
          disabled={busy}
          checked={!unlink}
          onChange={(e: { target: { checked?: boolean } }) =>
            setUnlink(!e.target.checked)
          }
        >
          {t("branding.follow", { slots: linked.join(" / ") })}
        </Checkbox>
      ) : (
        <div className={styles.scope}>
          {t("branding.scope", { slot: name })}
        </div>
      )}
      {error && (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      )}
    </Modal>
  );
}
