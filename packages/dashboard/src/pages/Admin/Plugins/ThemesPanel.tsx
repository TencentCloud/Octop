import { useCallback, useEffect, useState } from "react";
import { Alert, Button, Modal, Spin, Tag, Upload, cn } from "@/ui";
import {
  Check,
  Download,
  Palette,
  Trash2,
  Upload as UploadIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import {
  themesApi,
  type ThemeItemView,
  type ThemesListView,
} from "../../../api/modules/themes";
import { apiErrorMessage } from "../../../utils/apiError";
import { TabPanelHeader } from "../../Settings/AdvancedSettings/TabPanelHeader";

function ThemeCard({
  theme,
  active,
  locked,
  previewUrl,
  onUse,
  onDelete,
  onPreview,
}: {
  theme: ThemeItemView;
  active: boolean;
  locked: boolean;
  previewUrl?: string;
  onUse: (theme: ThemeItemView) => void;
  onDelete: (theme: ThemeItemView) => void;
  onPreview: (theme: ThemeItemView, url: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <article
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card",
        active && "border-primary",
      )}
    >
      <button
        type="button"
        className="block w-full cursor-zoom-in border-0 bg-muted p-0 disabled:cursor-default"
        disabled={!previewUrl}
        onClick={() => previewUrl && onPreview(theme, previewUrl)}
      >
        {previewUrl ? (
          <img
            className="block aspect-[16/10] w-full bg-slate-900 object-cover"
            src={previewUrl}
            alt={theme.name}
          />
        ) : (
          <span className="block aspect-[16/10] w-full bg-slate-900" />
        )}
      </button>
      <div className="flex flex-1 flex-col gap-2 px-3.5 pt-3.5 pb-3">
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-2">
            <h4 className="m-0 text-[15px] leading-[1.4] font-semibold">
              {theme.name || theme.id}
            </h4>
            {active ? <Tag color="blue">{t("adminThemes.active")}</Tag> : null}
          </div>
          <p className="m-0 text-xs leading-[1.5] text-muted-foreground">
            {[
              theme.id,
              theme.version ? `v${theme.version}` : "",
              theme.author?.trim() || t("plugins.officialAuthor"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {theme.builtin || theme.description ? (
          <p className="m-0 text-[13px] leading-[1.5] text-muted-foreground">
            {theme.builtin
              ? t("adminThemes.builtinDescription")
              : theme.description}
          </p>
        ) : null}
        {!theme.has_preview ? (
          <p className="m-0 text-xs leading-[1.5] text-muted-foreground">
            {t("adminThemes.noScreenshot")}
          </p>
        ) : null}
        {theme.error ? (
          <p className="m-0 text-xs leading-[1.5] text-destructive">
            {theme.error}
          </p>
        ) : null}
        <div className="mt-auto flex justify-end gap-2 pt-2">
          <Button
            size="small"
            type={active ? "default" : "primary"}
            icon={<Check size={14} />}
            disabled={locked || active || !theme.valid}
            onClick={() => onUse(theme)}
          >
            {active ? t("adminThemes.inUse") : t("adminThemes.use")}
          </Button>
          {!theme.builtin ? (
            <Button
              size="small"
              danger
              icon={<Trash2 size={14} />}
              disabled={active}
              onClick={() => onDelete(theme)}
            >
              {t("adminThemes.delete")}
            </Button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export default function ThemesPanel() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [view, setView] = useState<ThemesListView | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [previewing, setPreviewing] = useState<{
    name: string;
    url: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setView(await themesApi.list());
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminThemes.loadFailed"), t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const themes = view?.themes ?? [];
    let cancelled = false;
    const created: string[] = [];
    void (async () => {
      const next: Record<string, string> = {};
      await Promise.all(
        themes.map(async (theme) => {
          try {
            const url = await themesApi.loadPreview(theme.id);
            created.push(url);
            next[theme.id] = url;
          } catch {
            // The card keeps an empty frame when the preview cannot be loaded.
          }
        }),
      );
      if (cancelled) {
        created.forEach((url) => URL.revokeObjectURL(url));
        return;
      }
      setPreviews(next);
    })();
    return () => {
      cancelled = true;
      created.forEach((url) => URL.revokeObjectURL(url));
      setPreviews({});
    };
  }, [view]);

  const applyTheme = async (theme: ThemeItemView) => {
    try {
      const updated = await themesApi.setActive(theme.id);
      setView(updated);
      Modal.confirm({
        title: t("adminThemes.appliedTitle"),
        content: t("adminThemes.appliedHint", { name: theme.name || theme.id }),
        okText: t("adminThemes.reload"),
        cancelText: t("adminThemes.later"),
        onOk: async () => {
          try {
            if ("serviceWorker" in navigator) {
              const regs = await navigator.serviceWorker.getRegistrations();
              await Promise.all(regs.map((reg) => reg.unregister()));
            }
            if ("caches" in window) {
              const keys = await caches.keys();
              await Promise.all(keys.map((key) => caches.delete(key)));
            }
          } catch {
            // Best-effort cache cleanup before reload.
          }
          window.location.reload();
        },
      });
    } catch (err) {
      message.error(apiErrorMessage(err, t("adminThemes.applyFailed"), t));
    }
  };

  const deleteTheme = (theme: ThemeItemView) => {
    Modal.confirm({
      title: t("adminThemes.deleteTitle", { name: theme.name || theme.id }),
      content: t("adminThemes.deleteHint"),
      okText: t("adminThemes.delete"),
      okButtonProps: { danger: true },
      cancelText: t("adminThemes.later"),
      onOk: async () => {
        try {
          const updated = await themesApi.remove(theme.id);
          setView(updated);
          message.success(
            t("adminThemes.deleted", { name: theme.name || theme.id }),
          );
        } catch (err) {
          message.error(apiErrorMessage(err, t("adminThemes.delete"), t));
          throw err;
        }
      },
    });
  };

  const locked = Boolean(view?.env_override);
  const themes = view?.themes ?? [];

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <TabPanelHeader
        icon={<Palette size={22} />}
        title={t("adminThemes.title")}
        description={t("adminThemes.description")}
        meta={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              icon={<Download size={14} />}
              loading={downloading}
              onClick={async () => {
                setDownloading(true);
                try {
                  await themesApi.downloadTemplate();
                } catch (err) {
                  message.error(
                    apiErrorMessage(err, t("adminThemes.downloadFailed"), t),
                  );
                } finally {
                  setDownloading(false);
                }
              }}
            >
              {t("adminThemes.downloadTemplate")}
            </Button>
            <Upload
              accept=".zip,application/zip"
              showUploadList={false}
              beforeUpload={async (file) => {
                setUploading(true);
                try {
                  const installed = await themesApi.upload(file);
                  message.success(
                    t("adminThemes.uploaded", {
                      name: installed.name || installed.id,
                    }),
                  );
                  await load();
                } catch (err) {
                  message.error(
                    apiErrorMessage(err, t("adminThemes.uploadFailed"), t),
                  );
                } finally {
                  setUploading(false);
                }
                return false;
              }}
            >
              <Button icon={<UploadIcon size={14} />} loading={uploading}>
                {t("adminThemes.upload")}
              </Button>
            </Upload>
          </div>
        }
      />
      <div className="min-w-0 flex-1">
        <Spin spinning={loading && !view}>
          {locked ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 16 }}
              message={t("adminThemes.envOverride", {
                name: view?.env_override,
              })}
            />
          ) : null}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <span className="text-[13px] text-muted-foreground">
                {t("adminThemes.totalCount", { count: themes.length })}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-4 max-md:grid-cols-1 max-md:gap-3">
            {themes.map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                active={theme.id === view?.active_theme}
                locked={locked}
                previewUrl={previews[theme.id]}
                onUse={(item) => void applyTheme(item)}
                onDelete={deleteTheme}
                onPreview={(item, url) =>
                  setPreviewing({ name: item.name || item.id, url })
                }
              />
            ))}
          </div>
          <Modal
            open={previewing !== null}
            title={previewing?.name}
            footer={null}
            width={860}
            onCancel={() => setPreviewing(null)}
          >
            {previewing ? (
              <img
                className="block w-full rounded-lg"
                src={previewing.url}
                alt={previewing.name}
              />
            ) : null}
          </Modal>
        </Spin>
      </div>
    </div>
  );
}
