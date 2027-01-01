import { useCallback, useState } from "react";
import { Download, Eye, Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";
import { downloadAuthFile } from "@/components/AuthFileDownloadLink";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { isDesktopShell } from "@/utils/desktopBridge";
import {
  agentIdFromWorkspacePath,
  canonicalizeMediaApiUrl,
  isDataUrl,
  needsAuthBlobFetch,
  workspacePathFromAccessUrl,
} from "@/utils/toolMediaBlocks";
import { getDocKind } from "../../Agent/Workspace/utils/docKind";
import { getMediaKind } from "../../Agent/Workspace/utils/mediaKind";
import { getModelKind } from "../../Agent/Workspace/utils/modelKind";
import { isProbablyText } from "../../Agent/Workspace/utils/fileKind";
import { useChatFilePreview } from "../ChatFilePreviewContext";

const FILE_ACTION_BTN_CLASS =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 text-muted-foreground transition-[color,background] duration-150 ease-[ease] hover:enabled:bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] hover:enabled:text-primary group-hover/file-card:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-60";

import { message as antMessage } from "@/utils/message";

/** Files the browser can render inline (vs. pure binary blobs). */
function isPreviewable(name: string): boolean {
  return (
    isProbablyText(name) ||
    getMediaKind(name) !== null ||
    getDocKind(name) !== null ||
    getModelKind(name) !== null
  );
}

/** Authenticated download card for chat / tool-result non-image files. */
export function MessageFileCard({
  url,
  filename,
  agentId,
  workspacePath,
}: {
  url: string;
  filename?: string;
  agentId?: string | null;
  workspacePath?: string;
}) {
  const { t } = useTranslation();
  const filePreview = useChatFilePreview();
  const [loading, setLoading] = useState(false);
  const effectiveUrl = canonicalizeMediaApiUrl(url, agentId);
  const needsAuth = needsAuthBlobFetch(effectiveUrl) || isDataUrl(effectiveUrl);
  const label = filename || effectiveUrl;

  const resolvedPath =
    workspacePath || workspacePathFromAccessUrl(effectiveUrl) || "";
  const effectiveAgentId =
    agentIdFromWorkspacePath(resolvedPath) ||
    agentIdFromWorkspacePath(effectiveUrl) ||
    agentId;
  const previewable = Boolean(
    resolvedPath && effectiveAgentId && isPreviewable(label) && filePreview,
  );

  const handleDownload = useCallback(async () => {
    if (!needsAuth) {
      if (isDesktopShell()) {
        setLoading(true);
        try {
          const res = await fetch(effectiveUrl);
          if (!res.ok) throw new Error("download failed");
          const blob = await res.blob();
          await saveBlobAsFile(blob, filename || "download");
        } catch {
          antMessage.error(t("chat.downloadFailed", "下载失败，请重试"));
        } finally {
          setLoading(false);
        }
        return;
      }
      const a = document.createElement("a");
      a.href = effectiveUrl;
      a.download = filename || "download";
      a.target = "_blank";
      a.rel = "noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    setLoading(true);
    try {
      await downloadAuthFile(effectiveUrl, { filename });
    } catch {
      antMessage.error(t("chat.downloadFailed", "下载失败，请重试"));
    } finally {
      setLoading(false);
    }
  }, [effectiveUrl, filename, needsAuth, t]);

  const openPreview = useCallback(() => {
    if (previewable && resolvedPath && filePreview) {
      filePreview.openFilePreview(resolvedPath, effectiveAgentId);
    }
  }, [previewable, resolvedPath, filePreview, effectiveAgentId]);

  return (
    <div className="group/file-card inline-flex min-h-9 w-fit max-w-full items-center gap-1 rounded-lg border border-border bg-card py-0.75 pr-1.5 pl-3.5 text-[13px] leading-[1.4] font-medium text-foreground shadow-xs transition-[color,background,border-color] duration-150 ease-[ease] hover:border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] hover:bg-accent hover:text-foreground">
      <div className="flex min-w-0 items-center gap-2">
        <Paperclip
          size={16}
          strokeWidth={2}
          className="shrink-0 text-primary"
          aria-hidden
        />
        <span
          className="overflow-hidden text-ellipsis whitespace-nowrap text-inherit"
          title={label}
        >
          {label}
        </span>
      </div>
      {previewable && (
        <button
          type="button"
          className={FILE_ACTION_BTN_CLASS}
          onClick={openPreview}
          title={t("common.preview")}
          aria-label={t("common.preview")}
        >
          <Eye size={15} strokeWidth={2} />
        </button>
      )}
      <button
        type="button"
        className={FILE_ACTION_BTN_CLASS}
        onClick={(e) => {
          e.stopPropagation();
          void handleDownload();
        }}
        disabled={loading}
        title={t("common.download")}
        aria-label={t("common.download")}
      >
        <Download size={15} strokeWidth={2} />
      </button>
    </div>
  );
}
