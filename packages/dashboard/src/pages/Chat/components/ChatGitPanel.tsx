/**
 * ChatGitPanel — standalone git review panel for the chat dock: change list
 * on the left, unified diff on the right, quick actions and history on top.
 */

import { useCallback, useEffect, useState } from "react";
import { App, Button, Empty, Spin, Tooltip } from "@octop/ui";
import {
  ChevronDown,
  ChevronRight,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  History,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { gitApi, type GitCommitEntry, type GitDiff } from "@/api/modules/git";
import { workspacesApi } from "@/api/modules/workspaces";
import { apiErrorMessage } from "@/utils/apiError";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerIsoDateTime } from "@/utils/formatMessageTime";
import {
  useWorkspaceGit,
  type UseWorkspaceGitResult,
} from "../../Agent/Workspace/components/gitStatus";
import GitChangeList from "./GitChangeList";
import GitCommitDialog from "./GitCommitDialog";
import GitDiffView from "../../Agent/Workspace/components/GitDiffView";

interface GitDiffPaneProps {
  agentId: string;
  workspaceId?: string | null;
  path: string;
  staged: boolean;
}

function GitDiffPane({
  agentId,
  workspaceId = null,
  path,
  staged,
}: GitDiffPaneProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<GitDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    (workspaceId
      ? workspacesApi.gitDiff(workspaceId, path, staged)
      : gitApi.diff(agentId, path, staged)
    )
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(apiErrorMessage(err, t("workspace.readFailed", "读取失败")));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, path, staged, t, workspaceId]);

  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
        <span
          className="min-w-0 flex-1 truncate font-mono text-xs text-foreground"
          title={path}
        >
          {path}
          {staged ? ` · ${t("git.stagedLabel", "已暂存")}` : ""}
        </span>
      </div>
      {loading ? (
        <div className="flex justify-center p-8">
          <Spin />
        </div>
      ) : error ? (
        <div
          className="px-2.5 pt-1 pb-2 text-xs text-muted-foreground"
          data-testid="git-diff-error"
        >
          {error}
        </div>
      ) : (
        <GitDiffView diff={data?.diff ?? ""} truncated={data?.truncated} />
      )}
    </>
  );
}

interface ChatGitPanelProps {
  agentId: string;
  workspaceId?: string | null;
  streaming?: boolean;
  /** External focus request (e.g. message-stream Review): select this file. */
  focusPath?: string | null;
  /** Bumped on each focus request so a repeated path re-triggers selection. */
  focusSeq?: number;
  onOpenFile?: (path: string) => void;
  /** Open the full commit graph in a separate dock tab. */
  onOpenHistory?: () => void;
}

