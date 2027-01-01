import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Image } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { requestBlob } from "@/api/request";
import { isNotFoundApiError } from "@/utils/apiError";
import { asImageBlob, toMediaPreviewSource } from "@/utils/toolMediaBlocks";
import type { MediaKind } from "../utils/mediaKind";

const MEDIA_PREVIEW_FRAME_CLASS =
  "flex min-h-50 items-center justify-center p-4";

function guessVideoMime(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "webm") return "video/webm";
  if (ext === "mov" || ext === "m4v") return "video/quicktime";
  if (ext === "ogv") return "video/ogg";
  return "video/mp4";
}

function guessAudioMime(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "wav") return "audio/wav";
  if (ext === "ogg" || ext === "opus") return "audio/ogg";
  if (ext === "m4a" || ext === "aac") return "audio/mp4";
  if (ext === "flac") return "audio/flac";
  if (ext === "weba") return "audio/webm";
  return "audio/mpeg";
}

function MediaFallback({ label }: { label: string }) {
  return (
    <span className="block p-8 text-center text-[13px] text-muted-foreground">
      {label}
    </span>
  );
}

function useWorkspaceBlob(
  agentId: string | undefined,
  path: string,
  filename: string,
  toBlob: (blob: Blob, filename: string) => Blob,
  refreshToken = 0,
  fromWorkspace = true,
  fetchUrl?: string,
) {
  const [src, setSrc] = useState("");
  const objectUrlRef = useRef<string | undefined>(undefined);

  const apiPath = useMemo(() => {
    if (fetchUrl) return fetchUrl;
    const source = toMediaPreviewSource(path, {
      agentId: agentId ?? "",
      fromWorkspace,
    });
    return `/agents/${encodeURIComponent(
      agentId ?? "",
    )}/media/preview?${new URLSearchParams({ source }).toString()}`;
  }, [agentId, path, fromWorkspace, fetchUrl]);

  useLayoutEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const blob = await requestBlob(apiPath);
        if (cancelled) return;
        const objUrl = URL.createObjectURL(toBlob(blob, filename));
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
        }
        objectUrlRef.current = objUrl;
        setSrc(objUrl);
      } catch (err) {
        if (!cancelled) {
          setSrc(isNotFoundApiError(err) ? "missing" : "error");
        }
      }
    };

    // Keep the previous frame visible while refreshing; only clear on first load.
    if (!objectUrlRef.current) {
      setSrc("");
    }
    void load();

    return () => {
      cancelled = true;
    };
  }, [apiPath, filename, toBlob, refreshToken]);

  useLayoutEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = undefined;
      }
    };
  }, []);

  return src;
}

function WorkspaceImage({
  agentId,
  path,
  filename,
  refreshToken = 0,
  fromWorkspace = true,
  fetchUrl,
}: {
  agentId?: string;
  path: string;
  filename: string;
  refreshToken?: number;
  fromWorkspace?: boolean;
  fetchUrl?: string;
}) {
  const { t } = useTranslation();
  const src = useWorkspaceBlob(
    agentId,
    path,
    filename,
    asImageBlob,
    refreshToken,
    fromWorkspace,
    fetchUrl,
  );

  if (src === "missing") {
    return (
      <MediaFallback
        label={t(
          "workspace.fileMaybeDeleted",
          "未找到该文件（可能未生成或已被删除）",
        )}
      />
    );
  }

  if (src === "error") {
    return (
      <MediaFallback label={t("workspace.mediaLoadFailed", "无法加载预览")} />
    );
  }

  if (!src) {
    return <MediaFallback label="…" />;
  }

  return (
    <div className={MEDIA_PREVIEW_FRAME_CLASS}>
      <Image
        src={src}
        alt={filename}
        className="h-auto max-h-[min(70vh,640px)] w-auto max-w-full cursor-zoom-in rounded-lg object-contain"
      />
    </div>
  );
}

