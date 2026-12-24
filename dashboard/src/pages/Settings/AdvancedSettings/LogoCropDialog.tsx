import { useRef, useState, type CSSProperties } from "react";
import { Button, Checkbox, Modal, Segmented, Select } from "antd";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { LogoSlot } from "../../../api/modules/branding";
import {
  exportLogo,
  initialCrop,
  outputSize,
  placement,
  type LogoDraft,
} from "./logoCrop";
import styles from "./LogoCropDialog.module.less";

interface Props {
  slot: LogoSlot;
  draft: LogoDraft;
  url: string;
  linked: string[];
  onCancel: () => void;
  onApply: (value: LogoDraft, unlink: boolean) => void;
}

export default function LogoCropDialog({
  slot,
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
  const drag = useRef<{ id: number; x: number; y: number }>();
  const mark = slot === "mark";
  const { ratio, zoom, fit } = crop;
  const box = placement(source, crop);
  const size = outputSize(source, crop);
  const originalRatio = source.width / source.height;
  const ratios = [2, 3, 4, 5];
  const original =
    !mark &&
    originalRatio >= 2 &&
    originalRatio <= 5 &&
    !ratios.includes(originalRatio);
  const style: CSSProperties = {
    left: (box.left / ratio) * 100 + "%",
    top: box.top * 100 + "%",
    width: (box.width / ratio) * 100 + "%",
    height: box.height * 100 + "%",
  };

  function setCrop(next: LogoDraft["crop"]) {
    setError("");
    updateCrop(next);
  }

  function pan(dx: number, dy: number) {
    const height = frame.current!.getBoundingClientRect().height;
    setCrop({
      ...crop,
      x: box.offsetX + dx / height,
      y: box.offsetY + dy / height,
    });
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
              const move = delta[event.key];
              if (!move || busy) return;
              event.preventDefault();
              const step = event.shiftKey ? 10 : 1;
              pan(move[0] * step, move[1] * step);
            }}
            onPointerDown={(event) => {
              if (busy || !event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
              };
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              if (!start || start.id !== event.pointerId || busy) return;
              pan(event.clientX - start.x, event.clientY - start.y);
              start.x = event.clientX;
              start.y = event.clientY;
            }}
            onLostPointerCapture={() => {
              drag.current = undefined;
            }}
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
            <label htmlFor="logo-zoom">{t("branding.zoom")}</label>
            <input
              id="logo-zoom"
              type="range"
              min={fit ? 50 : 100}
              max={fit ? 100 : 300}
              value={Math.round(zoom * 100)}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.valueAsNumber / 100;
                setCrop({
                  ...crop,
                  zoom: next,
                  x: (box.offsetX * next) / zoom,
                  y: (box.offsetY * next) / zoom,
                });
              }}
            />
            <output htmlFor="logo-zoom">{Math.round(zoom * 100)}%</output>
            <Button
              size="small"
              type="text"
              disabled={busy}
              icon={<RotateCcw size={14} />}
              onClick={() => {
                setCrop(initialCrop(slot, source));
              }}
            >
              {t("branding.recenter")}
            </Button>
          </div>
        </div>
        <div className={styles.controls}>
          <div className={styles.ratio}>
            <strong>{t("branding.ratio")}</strong>
            {mark ? (
              <span>1:1</span>
            ) : (
              <Select
                aria-label={t("branding.ratio")}
                disabled={busy}
                value={ratio}
                options={[
                  ...(original
                    ? [
                        {
                          value: originalRatio,
                          label: t("branding.originalRatio"),
                        },
                      ]
                    : []),
                  ...ratios.map((value) => ({ value, label: value + ":1" })),
                ]}
                onChange={(value) =>
                  setCrop({ ...crop, ratio: value, zoom: 1, x: 0, y: 0 })
                }
              />
            )}
          </div>
          <div>
            <Segmented
              block
              disabled={busy}
              value={fit ? "fit" : "fill"}
              onChange={(value) =>
                setCrop({ ...crop, fit: value === "fit", zoom: 1, x: 0, y: 0 })
              }
              options={[
                { value: "fill", label: t("branding.fill") },
                { value: "fit", label: t("branding.fit") },
              ]}
            />
            <p>{t(fit ? "branding.fitHint" : "branding.fillHint")}</p>
          </div>
          <div>
            <div className={styles.ratio}>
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
                    className={styles.clip}
                    style={{
                      width: Math.min(160, 36 * ratio),
                      aspectRatio: ratio,
                    }}
                  >
                    <img alt="" src={url} style={style} />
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
          onChange={(e) => setUnlink(!e.target.checked)}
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
