import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, Tooltip } from "@octop/ui";
import { ChevronDown, ChevronRight, Download, Info } from "lucide-react";
import { useTranslation } from "react-i18next";
import { message } from "@/utils/message";
import { requestBlob } from "@/api/request";
import { isNotFoundApiError } from "@/utils/apiError";
import { saveBlobAsFile } from "@/utils/saveBlobAsFile";
import { fileTreeIcon } from "@/utils/fileTreeIcon";
import {
  agentIdFromWorkspacePath,
  buildDockPathTree,
  collectDockFolderPaths,
  dockFileBasename,
  listDockFilePathsForTree,
  mergeDockExpandedFolders,
  toDockWorkspaceApiPath,
  type DockFileRef,
  type DockPathTreeNode,
} from "../utils/dockFilePath";

const DOCK_FILE_LIST_CLASS =
  "box-border flex flex-1 min-h-0 flex-col gap-2.5 overflow-hidden bg-background px-5 py-3";

interface ChatDockFileListProps {
  agentId: string;
  filePaths: Array<string | DockFileRef>;
  onOpenFile: (path: string, agentId?: string | null) => void;
  /** Map producer agent_id → display name (team file dock). */
  agentNameById?: Record<string, string>;
}

function FolderRow({
  node,
  depth,
  expanded,
  onToggle,
}: {
  node: DockPathTreeNode;
  depth: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="box-border flex min-h-8.5 w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent px-3 py-0.5 pl-2.5 text-left [font:inherit] text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
      style={{ paddingLeft: 10 + depth * 14 }}
      onClick={onToggle}
      aria-expanded={expanded}
      title={node.path}
    >
      {expanded ? (
        <ChevronDown size={15} strokeWidth={2} aria-hidden />
      ) : (
        <ChevronRight size={15} strokeWidth={2} aria-hidden />
      )}
      <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[13px] font-semibold">
        {node.name}
      </span>
    </button>
  );
}

function FileRow({
  node,
  depth,
  downloading,
  onOpen,
  onDownload,
  downloadLabel,
  agentLabel,
}: {
  node: DockPathTreeNode;
  depth: number;
  downloading: boolean;
  onOpen: () => void;
  onDownload: () => void;
  downloadLabel: string;
  agentLabel?: string;
}) {
  return (
    <div
      className="group/file-row relative box-border flex min-h-9 cursor-pointer items-center gap-2 px-2 py-0.5 pl-2.5 hover:bg-muted focus-within:bg-muted"
      style={{ paddingLeft: 10 + depth * 14 }}
    >
      <button
        type="button"
        className="inline-flex flex-1 min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left [font:inherit] text-foreground after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
        onClick={onOpen}
        title={agentLabel ? `${node.path} · ${agentLabel}` : node.path}
      >
        <span
          className="inline-flex size-4.5 shrink-0 items-center justify-center text-muted-foreground"
          aria-hidden
        >
          {fileTreeIcon(node.path, 15)}
        </span>
        <span className="flex flex-1 min-w-0 flex-col gap-px">
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[14px] font-medium">
            {dockFileBasename(node.path)}
          </span>
          {agentLabel ? (
            <span className="overflow-hidden text-ellipsis whitespace-nowrap text-[11px] font-normal text-muted-foreground">
              {agentLabel}
            </span>
          ) : null}
        </span>
      </button>
      <Tooltip title={downloadLabel}>
        <button
          type="button"
          className="relative z-1 ml-auto inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-border bg-background p-0 text-muted-foreground opacity-100 transition-[opacity,background,color] duration-120 ease-[ease] [@media(hover:hover)_and_(pointer:fine)]:pointer-events-none [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/file-row:pointer-events-auto group-hover/file-row:opacity-100 group-focus-within/file-row:pointer-events-auto group-focus-within/file-row:opacity-100 hover:not-disabled:border-[color-mix(in_srgb,var(--primary)_35%,transparent)] hover:not-disabled:bg-[color-mix(in_srgb,var(--primary)_8%,var(--background))] hover:not-disabled:text-primary focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-45"
          onClick={(e) => {
            e.stopPropagation();
            onDownload();
          }}
          disabled={downloading}
          aria-label={downloadLabel}
        >
          <Download size={15} strokeWidth={2} />
        </button>
      </Tooltip>
    </div>
  );
}

function TreeNodes({
  nodes,
  depth,
  expanded,
  toggle,
  downloading,
  onOpenFile,
  onDownload,
  downloadLabel,
  defaultAgentId,
  agentNameById,
  showAgentLabels,
}: {
  nodes: DockPathTreeNode[];
  depth: number;
  expanded: Set<string>;
  toggle: (path: string) => void;
  downloading: string | null;
  onOpenFile: (path: string, agentId?: string | null) => void;
  onDownload: (path: string, agentId?: string | null) => void;
  downloadLabel: string;
  defaultAgentId: string;
  agentNameById?: Record<string, string>;
  showAgentLabels: boolean;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.isDir) {
          const open = expanded.has(node.path);
          return (
            <div key={`d:${node.path}`}>
              <FolderRow
                node={node}
                depth={depth}
                expanded={open}
                onToggle={() => toggle(node.path)}
              />
              {open ? (
                <TreeNodes
                  nodes={node.children}
                  depth={depth + 1}
                  expanded={expanded}
                  toggle={toggle}
                  downloading={downloading}
                  onOpenFile={onOpenFile}
                  onDownload={onDownload}
                  downloadLabel={downloadLabel}
                  defaultAgentId={defaultAgentId}
                  agentNameById={agentNameById}
                  showAgentLabels={showAgentLabels}
                />
              ) : null}
            </div>
          );
        }
        const fileAgent = node.agentId || defaultAgentId;
        const downloadKey = `${fileAgent}\0${node.path}`;
        const agentLabel =
          showAgentLabels && fileAgent
            ? agentNameById?.[fileAgent] || fileAgent
            : undefined;
        return (
          <FileRow
            key={`f:${downloadKey}`}
            node={node}
            depth={depth}
            downloading={downloading === downloadKey}
            onOpen={() => onOpenFile(node.path, fileAgent)}
            onDownload={() => onDownload(node.path, fileAgent)}
            downloadLabel={downloadLabel}
            agentLabel={agentLabel}
          />
        );
      })}
    </>
  );
}