export default function ChatGitPanel({
  agentId,
  workspaceId = null,
  streaming = false,
  focusPath = null,
  focusSeq = 0,
  onOpenFile,
  onOpenHistory,
}: ChatGitPanelProps) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const timeZone = useServerTimezone();
  const git: UseWorkspaceGitResult = useWorkspaceGit(agentId, {
    enabled: true,
    streaming,
    workspaceId,
  });
  const [selected, setSelected] = useState<{
    path: string;
    staged: boolean;
  } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState<GitCommitEntry[] | null>(null);
  const [logLoading, setLogLoading] = useState(false);
  const [commitOpen, setCommitOpen] = useState(false);

  const { status, loading, error } = git;
  const isRepo = status?.is_repo ?? false;
  const gitOk = status?.git_available ?? true;

  // Drop the selection when the file no longer appears in the status list.
  useEffect(() => {
    if (!selected || !status) return;
    const stillThere = status.files.some(
      (f) => f.path === selected.path && f.staged === selected.staged,
    );
    if (!stillThere) setSelected(null);
  }, [status, selected]);

  // External focus requests (message-stream Review rows) select the file's
  // unstaged row first, falling back to the staged row.
  useEffect(() => {
    if (!focusPath || !status) return;
    const target = focusPath.replace(/^[\\/]+/, "");
    const unstaged = status.files.find((f) => f.path === target && !f.staged);
    const any = status.files.find((f) => f.path === target);
    const hit = unstaged ?? any;
    if (hit) {
      setSelected({ path: hit.path, staged: hit.staged });
    }
  }, [focusPath, focusSeq, status]);

  const loadLog = useCallback(async () => {
    setLogLoading(true);
    try {
      setLog(
        workspaceId
          ? await workspacesApi.gitLog(workspaceId, 20)
          : await gitApi.log(agentId, 20),
      );
    } catch {
      setLog([]);
    } finally {
      setLogLoading(false);
    }
  }, [agentId, workspaceId]);

  const runAct = useCallback(
    async (op: (agentId: string) => Promise<unknown>, okText?: string) => {
      const ok = await git.act(op);
      if (ok && okText) message.success(okText);
      if (!ok) message.error(t("git.opFailed", "Git 操作失败"));
    },
    [git, message, t],
  );

  if (!isRepo) {
    return (
      <div
        className="flex flex-1 items-center justify-center"
        data-testid="git-panel-empty"
      >
        <Empty
          description={
            error ??
            (!gitOk
              ? t("git.gitUnavailable", "服务器未安装 git")
              : t("git.notARepo", "当前工作区不是 Git 仓库"))
          }
        />
      </div>
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="git-panel"
    >
      <div
        className="border-b border-border bg-background"
        data-testid="git-tools-card"
      >
        <div className="flex min-h-10 items-center gap-2.5 px-3 py-1.5 leading-none">
          <span
            className="inline-flex shrink-0 items-center gap-1.5 text-[13px] leading-none text-foreground [&_svg]:block"
            title={status?.upstream ?? undefined}
            data-testid="git-tools-branch"
          >
            <GitBranch size={14} aria-hidden />
            <span className="max-w-40 truncate">{status?.branch ?? "—"}</span>
          </span>
          {status?.upstream && (
            <span
              className="shrink-0 text-[11px] leading-none text-muted-foreground tabular-nums"
              data-testid="git-tools-ahead"
            >
              ⇅{status.ahead}/{status.behind}
            </span>
          )}
          <span
            className="inline-flex shrink-0 items-center gap-1.5 border-l border-border pl-2.5 text-xs leading-none text-muted-foreground [&_svg]:block"
            data-testid="git-tools-changes"
          >
            <FileDiff size={13} aria-hidden />
            <span>{t("git.tools.changes", "Changes")}</span>
            <span className="shrink-0 font-mono text-xs">
              <span className="shrink-0 text-[#1a7f37]">
                +{status?.added ?? 0}
              </span>{" "}
              <span className="shrink-0 text-[#cf222e]">
                −{status?.removed ?? 0}
              </span>
            </span>
          </span>
          <span className="min-w-2 flex-1" />
          <Tooltip title={t("git.tools.commitOrPush", "Commit or push")}>
            <Button
              type="text"
              size="small"
              disabled={streaming}
              onClick={() => setCommitOpen(true)}
              aria-label={t("git.tools.commitOrPush", "Commit or push")}
              title={
                streaming ? t("git.writeDisabledWhileStreaming") : undefined
              }
              data-testid="git-commit-open"
              icon={<GitCommitHorizontal size={14} />}
            />
          </Tooltip>
          <Tooltip title={t("git.tools.history", "History")}>
            <Button
              type="text"
              size="small"
              onClick={() => onOpenHistory?.()}
              aria-label={t("git.tools.history", "History")}
              data-testid="git-history-open"
              icon={<History size={14} />}
            />
          </Tooltip>
          <Tooltip title={t("common.refresh")}>
            <Button
              size="small"
              icon={
                <RefreshCw
                  size={13}
                  className={loading ? "animate-spin" : undefined}
                />
              }
              onClick={() => void git.refresh()}
              aria-label={t("common.refresh")}
            />
          </Tooltip>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="w-75 shrink-0 overflow-auto border-r border-border">
          {status && (
            <GitChangeList
              status={status}
              streaming={streaming}
              selectedPath={selected?.path ?? null}
              selectedStaged={selected?.staged ?? false}
              onSelect={(path, staged) => setSelected({ path, staged })}
              onOpenFile={(path) => onOpenFile?.(path)}
              onStage={(path) =>
                void runAct(
                  (id) =>
                    workspaceId
                      ? workspacesApi.gitStage(workspaceId, [path])
                      : gitApi.stage(id, [path]),
                  t("git.staged"),
                )
              }
              onUnstage={(path) =>
                void runAct((id) =>
                  workspaceId
                    ? workspacesApi.gitUnstage(workspaceId, [path])
                    : gitApi.unstage(id, [path]),
                )
              }
              onDiscard={(path) =>
                void runAct((id) =>
                  workspaceId
                    ? workspacesApi.gitDiscard(workspaceId, [path])
                    : gitApi.discard(id, [path]),
                )
              }
            />
          )}
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-1 border-0 bg-transparent px-2.5 pt-1.5 pb-0.5 font-[inherit] text-[11px] font-semibold tracking-[0.04em] text-muted-foreground uppercase hover:text-muted-foreground"
            onClick={() => {
              setLogOpen((v) => !v);
              if (!logOpen && log === null) void loadLog();
            }}
            data-testid="git-log-toggle"
          >
            {logOpen ? (
              <ChevronDown size={12} strokeWidth={2} aria-hidden />
            ) : (
              <ChevronRight size={12} strokeWidth={2} aria-hidden />
            )}
            {t("git.recentCommits", "最近提交")}
          </button>
          {logOpen && (
            <div className="px-2.5 pt-0.5 pb-1.5">
              {logLoading ? (
                <div className="flex justify-center p-2">
                  <Spin size="small" />
                </div>
              ) : log && log.length > 0 ? (
                log.map((entry) => (
                  <div
                    key={entry.sha}
                    className="flex items-baseline gap-2 py-0.5 text-xs"
                  >
                    <span className="shrink-0 font-mono text-[#8250df]">
                      {entry.short}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {formatServerIsoDateTime(entry.date, timeZone)}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate text-muted-foreground"
                      title={entry.subject}
                    >
                      {entry.subject}
                    </span>
                  </div>
                ))
              ) : (
                <div className="p-2.5 text-xs text-muted-foreground">
                  {t("git.noCommits", "暂无提交")}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {selected ? (
            <GitDiffPane
              agentId={agentId}
              workspaceId={workspaceId}
              path={selected.path}
              staged={selected.staged}
            />
          ) : (
            <div
              className="p-2.5 text-xs text-muted-foreground"
              data-testid="git-diff-empty"
            >
              {t("git.pickFile", "选择文件以查看差异")}
            </div>
          )}
        </div>
      </div>

      {status && (
        <GitCommitDialog
          open={commitOpen}
          agentId={agentId}
          workspaceId={workspaceId}
          status={status}
          streaming={streaming}
          onClose={() => setCommitOpen(false)}
          onDone={() => {
            void git.refresh();
            if (logOpen) void loadLog();
            else setLog(null);
          }}
        />
      )}
    </div>
  );
}