function WorkspaceVideo({
  agentId,
  path,
  filename,
  refreshToken = 0,
  fromWorkspace = true,
  fetchUrl,
}: {
  agentId?: string;
  path: string;
  filename: string;
  refreshToken?: number;
  fromWorkspace?: boolean;
  fetchUrl?: string;
}) {
  const { t } = useTranslation();
  const toBlob = useMemo(
    () => (blob: Blob, name: string) =>
      blob.type && blob.type !== "application/octet-stream"
        ? blob
        : new Blob([blob], { type: guessVideoMime(name) }),
    [],
  );
  const src = useWorkspaceBlob(
    agentId,
    path,
    filename,
    toBlob,
    refreshToken,
    fromWorkspace,
    fetchUrl,
  );

  if (src === "missing") {
    return (
      <MediaFallback
        label={t(
          "workspace.fileMaybeDeleted",
          "未找到该文件（可能未生成或已被删除）",
        )}
      />
    );
  }

  if (src === "error") {
    return (
      <MediaFallback label={t("workspace.mediaLoadFailed", "无法加载预览")} />
    );
  }

  if (!src) {
    return <MediaFallback label="…" />;
  }

  return (
    <div className={MEDIA_PREVIEW_FRAME_CLASS}>
      <video
        className="max-h-[min(70vh,640px)] max-w-full rounded-lg bg-black"
        src={src}
        controls
        preload="metadata"
        playsInline
      />
    </div>
  );
}

function WorkspaceAudio({
  agentId,
  path,
  filename,
  refreshToken = 0,
  fromWorkspace = true,
  fetchUrl,
}: {
  agentId?: string;
  path: string;
  filename: string;
  refreshToken?: number;
  fromWorkspace?: boolean;
  fetchUrl?: string;
}) {
  const { t } = useTranslation();
  const toBlob = useMemo(
    () => (blob: Blob, name: string) =>
      blob.type && blob.type !== "application/octet-stream"
        ? blob
        : new Blob([blob], { type: guessAudioMime(name) }),
    [],
  );
  const src = useWorkspaceBlob(
    agentId,
    path,
    filename,
    toBlob,
    refreshToken,
    fromWorkspace,
    fetchUrl,
  );

  if (src === "missing") {
    return (
      <MediaFallback
        label={t(
          "workspace.fileMaybeDeleted",
          "未找到该文件（可能未生成或已被删除）",
        )}
      />
    );
  }

  if (src === "error") {
    return (
      <MediaFallback label={t("workspace.mediaLoadFailed", "无法加载预览")} />
    );
  }

  if (!src) {
    return <MediaFallback label="…" />;
  }

  return (
    <div className={MEDIA_PREVIEW_FRAME_CLASS}>
      <audio
        className="w-[min(100%,480px)]"
        src={src}
        controls
        preload="metadata"
      />
    </div>
  );
}

export default function MediaPreview({
  agentId,
  path,
  kind,
  refreshToken = 0,
  fromWorkspace = true,
  fetchUrl,
}: {
  agentId?: string;
  path: string;
  kind: MediaKind;
  refreshToken?: number;
  /** Workspace tree paths use leading ``/`` as workspace-relative keys. */
  fromWorkspace?: boolean;
  fetchUrl?: string;
}) {
  const filename = path.split("/").filter(Boolean).pop() || path;

  switch (kind) {
    case "image":
      return (
        <WorkspaceImage
          agentId={agentId}
          path={path}
          filename={filename}
          refreshToken={refreshToken}
          fromWorkspace={fromWorkspace}
          fetchUrl={fetchUrl}
        />
      );
    case "video":
      return (
        <WorkspaceVideo
          agentId={agentId}
          path={path}
          filename={filename}
          refreshToken={refreshToken}
          fromWorkspace={fromWorkspace}
          fetchUrl={fetchUrl}
        />
      );
    case "audio":
      return (
        <WorkspaceAudio
          agentId={agentId}
          path={path}
          filename={filename}
          refreshToken={refreshToken}
          fromWorkspace={fromWorkspace}
          fetchUrl={fetchUrl}
        />
      );
    default:
      return null;
  }
}
