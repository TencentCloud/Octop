import { useEffect, useState } from "react";
import { Button, Checkbox, Input, Switch, Tooltip } from "@octop/ui";
import { Crop, RotateCcw, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { brandingApi } from "../../../api/modules/appConfig";
import { ApiResponseError } from "../../../api/responseError";
import { brandImage, type LogoSlot } from "../../../api/modules/branding";
import {
  applyBranding,
  defaultBranding,
  useBranding,
  wordmark,
} from "../../../context/branding";
import { message } from "@/utils/message";
import { publicUrl } from "../../../utils/publicUrl";
import LogoCropDialog from "./LogoCropDialog";
import {
  initialCrop,
  maxLogoBytes,
  outputSize,
  readLogo,
  type LogoDraft,
} from "./logoCrop";
import styles from "./BrandingSection.module.less";

const slots = ["mark", "light", "dark"] as const;
const maxTitleLength = 64;
type Changes = Partial<Record<LogoSlot, LogoDraft | null>>;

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
  const [titleDraft, setTitleDraft] = useState<string>();
  const [reuse, setReuse] = useState<boolean>();
  const [error, setError] = useState<{ slot: LogoSlot; text: string }>();
  const [busy, setBusy] = useState<"check" | "save">();
  const [editing, setEditing] = useState<{
    slot: LogoSlot;
    draft: LogoDraft;
  }>();
  const originalUrl = usePreview(editing?.draft.source.file);
  const draft = {
    mark: usePreview(changes.mark?.file),
    light: usePreview(changes.light?.file),
    dark: usePreview(changes.dark?.file),
  };

  function hasImage(slot: LogoSlot) {
    return changes[slot] === undefined ? saved[slot] : Boolean(changes[slot]);
  }

  const custom = slots.some(hasImage);
  const canReuse =
    hasImage("mark") && (!hasImage("light") || !hasImage("dark"));
  const useMark = canReuse && (reuse ?? saved.use_mark);
  const showVersion = version ?? saved.show_version;
  const pageTitle = titleDraft ?? saved.page_title;
  const trimmedTitle = pageTitle.trim();
  const titleLength = Array.from(trimmedTitle).length;
  const titleTooLong = titleLength > maxTitleLength;
  const dirty =
    Object.keys(changes).length > 0 ||
    trimmedTitle !== saved.page_title ||
    showVersion !== saved.show_version ||
    useMark !== saved.use_mark;

  function inherits(slot: LogoSlot) {
    return slot !== "mark" && useMark && !hasImage(slot);
  }

  function preview(slot: LogoSlot) {
    const source = inherits(slot) ? "mark" : slot;
    if (hasImage(source))
      return (
        draft[source] ?? (saved[source] ? brandImage(saved, source) : undefined)
      );
    // These legacy URLs normally resolve to the saved brand. During a reset
    // preview, show the original file even before the change is published.
    const original =
      source === "mark"
        ? publicUrl("favico.svg")
        : wordmark(defaultBranding, source === "dark");
    return original + "?builtin=1";
  }

  function undo(slot: LogoSlot) {
    setError(undefined);
    setChanges((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });
  }

  function clearImage(slot: LogoSlot) {
    setError(undefined);
    setChanges((prev) => ({ ...prev, [slot]: null }));
  }

  async function select(slot: LogoSlot, file?: File) {
    if (!file) return;
    const name = t(`branding.${slot}`);
    const reject = (text: string) => setError({ slot, text });
    if (
      !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      !file.size
    ) {
      reject(t("branding.invalid", { slot: name }));
      return;
    }
    if (file.size > maxLogoBytes) {
      reject(t("branding.tooLarge", { slot: name }));
      return;
    }
    setBusy("check");
    try {
      const source = await readLogo(file);
      if (!source) {
        reject(t("branding.transparent", { slot: name }));
        return;
      }
      const { width, height } = source;
      if (Math.max(width, height) > 4096) {
        reject(t("branding.oversize", { slot: name, width, height }));
        return;
      }
      setError(undefined);
      const crop = initialCrop(slot);
      const next = { source, crop, file };
      if (crop.ratio !== width / height) {
        setEditing({ slot, draft: next });
        return;
      }
      setChanges((prev) => ({ ...prev, [slot]: next }));
    } catch {
      reject(t("branding.invalid", { slot: name }));
    } finally {
      setBusy(undefined);
    }
  }

  function discard() {
    setChanges({});
    setTitleDraft(undefined);
    setVersion(undefined);
    setError(undefined);
    setReuse(undefined);
  }

  async function save() {
    const data = new FormData();
    data.set("show_version", String(showVersion));
    if (trimmedTitle !== saved.page_title) data.set("page_title", trimmedTitle);
    const reset = slots.every((slot) => changes[slot] === null);
    if (reset) data.set("reset", "true");
    else if (useMark !== saved.use_mark) data.set("use_mark", String(useMark));
    for (const slot of slots) {
      const value = changes[slot];
      if (value) data.set(slot, value.file);
      else if (!reset && value === null) data.append("clear", slot);
    }
    setBusy("save");
    try {
      applyBranding(await brandingApi.save(data));
      discard();
      message.success({ key: "branding-saved", content: t("branding.saved") });
    } catch (error) {
      const invalidSlot =
        error instanceof ApiResponseError
          ? error.apiError?.details?.slot
          : undefined;
      const slot = slots.find((name) => name === invalidSlot);
      if (slot) {
        setError({
          slot,
          text: t("branding.invalid", { slot: t(`branding.${slot}`) }),
        });
      } else {
        message.error(t("branding.failed"));
      }
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section
      className={`mb-4 rounded-lg border border-border bg-background px-[18px] py-4 ${styles.section}`}
      aria-labelledby="branding-title"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className={styles.row}>
          <h4
            className="m-0 text-sm leading-[1.4] font-semibold text-foreground"
            id="branding-title"
          >
            {t("branding.title")}
          </h4>
          {custom && (
            <Button
              size="small"
              type="link"
              disabled={!!busy}
              onClick={() => {
                setError(undefined);
                setReuse(false);
                setChanges(
                  saved.revision ? { mark: null, light: null, dark: null } : {},
                );
              }}
            >
              {t("branding.reset")}
            </Button>
          )}
        </div>
        <p className="m-0 text-xs leading-normal text-muted-foreground">
          {t("branding.description")}
        </p>
      </div>
      <div className={styles.grid}>
        {slots.map((slot) => {
          const value = changes[slot];
          const name = t(`branding.${slot}`);
          return (
            <div key={slot} className={styles.slot}>
              <input
                id={`brand-${slot}`}
                hidden
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  void select(slot, event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                className={styles.upload}
                disabled={!!busy}
                aria-describedby={`brand-info-${slot}`}
                aria-invalid={error?.slot === slot}
                aria-errormessage={
                  error?.slot === slot ? "brand-error" : undefined
                }
                aria-label={t("branding.uploadLabel", {
                  slot: name,
                })}
                onClick={() =>
                  document.getElementById(`brand-${slot}`)?.click()
                }
              >
                <span className={styles[slot]}>
                  <img src={preview(slot)} alt={name} />
                </span>
                <span className={styles.label}>
                  <Upload size={14} aria-hidden />
                  {name}
                </span>
                <span className={styles.info} id={`brand-info-${slot}`}>
                  {t(
                    inherits(slot)
                      ? "branding.linked"
                      : value !== undefined
                        ? "branding.pending"
                        : hasImage(slot)
                          ? "branding.custom"
                          : "branding.builtin",
                  )}
                </span>
              </button>
              {value !== undefined && (
                <div className={styles.actions}>
                  {value && (
                    <Button
                      size="small"
                      type="text"
                      icon={<Crop size={14} />}
                      disabled={!!busy}
                      aria-label={t("branding.editTitle", { slot: name })}
                      onClick={() => setEditing({ slot, draft: value })}
                    >
                      {t("branding.adjust")}
                    </Button>
                  )}
                  <Button
                    size="small"
                    type="text"
                    disabled={!!busy}
                    aria-label={t("branding.undoLabel", { slot: name })}
                    onClick={() => undo(slot)}
                  >
                    {t("branding.undo")}
                  </Button>
                </div>
              )}
              {value === undefined && hasImage(slot) && (
                <Tooltip title={t("branding.clear", { slot: name })}>
                  <Button
                    className={styles.clear}
                    size="small"
                    icon={<RotateCcw size={13} />}
                    aria-label={t("branding.clear", {
                      slot: name,
                    })}
                    disabled={!!busy}
                    onClick={() => clearImage(slot)}
                  />
                </Tooltip>
              )}
            </div>
          );
        })}
      </div>
      {editing && originalUrl && (
        <LogoCropDialog
          slot={editing.slot}
          showVersion={showVersion}
          draft={editing.draft}
          url={originalUrl}
          linked={
            editing.slot === "mark"
              ? slots.filter(inherits).map((slot) => t(`branding.${slot}`))
              : []
          }
          onCancel={() => setEditing(undefined)}
          onApply={(value, unlink) => {
            setError(undefined);
            if (unlink) setReuse(false);
            setChanges((prev) => ({ ...prev, [editing.slot]: value }));
            setEditing(undefined);
          }}
        />
      )}
      {changes.mark &&
        outputSize(changes.mark.source, changes.mark.crop).height < 512 && (
          <p className={styles.warning}>{t("branding.lowResolution")}</p>
        )}
      {error && (
        <p role="alert" id="brand-error" className={styles.error}>
          {error.text}
        </p>
      )}
      <p className="m-0 text-xs leading-normal text-muted-foreground">
        {t("branding.requirements")}
      </p>
      {canReuse && (
        <Checkbox
          className={styles.reuse}
          disabled={!!busy}
          checked={useMark}
          onChange={(event: { target: { checked?: boolean } }) =>
            setReuse(Boolean(event.target.checked))
          }
        >
          {t("branding.reuse")}
        </Checkbox>
      )}
      <div className={styles.pageTitle}>
        <div>
          <label
            className="m-0 text-sm leading-[1.4] font-semibold text-foreground"
            htmlFor="brand-page-title"
          >
            {t("branding.pageTitle")}
          </label>
          <p
            id="brand-title-hint"
            aria-live="polite"
            className={
              titleTooLong
                ? styles.error
                : "m-0 text-xs leading-normal text-muted-foreground"
            }
          >
            {titleTooLong
              ? t("branding.pageTitleTooLong", {
                  length: titleLength,
                  max: maxTitleLength,
                })
              : t("branding.pageTitleHint", {
                  defaultTitle: t("app.pageTitle"),
                })}
          </p>
        </div>
        <Input
          id="brand-page-title"
          aria-describedby="brand-title-hint"
          aria-invalid={titleTooLong}
          allowClear
          disabled={!!busy}
          placeholder={t("app.pageTitle")}
          value={pageTitle}
          status={titleTooLong ? "error" : undefined}
          onChange={(event: { target: { value: string } }) =>
            setTitleDraft(event.target.value)
          }
        />
      </div>
      <div className={styles.version}>
        <div className="min-w-0 flex-1">
          <div
            id="brand-version-label"
            className="m-0 text-sm leading-[1.4] font-semibold text-foreground"
          >
            {t("branding.version")}
          </div>
          <p className="m-0 text-xs leading-normal text-muted-foreground">
            {t("branding.versionHint")}
          </p>
        </div>
        <Switch
          aria-labelledby="brand-version-label"
          checked={showVersion}
          disabled={!!busy}
          onChange={setVersion}
        />
      </div>
      <div className={styles.footer}>
        {dirty && (
          <Button disabled={!!busy} onClick={discard}>
            {t("branding.cancel")}
          </Button>
        )}
        <Button
          type="primary"
          disabled={!dirty || titleTooLong || !!busy}
          loading={busy === "save"}
          onClick={save}
        >
          {t("branding.save")}
        </Button>
      </div>
    </section>
  );
}
