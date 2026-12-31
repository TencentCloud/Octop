import { useEffect, useMemo, useState } from "react";
import { FileText, Folder, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Spinner } from "@octop/ui";
import { ApiResponseError } from "@/api/responseError";
import { loadWorkspaceMentionIndex } from "../utils/fileMention";
import { middleTruncateFilename } from "../utils/attachmentRules";

export interface SessionArtifactItem {
  path: string;
  filename?: string;
  agent_id?: string;
}

interface ComposerArtifactPickerProps {
  agentId?: string | null;
  sessionArtifacts?: SessionArtifactItem[];
  isRemoteOffline?: boolean;
  onSelectArtifact: (path: string, filename: string, isDir?: boolean) => void;
}

export function ComposerArtifactPicker({
  agentId,
  sessionArtifacts = [],
  isRemoteOffline = false,
  onSelectArtifact,
}: ComposerArtifactPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<Array<{ path: string; is_dir?: boolean }>>(
    [],
  );
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!agentId || isRemoteOffline) return;
    const controller = new AbortController();
    setLoading(true);
    setErrorMsg(null);
    void loadWorkspaceMentionIndex(agentId, controller.signal)
      .then((index) => {
        if (controller.signal.aborted) return;
        setFiles(index.paths);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (
          err instanceof ApiResponseError &&
          (err.status === 404 || err.status === 501)
        ) {
          setErrorMsg(
            t(
              "upload.remoteVersionOutdated",
              "远端主机版本过旧，请先更新远端主机",
            ),
          );
          return;
        }
        setErrorMsg(t("upload.artifactLoadFailed", "无法读取产物列表"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [agentId, isRemoteOffline, t]);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    const combined: Array<{ path: string; label: string; isDir: boolean }> = [];

    for (const art of sessionArtifacts) {
      const p = (art.path || "").trim();
      if (!p || seen.has(p)) continue;
      seen.add(p);
      const label = art.filename || p.split("/").pop() || p;
      combined.push({ path: p, label, isDir: false });
    }
    for (const f of files) {
      const p = (f.path || "").trim();
      if (!p || seen.has(p)) continue;
      seen.add(p);
      const label = p.split("/").pop() || p;
      combined.push({ path: p, label, isDir: Boolean(f.is_dir) });
    }

    if (!q) return combined.slice(0, 60);
    return combined
      .filter(
        (item) =>
          item.path.toLowerCase().includes(q) ||
          item.label.toLowerCase().includes(q),
      )
      .slice(0, 60);
  }, [files, query, sessionArtifacts]);

  if (isRemoteOffline) {
    return (
      <div
        data-picker-panel=""
        className="px-3 py-5 text-center text-xs text-muted-foreground"
      >
        {t("upload.remoteOffline", "已离线")}
      </div>
    );
  }

  return (
    <div data-picker-panel="" className="flex flex-col">
      <div data-picker-search="" className="relative px-2 pt-2 pb-1.5">
        <Search
          size={13}
          className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("upload.searchArtifacts", "搜索产物或工作区文件…")}
          className="h-8 w-full rounded-lg border border-border/60 bg-muted/40 pr-2.5 pl-7 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/50"
        />
      </div>

      <div
        data-picker-list=""
        className="flex max-h-64 flex-col gap-0.5 overflow-y-auto px-1.5 pb-1.5"
      >
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            {t("upload.loadingArtifacts", "正在加载…")}
          </div>
        ) : errorMsg ? (
          <div className="px-2 py-4 text-center text-xs text-muted-foreground">
            {errorMsg}
          </div>
        ) : items.length === 0 ? (
          <div className="px-2 py-4 text-center text-xs text-muted-foreground">
            {t("upload.noArtifacts", "暂无可添加的产物")}
          </div>
        ) : (
          items.map((item) => (
            <button
              key={item.path}
              type="button"
              onClick={() =>
                onSelectArtifact(item.path, item.label, item.isDir)
              }
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent"
            >
              {item.isDir ? (
                <Folder size={14} className="shrink-0 text-amber-500" />
              ) : (
                <FileText size={14} className="shrink-0 text-sky-500" />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">
                  {middleTruncateFilename(item.label, 36)}
                </span>
                <span className="truncate font-mono text-[10px] text-muted-foreground">
                  {item.path}
                </span>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