/**
 * PR-style path tree of tool-produced workspace files (no checkboxes / dates).
 */
export default function ChatDockFileList({
  agentId,
  filePaths,
  onOpenFile,
  agentNameById,
}: ChatDockFileListProps) {
  const { t } = useTranslation();
  const refs = useMemo(
    () => listDockFilePathsForTree(filePaths, agentId),
    [filePaths, agentId],
  );
  const showAgentLabels = useMemo(() => {
    const ids = new Set(
      refs.map((ref) => (ref.agentId || agentId || "").trim()).filter(Boolean),
    );
    if (ids.size > 1) return true;
    const only = [...ids][0];
    return Boolean(only && only !== agentId);
  }, [refs, agentId]);
  const tree = useMemo(() => buildDockPathTree(refs, agentId), [refs, agentId]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [downloading, setDownloading] = useState<string | null>(null);
  const seenFoldersRef = useRef<Set<string>>(new Set());

  // Expand newly appeared folders only; keep user collapse state.
  useEffect(() => {
    const folders = collectDockFolderPaths(tree);
    setExpanded((prev) => {
      const { expanded: next, seen } = mergeDockExpandedFolders(
        prev,
        folders,
        seenFoldersRef.current,
      );
      seenFoldersRef.current = seen;
      return next;
    });
  }, [tree]);

  const toggle = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const handleDownload = useCallback(
    async (path: string, fileAgentId?: string | null) => {
      const owner = (
        agentIdFromWorkspacePath(path) ||
        fileAgentId ||
        agentId ||
        ""
      ).trim();
      if (!owner || !path) return;
      const downloadKey = `${owner}\0${path}`;
      setDownloading(downloadKey);
      try {
        const blob = await requestBlob(
          `/agents/${encodeURIComponent(owner)}/workspace/download?path=${encodeURIComponent(
            toDockWorkspaceApiPath(path, owner),
          )}`,
        );
        await saveBlobAsFile(blob, dockFileBasename(path) || "download");
      } catch (err: unknown) {
        if (isNotFoundApiError(err)) {
          message.warning(
            t(
              "chat.dockFileMaybeDeleted",
              "该文件可能为处理过程中的临时文件，当前已经被删除。",
            ),
          );
          return;
        }
        message.error(
          (err instanceof Error ? err.message : String(err)) ||
            t("workspace.downloadFailed", "下载失败"),
        );
      } finally {
        setDownloading(null);
      }
    },
    [agentId, t],
  );

  const listHint = (
    <div
      className="m-0 flex shrink-0 items-start gap-2 rounded-lg border border-border bg-[color-mix(in_srgb,var(--muted)_88%,transparent)] px-3 py-2 text-[12px] leading-[1.55] text-muted-foreground"
      role="note"
    >
      <Info
        size={14}
        strokeWidth={2}
        className="mt-0.5 shrink-0 text-primary"
        aria-hidden
      />
      <p className="m-0 flex-1 min-w-0">
        {t(
          "chat.dockFileListHint",
          "当前仅列出执行过程中生成的文件，不代表最终一定存储，可能在处理结束后被大模型删除。",
        )}
      </p>
    </div>
  );

  if (refs.length === 0) {
    return (
      <div className={DOCK_FILE_LIST_CLASS}>
        {listHint}
        <div className="flex flex-1 min-h-0 items-center justify-center p-6">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t(
              "chat.dockFileListEmpty",
              "暂无工具生成或发送的文件",
            )}
          />
        </div>
      </div>
    );
  }

  const downloadLabel = t("common.download", "下载");

  return (
    <div className={DOCK_FILE_LIST_CLASS}>
      {listHint}
      <div className="flex-1 min-h-0 overflow-auto rounded-lg border border-border bg-card">
        <div className="sticky top-0 z-1 border-b border-border bg-[color-mix(in_srgb,var(--muted)_92%,transparent)] px-3 py-2 text-[13px] font-semibold text-muted-foreground">
          {t("chat.dockFileListCount", {
            count: refs.length,
            defaultValue: "{{count}} 个文件",
          })}
        </div>
        <div className="pt-1 pb-2">
          <TreeNodes
            nodes={tree}
            depth={0}
            expanded={expanded}
            toggle={toggle}
            downloading={downloading}
            onOpenFile={onOpenFile}
            onDownload={(p, aid) => void handleDownload(p, aid)}
            downloadLabel={downloadLabel}
            defaultAgentId={agentId}
            agentNameById={agentNameById}
            showAgentLabels={showAgentLabels}
          />
        </div>
      </div>
    </div>
  );
}
