import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/ui";
import { cn } from "@octop/ui";
import { ImagePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";

import { ResourceAvatar } from "./ResourceAvatar";
import type { AvatarPreset, AvatarPresetCatalog } from "./types";
import { pickImageFile, validateAvatarFile } from "./validate";

export function ResourceAvatarPicker({
  imageUrl,
  presetId,
  presets,
  disabled = false,
  allowUpload = true,
  previewLarge = false,
  compact = false,
  renderPreview,
  renderPreset,
  onPick,
  onSelectPreset,
  onRemove,
}: {
  /** Uploaded / remote photo URL (wins over preset). */
  imageUrl?: string | null;
  /** Selected prefabricated icon id (``avatar_icon`` / ``icon_name`` / stem). */
  presetId?: string | null;
  presets: AvatarPresetCatalog;
  disabled?: boolean;
  allowUpload?: boolean;
  previewLarge?: boolean;
  compact?: boolean;
  /** Optional custom preview (e.g. expert avatar with accent colour). */
  renderPreview?: (args: {
    displayUrl: string | null;
    presetId: string | null;
    hasPhoto: boolean;
  }) => ReactNode;
  /** Optional custom tile content for the sample-icon grid. */
  renderPreset?: (args: {
    preset: AvatarPreset;
    index: number;
    selected: boolean;
  }) => ReactNode;
  onPick?: (file: File) => void | Promise<void>;
  onSelectPreset?: (presetId: string | null) => void | Promise<void>;
  onRemove?: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const presetGridId = useId();
  const presetButton = useRef<HTMLButtonElement>(null);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presetAvailable = presets.length > 0 && onSelectPreset;
  const [localPreview, setLocalPreview] = useState<string | null>(null);
  const localPreviewRef = useRef<string | null>(null);
  const displayUrl = localPreview ?? imageUrl ?? null;
  const hasPhoto = Boolean(displayUrl?.trim());

  useEffect(() => {
    return () => {
      if (localPreviewRef.current) URL.revokeObjectURL(localPreviewRef.current);
    };
  }, []);

  const replaceLocalPreview = (next: string | null) => {
    if (localPreviewRef.current) URL.revokeObjectURL(localPreviewRef.current);
    localPreviewRef.current = next;
    setLocalPreview(next);
  };

  return (
    <div
      className={cn(
        "mb-0 flex flex-col rounded-[14px] border border-border bg-background",
        compact ? "gap-2 p-2" : "gap-3 p-3",
      )}
    >
      <div className="flex items-center gap-3">
        {renderPreview ? (
          renderPreview({
            displayUrl,
            presetId: presetId ?? null,
            hasPhoto,
          })
        ) : (
          <ResourceAvatar
            url={displayUrl}
            icon={presetId}
            presets={presets}
            large={previewLarge}
          />
        )}
        {(allowUpload && onPick) || (compact && presetAvailable) ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {compact && presetAvailable && (
              <Button
                size="small"
                aria-expanded={presetsOpen}
                aria-controls={presetGridId}
                ref={presetButton}
                disabled={disabled}
                onClick={() => setPresetsOpen((open) => !open)}
              >
                {t("experts.avatarChoosePreset")}
              </Button>
            )}
            {allowUpload && onPick && (
              <Button
                size="small"
                icon={<ImagePlus size={14} />}
                disabled={disabled}
                onClick={() => {
                  void pickImageFile().then(async (file) => {
                    if (!file) return;
                    const err = validateAvatarFile(file, t);
                    if (err) {
                      message.error(err);
                      return;
                    }
                    replaceLocalPreview(URL.createObjectURL(file));
                    try {
                      await onPick(file);
                    } catch {
                      replaceLocalPreview(null);
                      if (compact) {
                        setPresetsOpen(false);
                        presetButton.current?.focus();
                      }
                    }
                  });
                }}
              >
                {hasPhoto
                  ? t("experts.avatarChange")
                  : t("experts.avatarUpload")}
              </Button>
            )}
            {hasPhoto && onRemove ? (
              <Button
                size="small"
                disabled={disabled}
                onClick={() => {
                  replaceLocalPreview(null);
                  void Promise.resolve(onRemove()).catch(() => undefined);
                }}
              >
                {t("experts.avatarRemove")}
              </Button>
            ) : null}
            {!compact && (
              <span className="text-xs text-muted-foreground">
                {t("experts.avatarHint")}
              </span>
            )}
          </div>
        ) : null}
      </div>
      {presets.length > 0 && onSelectPreset ? (
        <>
          {!compact && (
            <div className="text-xs text-muted-foreground">
              {t("adminUsers.avatarSamples")}
            </div>
          )}
          <div
            id={presetGridId}
            className="flex flex-wrap gap-2"
            style={compact && !presetsOpen ? { display: "none" } : undefined}
          >
            {presets.map((preset, index) => {
              const selected =
                !hasPhoto &&
                (index === 0
                  ? !presetId || presetId === preset.id
                  : presetId === preset.id);
              const label =
                index === 0
                  ? t("adminUsers.avatarDefault")
                  : preset.labelKey
                  ? t(preset.labelKey)
                  : preset.label ?? preset.id;
              const portrait = Boolean(preset.src);
              const plain =
                preset.tone === "plain" || (!portrait && !preset.bg);
              const PresetIcon = preset.Icon;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={cn(
                    "inline-flex cursor-pointer items-center justify-center border-2 border-transparent bg-transparent p-0 disabled:cursor-not-allowed disabled:opacity-50 [&_img]:block [&_img]:size-full [&_img]:rounded-lg [&_img]:object-cover",
                    plain
                      ? "size-11 overflow-hidden rounded-xl text-foreground/80 [&_svg]:size-[22px]"
                      : "size-9 rounded-[10px] [&_svg]:size-[18px]",
                    portrait &&
                      "overflow-hidden bg-muted/75 dark:bg-white/[0.12]",
                    portrait &&
                      !selected &&
                      "border-black/[0.08] dark:border-white/[0.16]",
                    selected &&
                      (plain
                        ? "border-primary text-primary shadow-[0_0_0_2px_color-mix(in_srgb,var(--primary)_24%,transparent)]"
                        : "border-primary shadow-[0_0_0_2px_color-mix(in_srgb,var(--primary)_24%,transparent)]"),
                  )}
                  style={
                    plain || portrait
                      ? undefined
                      : { background: preset.bg, color: preset.fg }
                  }
                  disabled={disabled}
                  aria-pressed={selected}
                  aria-label={label}
                  title={label}
                  onClick={() => {
                    replaceLocalPreview(null);
                    if (compact) {
                      setPresetsOpen(false);
                      presetButton.current?.focus();
                    }
                    void Promise.resolve(
                      onSelectPreset(index === 0 ? null : preset.id),
                    ).catch(() => undefined);
                  }}
                >
                  {renderPreset ? (
                    renderPreset({ preset, index, selected })
                  ) : portrait ? (
                    <img src={preset.src} alt="" />
                  ) : PresetIcon ? (
                    <PresetIcon size={plain ? 22 : 18} />
                  ) : null}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}
