import { useEffect, useState } from "react";
import { Button, Switch, Tooltip } from "antd";
import { Download, RotateCcw, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { brandingApi } from "../../../api/modules/appConfig";
import type { LogoSlot } from "../../../api/modules/branding";
import {
  applyBranding,
  brandMark,
  defaultBranding,
  useBranding,
  wordmark,
} from "../../../context/branding";
import { message } from "../../../utils/antdMessage";
import { publicUrl } from "../../../utils/publicUrl";
import { saveBlobAsFile } from "../../../utils/saveBlobAsFile";
import panel from "./AppConfigPanel.module.less";
import styles from "./BrandingSection.module.less";

const slots = ["mark", "light", "dark"] as const;
type Changes = Partial<Record<LogoSlot, File | null>>;

function usePreview(file?: File | null) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!file) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return file ? url : undefined;
}

export default function BrandingSection() {
  const { t } = useTranslation();
  const saved = useBranding();
  const [changes, setChanges] = useState<Changes>({});
  const [version, setVersion] = useState<boolean>();
  const [busy, setBusy] = useState<"save" | "download">();
  const reset = changes.mark === null;
  const custom = !reset && Boolean(changes.mark || saved.revision);
  const showVersion = version ?? saved.show_version;
  const dirty =
    Object.keys(changes).length > 0 || showVersion !== saved.show_version;
  const mark =
    usePreview(changes.mark) ?? (reset ? undefined : brandMark(saved));
  const light = usePreview(changes.light);
  const dark = usePreview(changes.dark);

  function hasOverride(slot: "light" | "dark") {
    return changes[slot] === undefined ? saved[slot] : Boolean(changes[slot]);
  }

  function preview(slot: LogoSlot) {
    if (slot === "mark") return mark ?? publicUrl("favico.svg");
    const uploaded = slot === "dark" ? dark : light;
    if (uploaded) return uploaded;
    if (!custom) return wordmark(defaultBranding, slot === "dark");
    return hasOverride(slot) ? wordmark(saved, slot === "dark") : mark;
  }

  function select(slot: LogoSlot, file?: File) {
    if (!file) return;
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      file.size > 2 * 1024 * 1024
    ) {
      message.error(t("branding.invalid"));
      return;
    }
    setChanges((prev) => ({ ...prev, [slot]: file }));
  }

  function discard() {
    setChanges({});
    setVersion(undefined);
  }

  async function save() {
    const data = new FormData();
    data.set("show_version", String(showVersion));
    if (reset) data.set("reset", "true");
    for (const slot of slots) {
      const value = changes[slot];
      if (value) data.set(slot, value);
      else if (!reset && value === null) data.append("clear", slot);
    }
    setBusy("save");
    try {
      applyBranding(await brandingApi.save(data));
      discard();
      message.success(t("branding.saved"));
    } catch (error) {
      message.error(
        t(
          (error as { status?: number })?.status === 400
            ? "branding.invalid"
            : "branding.failed",
        ),
      );
    } finally {
      setBusy(undefined);
    }
  }

  async function download() {
    setBusy("download");
    try {
      await saveBlobAsFile(await brandingApi.archive(), "octop-branding.zip");
    } catch {
      message.error(t("branding.downloadFailed"));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section
      className={`${panel.section} ${styles.section}`}
      aria-labelledby="branding-title"
    >
      <div className={panel.sectionHeader}>
        <div className={styles.row}>
          <h4 className={panel.sectionTitle} id="branding-title">
            {t("branding.title")}
          </h4>
          {custom && (
            <Button
              size="small"
              type="link"
              disabled={!!busy}
              onClick={() =>
                setChanges({ mark: null, light: null, dark: null })
              }
            >
              {t("branding.reset")}
            </Button>
          )}
        </div>
        <p className={panel.sectionHint}>{t("branding.description")}</p>
      </div>
      <div className={styles.grid}>
        {slots.map((slot) => (
          <div key={slot} className={styles.slot}>
            <input
              id={`brand-${slot}`}
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                select(slot, event.target.files?.[0]);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              className={styles.upload}
              disabled={!!busy || (slot !== "mark" && !custom)}
              aria-label={t("branding.uploadLabel", {
                slot: t(`branding.${slot}`),
              })}
              onClick={() => document.getElementById(`brand-${slot}`)?.click()}
            >
              <span className={styles[slot]}>
                <img src={preview(slot)} alt={t(`branding.${slot}`)} />
              </span>
              <span className={styles.label}>
                <Upload size={14} aria-hidden />
                {t(`branding.${slot}`)}
              </span>
            </button>
            {slot !== "mark" && custom && hasOverride(slot) && (
              <Tooltip title={t("branding.inherit")}>
                <Button
                  className={styles.inherit}
                  size="small"
                  icon={<RotateCcw size={13} />}
                  aria-label={t("branding.inherit")}
                  disabled={!!busy}
                  onClick={() =>
                    setChanges((prev) => ({ ...prev, [slot]: null }))
                  }
                />
              </Tooltip>
            )}
          </div>
        ))}
      </div>
      <p className={panel.sectionHint}>{t("branding.requirements")}</p>
      <div className={styles.version}>
        <div className={panel.enableText}>
          <div id="brand-version-label" className={panel.sectionTitle}>
            {t("branding.version")}
          </div>
          <p className={panel.sectionHint}>{t("branding.versionHint")}</p>
        </div>
        <Switch
          aria-labelledby="brand-version-label"
          checked={showVersion}
          disabled={!!busy}
          onChange={setVersion}
        />
      </div>
      <div className={styles.row}>
        <Tooltip title={t("branding.exportHint")}>
          <Button
            disabled={!!busy || !saved.revision || dirty}
            loading={busy === "download"}
            icon={<Download size={15} />}
            onClick={download}
          >
            {t("branding.download")}
          </Button>
        </Tooltip>
        <div className={panel.footerActions}>
          {dirty && (
            <Button disabled={!!busy} onClick={discard}>
              {t("branding.cancel")}
            </Button>
          )}
          <Button
            type="primary"
            disabled={!dirty || !!busy}
            loading={busy === "save"}
            onClick={save}
          >
            {t("branding.save")}
          </Button>
        </div>
      </div>
    </section>
  );
}
