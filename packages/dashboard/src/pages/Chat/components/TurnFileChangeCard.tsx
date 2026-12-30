import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { ChevronRight, FilePen, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, Modal, Spin, cn, message } from "@octop/ui";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useChatFilePreview } from "../ChatFilePreviewContext";
import { isWriteToolName } from "../constants";
import type { ChatMessage } from "../hooks/useChat";
import {
  checkpointLookup,
  checkpointMatchesGroup,
  fileChangeChipLabel,
  summarizeTurnFileChanges,
  type TurnFileChange,
} from "../utils/turnFileChanges";
import {
  fileCheckpointsApi,
  type RewindPreview,
  type TurnSummary,
} from "@/api/modules/fileCheckpoints";
import { apiErrorMessage } from "@/utils/apiError";

const OPEN_BROWSER_PROMPT_ACTIVE_CLASS =
  "border-[color-mix(in_srgb,var(--primary)_42%,transparent)] bg-[color-mix(in_srgb,var(--primary)_8%,var(--background))]";
const FILE_CHANGE_NAME_CLASS =
  "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";
const FILE_CHANGE_ROW_STATS_CLASS =
  "inline-flex shrink-0 gap-1.5 [font-variant-numeric:tabular-nums]";
const FILE_CHANGE_ADD_CLASS = "text-success";
const FILE_CHANGE_DEL_CLASS = "text-destructive";
const TURN_CHANGE_ACTION_CLASS =
  "pointer-events-auto cursor-pointer rounded-[6px] border border-border bg-background px-3 py-0.75 text-[12px] leading-normal text-foreground hover:border-primary hover:text-primary";
const TURN_REWIND_HINT_CLASS =
  "mt-0 mr-0 mb-1 ml-0 text-[12px] text-muted-foreground";
const TURN_REWIND_ROW_CLASS =
  "flex items-center justify-between gap-2 rounded-[6px] border border-border px-2.5 py-1.5 text-[12px]";

const FILE_CHANGE_PREVIEW = 4;
const EMPTY_SERVER_FILES: TurnSummary["files"] = [];
// Delay before retrying an empty summary right after a turn settles.
const SUMMARY_RETRY_MS = 800;

// The message list virtualizes turns, so scrolling remounts this card;
// cache summaries per turn (an empty summary is a cheap cached miss) so
// remounts do not re-hit the API. Cleared on rewind so the refreshed
// reverted state is authoritative again. Exported for tests to reset
// between cases; failures are never cached.
const TURN_SUMMARY_CACHE_MAX = 200;
interface Checkpoint {
  id: string;
  summary: TurnSummary;
}

export const turnSummaryCache = new Map<string, Checkpoint>();
const pendingSummaries = new Map<string, Promise<Checkpoint | null>>();

function cacheSummary(key: string, value: Checkpoint): void {
  turnSummaryCache.delete(key);
  turnSummaryCache.set(key, value);
  while (turnSummaryCache.size > TURN_SUMMARY_CACHE_MAX) {
    const oldest = turnSummaryCache.keys().next().value;
    if (oldest === undefined) break;
    turnSummaryCache.delete(oldest);
  }
}

function readSummary(
  key: string,
  agent: string,
  thread: string,
  id: string,
): Promise<Checkpoint | null> {
  const cached = turnSummaryCache.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = pendingSummaries.get(key);
  if (existing) return existing;
  const request = fileCheckpointsApi
    .turnSummary(agent, thread, id)
    .then((summary) => {
      // A resumed stream or rewind may already have invalidated this read.
      if (pendingSummaries.get(key) !== request) return null;
      return { id, summary };
    })
    .finally(() => {
      if (pendingSummaries.get(key) === request) pendingSummaries.delete(key);
    });
  pendingSummaries.set(key, request);
  return request;
}

function changeDir(displayPath: string): string {
  const parts = displayPath.replace(/\\/g, "/").split("/").filter(Boolean);
  parts.pop();
  return parts.length ? parts.join("/") + "/" : "";
}

/**
 * Files this reply wrote or edited: a collapsed summary bar
 * (``N files changed +A −D``) with an Undo action, expanding into per-file
 * rows. Review shows this turn's before→after diff; Open opens the file.
 * Once the turn ends the authoritative stats and undo state come from the
 * server-side checkpoints; while streaming the card estimates from the tool
 * arguments it has seen so far.
 */
export default function TurnFileChangeCard({
  messages,
  agentId,
  streaming = false,
  isLatestTurn = false,
  onOpenList,
}: {
  messages: ChatMessage[];
  agentId?: string | null;
  streaming?: boolean;
  /** True for the turn after the latest user message (live id resolution). */
  isLatestTurn?: boolean;
  onOpenList?: () => void;
}) {
  const { t } = useTranslation();
  const filePreview = useChatFilePreview();
  const threadId = filePreview?.threadId ?? null;
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const viewerId = useCurrentUser()?.id;
  const [checkpoint, setCheckpoint] = useState<
    (Checkpoint & { key: string }) | null
  >(null);
  const [revision, setRevision] = useState(0);
  const [rewindOpen, setRewindOpen] = useState(false);
  const [preview, setPreview] = useState<RewindPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  const summary = useMemo(
    () => summarizeTurnFileChanges(messages, agentId),
    [messages, agentId],
  );
  const fallbackCount = useMemo(() => {
    // Write tools and edited-file stamps only: media/attachment paths would
    // turn read-only turns (e.g. a browser screenshot) into false positives.
    const edited = new Set<string>();
    for (const m of messages) {
      for (const path of m.editedFiles ?? []) {
        if (path.trim()) edited.add(path.trim());
      }
    }
    // The two signals count different units (paths vs calls); take the
    // stronger one instead of summing.
    const writeCalls = messages.filter((m) =>
      isWriteToolName(m.toolData?.name),
    ).length;
    return Math.max(edited.size, writeCalls);
  }, [messages]);

  const messageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i].id;
    }
    return null;
  }, [messages]);

  // Scope cached and pending reads by viewer, including when changing accounts
  // without a full page reload. Rewinding affects all speakers in this thread.
  const threadPrefix = JSON.stringify([viewerId, threadId]) + ":";
  const key = threadPrefix + JSON.stringify([agentId, messageId]);
  const current = !streaming && checkpoint?.key === key ? checkpoint : null;
  const effectiveMessageId = current?.id ?? messageId;
  const serverSummary = current?.summary;
  const canCheckpoint = Boolean(agentId && threadId && effectiveMessageId);
  // New message objects on each render should not restart the request or timer.
  const matches = useEffectEvent((files: TurnSummary["files"]) =>
    checkpointMatchesGroup(files, messages, agentId),
  );
  const resolveLiveId = isLatestTurn && summary.files.length > 0;

  useEffect(() => {
    if (!agentId || !threadId || !messageId) return;
    const keyFor = (id: string) => threadPrefix + JSON.stringify([agentId, id]);
    if (streaming) {
      // Tool/HITL gaps can briefly settle a turn before all edits are in.
      const alias = turnSummaryCache.get(key)?.id;
      if (alias) turnSummaryCache.delete(keyFor(alias));
      turnSummaryCache.delete(key);
      pendingSummaries.delete(key);
      setCheckpoint(null);
      return;
    }

    let cancelled = false;
    let retryTimer: number | undefined;
    const load = async (retry = false) => {
      try {
        // A subagent's writes may be invisible to the client, so always read
        // the server summary, including for text-only history.
        const cached = turnSummaryCache.has(key);
        let value = await readSummary(key, agentId, threadId, messageId);
        if (cancelled || !value) return;
        // A live turn may still carry its client id. Only use another
        // checkpoint for Review/Undo when both sets of paths match exactly.
        if (!cached && resolveLiveId && !value.summary.files.length) {
          const latest = await fileCheckpointsApi.latestMessage(
            agentId,
            threadId,
          );
          if (cancelled) return;
          const id = latest.message_id;
          if (id && id !== messageId) {
            const candidate = await readSummary(
              keyFor(id),
              agentId,
              threadId,
              id,
            );
            if (cancelled || !candidate) return;
            if (matches(candidate.summary.files)) {
              cacheSummary(keyFor(id), candidate);
              value = candidate;
            }
          }
        }
        if (!cached && isLatestTurn && !retry && !value.summary.files.length) {
          // The done chunk can precede persistence; retry just the latest turn
          // once, starting the delay after this read (even on a slow server).
          retryTimer = window.setTimeout(
            () => void load(true),
            SUMMARY_RETRY_MS,
          );
        } else {
          cacheSummary(key, value);
        }
        setCheckpoint({ key, ...value });
      } catch {
        // Keep the estimate and leave failures uncached for remount.
        if (!cancelled) setCheckpoint(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
    };
  }, [
    agentId,
    threadId,
    messageId,
    key,
    threadPrefix,
    streaming,
    isLatestTurn,
    resolveLiveId,
    revision,
  ]);

  const serverFiles = serverSummary?.files ?? EMPTY_SERVER_FILES;
  const useServer = !streaming && serverFiles.length > 0;
  // Client-side file estimates are enough to show the changed-file card, but
  // Review and Undo require an authoritative server checkpoint. Without it,
  // the checkpoint endpoints correctly return "not found".
  const canReviewTurn = !canCheckpoint || useServer;
  const canRewindTurn = canCheckpoint && useServer;
  // Server stats are authoritative per checkpointed file, but rows the
  // client estimate detected without a checkpoint (sub-agent writes,
  // editedFiles entries) stay listed instead of silently disappearing.
  const displayFiles: TurnFileChange[] = useMemo(() => {
    if (!useServer) return summary.files;
    const lookup = checkpointLookup(serverFiles, agentId);
    const merged: TurnFileChange[] = [];
    const seen = new Set<string>();
    for (const row of summary.files) {
      const stats = lookup(row);
      if (!stats) {
        merged.push(row);
        continue;
      }
      if (seen.has(stats.path)) continue;
      seen.add(stats.path);
      merged.push({
        ...row,
        checkpointPath: stats.path,
        additions: stats.added,
        deletions: stats.removed,
        measured: true,
      });
    }
    for (const stats of serverFiles) {
      if (!seen.has(stats.path)) {
        merged.push({
          openPath: stats.path,
          displayPath: stats.path,
          checkpointPath: stats.path,
          agentId: agentId ?? null,
          additions: stats.added,
          deletions: stats.removed,
          measured: true,
          pending: false,
        });
      }
    }
    return merged;
  }, [useServer, summary, serverFiles, agentId]);
  const additions = displayFiles.reduce(
    (sum, f) => sum + (f.measured ? f.additions : 0),
    0,
  );
  const deletions = displayFiles.reduce(
    (sum, f) => sum + (f.measured ? f.deletions : 0),
    0,
  );
  const measured = additions + deletions > 0;
  const reverted = serverSummary?.reverted === true;

  const openTurnDiff = (row: TurnFileChange) => {
    // Review shows the turn-scoped diff in the right-side dock; the
    // checkpoint is keyed by the harness-recorded path, which can differ in
    // form from the display path.
    const path = row.checkpointPath ?? row.displayPath;
    if (!canCheckpoint) {
      filePreview?.openGitChange(path, agentId);
      return;
    }
    if (!canReviewTurn) {
      filePreview?.openFilePreview(row.openPath, row.agentId);
      return;
    }
    filePreview?.openTurnDiff(
      agentId!,
      threadId!,
      effectiveMessageId!,
      path,
      row.displayPath,
    );
  };

  const openRewind = async () => {
    if (!canCheckpoint) return;
    setRewindOpen(true);
    setPreviewLoading(true);
    setPreview(null);
    try {
      setPreview(
        await fileCheckpointsApi.rewindPreview(
          agentId!,
          threadId!,
          effectiveMessageId!,
        ),
      );
    } catch (err) {
      message.error(apiErrorMessage(err, t("git.opFailed")));
      setRewindOpen(false);
    } finally {
      setPreviewLoading(false);
    }
  };

  const canApplyPreview = preview?.can_apply === true;

  const applyRewind = async () => {
    if (!canCheckpoint || !canApplyPreview) return;
    setApplying(true);
    try {
      const res = await fileCheckpointsApi.rewindApply(
        agentId!,
        threadId!,
        effectiveMessageId!,
      );
      const blocked = res.blocked ?? [];
      if (blocked.length > 0) {
        message.warning(t("git.rewindBlocked", { count: blocked.length }));
        setPreview(null);
        void openRewind();
        return;
      }
      message.success(
        t("git.rewindApplied", {
          count: res.applied.length,
          defaultValue: "已回滚 {{count}} 个文件",
        }),
      );
      setRewindOpen(false);
      // Re-read the authoritative stats so the reverted badge appears and
      // the undo action disappears immediately; the cached pre-rewind
      // summary must not shadow the refresh.
      // Restoring this turn also discards files written by later turns,
      // so every cached summary in this thread may be stale.
      for (const cache of [turnSummaryCache, pendingSummaries]) {
        for (const entry of cache.keys()) {
          if (entry.startsWith(threadPrefix)) cache.delete(entry);
        }
      }
      setCheckpoint(null);
      setRevision((value) => value + 1);
    } catch (err) {
      message.error(apiErrorMessage(err, t("git.opFailed")));
    } finally {
      setApplying(false);
    }
  };

  if (displayFiles.length === 0 && fallbackCount === 0) {
    // Neither source knows about files: render nothing instead of a
    // placeholder with a wrong count. (The pending summary does not hide
    // the fallback button — that would flip the card height twice.)
    return null;
  }

  if (displayFiles.length === 0) {
    return (
      <button
        type="button"
        className={cn(
          "group/open-browser mt-1.5 inline-flex w-fit max-w-full cursor-pointer items-center gap-2 justify-self-start rounded-lg border border-border bg-card px-3.5 py-2 text-[13px] font-medium leading-[1.4] text-foreground shadow-xs transition-[color,background,border-color] duration-150 ease-[ease] hover:border-[color-mix(in_srgb,var(--foreground)_20%,var(--border))] hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
          streaming && OPEN_BROWSER_PROMPT_ACTIVE_CLASS,
        )}
        onClick={onOpenList}
        aria-label={t("chat.editFileCard", {
          count: Math.max(fallbackCount, 1),
        })}
      >
        <FilePen
          size={16}
          strokeWidth={2}
          className="shrink-0 text-primary"
          aria-hidden="true"
        />
        <span>
          {t("chat.editFileCard", { count: Math.max(fallbackCount, 1) })}
        </span>
        <ChevronRight
          size={14}
          className="shrink-0 text-muted-foreground transition-[transform,color] duration-150 ease-[ease] group-hover/open-browser:translate-x-0.5 group-hover/open-browser:text-foreground"
          aria-hidden="true"
        />
      </button>
    );
  }

  const visible = visibleFileChanges(displayFiles, showAll);
  const moreCount = displayFiles.length - visible.length;
  const summaryText = t("git.filesChanged", {
    count: displayFiles.length,
    defaultValue: "{{count}} 个文件变更",
  });

  return (
    <div
      className="mt-1.5 flex w-full max-w-full flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xs"
      data-testid="turn-change-card"
    >
      <div
        className={cn(
          "flex w-full cursor-pointer items-center gap-2 justify-self-stretch border-0 rounded-none bg-transparent px-3.5 py-2.25 text-[13px] font-semibold leading-[1.4] text-foreground transition-[color,background,border-color] duration-150 ease-[ease] hover:border-transparent hover:bg-accent hover:text-foreground hover:shadow-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
          streaming && OPEN_BROWSER_PROMPT_ACTIVE_CLASS,
        )}
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") setExpanded((v) => !v);
        }}
        aria-expanded={expanded}
      >
        <ChevronRight
          size={14}
          className={cn(
            "shrink-0 text-muted-foreground transition-[transform,color] duration-150 ease-[ease]",
            expanded && "rotate-90",
          )}
          aria-hidden="true"
        />
        <span className="font-semibold">{summaryText}</span>
        {measured && (
          <span className={FILE_CHANGE_ROW_STATS_CLASS}>
            <span className={FILE_CHANGE_ADD_CLASS}>+{additions}</span>
            <span className={FILE_CHANGE_DEL_CLASS}>−{deletions}</span>
          </span>
        )}
        {reverted && (
          <span
            className="ml-auto shrink-0 rounded bg-muted px-1.5 py-px text-[12px] text-muted-foreground"
            data-testid="turn-change-reverted"
          >
            {t("git.reverted", { defaultValue: "已撤销" })}
          </span>
        )}
        {canRewindTurn && !streaming && !reverted && (
          <button
            type="button"
            className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-primary"
            data-testid="turn-undo"
            onClick={(e) => {
              e.stopPropagation();
              void openRewind();
            }}
          >
            <Undo2 size={13} aria-hidden="true" />
            {t("git.rewindAction", "撤销本轮修改")}
          </button>
        )}
      </div>

      {expanded && (
        <ul className="m-0 flex w-full max-w-full flex-col items-stretch justify-self-start gap-0 border-t border-border p-0 list-none">
          {visible.map((file) => {
            const showStats =
              file.measured && file.additions + file.deletions > 0;
            const dir = changeDir(file.displayPath);
            return (
              <li
                key={`${file.agentId ?? ""} ${file.displayPath}`}
                className="w-full"
              >
                <div
                  className={cn(
                    "relative flex w-full cursor-pointer items-center gap-2 rounded-none border-0 bg-transparent px-3.5 py-1.75 hover:bg-accent hover:shadow-none",
                    streaming &&
                      file.pending &&
                      OPEN_BROWSER_PROMPT_ACTIVE_CLASS,
                  )}
                  data-testid="turn-change-row"
                >
                  <button
                    type="button"
                    className="group/row-main flex flex-1 min-w-0 cursor-pointer items-center gap-2 overflow-hidden border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] leading-[1.4] text-inherit after:absolute after:inset-0 after:content-[''] *:shrink-0"
                    title={file.displayPath}
                    onClick={() => void openTurnDiff(file)}
                  >
                    <FilePen
                      size={16}
                      strokeWidth={2}
                      className="shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span
                      className={cn(
                        FILE_CHANGE_NAME_CLASS,
                        "shrink! min-w-0 group-hover/row-main:text-primary",
                      )}
                    >
                      {fileChangeChipLabel(file.displayPath)}
                    </span>
                    <span className="min-w-0 shrink! overflow-hidden text-ellipsis whitespace-nowrap font-normal text-muted-foreground">
                      {dir}
                    </span>
                    {file.pending ? (
                      <span className="shrink-0 font-normal text-muted-foreground">
                        {t("chat.fileChangePending")}
                      </span>
                    ) : null}
                    {showStats ? (
                      <span className={FILE_CHANGE_ROW_STATS_CLASS}>
                        <span className={FILE_CHANGE_ADD_CLASS}>
                          +{file.additions}
                        </span>
                        <span className={FILE_CHANGE_DEL_CLASS}>
                          −{file.deletions}
                        </span>
                      </span>
                    ) : null}
                  </button>
                  <span className="pointer-events-none relative z-1 ml-auto inline-flex shrink-0 items-center gap-1.5 pl-2">
                    {canReviewTurn ? (
                      <button
                        type="button"
                        className={TURN_CHANGE_ACTION_CLASS}
                        onClick={() => void openTurnDiff(file)}
                      >
                        {t("git.turnReview", "查看本轮改动")}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={TURN_CHANGE_ACTION_CLASS}
                      onClick={() => {
                        if (filePreview) {
                          filePreview.openFilePreview(
                            file.openPath,
                            file.agentId,
                          );
                        } else {
                          onOpenList?.();
                        }
                      }}
                    >
                      {t("git.open", "打开")}
                    </button>
                  </span>
                </div>
              </li>
            );
          })}
          {moreCount > 0 ? (
            <li className="w-full">
              <button
                type="button"
                className="flex w-full max-w-full cursor-pointer items-center gap-2 justify-self-start rounded-none border-0 bg-transparent px-3.5 py-1.75 text-[13px] font-medium leading-[1.4] text-foreground transition-[color,background,border-color] duration-150 ease-[ease] hover:bg-accent hover:text-foreground hover:shadow-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
                onClick={() => setShowAll(true)}
              >
                {t("chat.fileChangeMore", { count: moreCount })}
              </button>
            </li>
          ) : null}
        </ul>
      )}

      <Modal
        title={t("git.rewindTitle", "回滚本轮文件更改")}
        open={rewindOpen}
        onCancel={() => setRewindOpen(false)}
        destroyOnHidden
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setRewindOpen(false)}>
              {t("common.cancel", "取消")}
            </Button>
            <Button
              type="primary"
              danger
              loading={applying}
              disabled={!canApplyPreview}
              onClick={() => void applyRewind()}
            >
              {t("git.rewindApply", "回滚")} ({preview?.safe.length ?? 0})
            </Button>
          </div>
        }
      >
        {previewLoading ? (
          <div className="flex justify-center py-4">
            <Spin />
          </div>
        ) : preview ? (
          <div className="flex flex-col gap-1.5">
            <p className={TURN_REWIND_HINT_CLASS}>
              {t(
                "git.rewindHint",
                "仅回滚自本轮后未被外部修改的文件；新建文件将被删除。",
              )}
            </p>
            {preview.safe.map((f) => (
              <div key={`s:${f.path}`} className={TURN_REWIND_ROW_CLASS}>
                <span className={FILE_CHANGE_NAME_CLASS}>{f.path}</span>
                <span className="shrink-0 text-success">
                  {t("git.rewindSafe", "可回滚")}
                </span>
              </div>
            ))}
            {preview.unsafe.map((f) => (
              <div key={`u:${f.path}`} className={TURN_REWIND_ROW_CLASS}>
                <span className={FILE_CHANGE_NAME_CLASS}>{f.path}</span>
                <span className="shrink-0 text-destructive">
                  {t("git.rewindUnsafe", "已被外部修改")}
                </span>
              </div>
            ))}
            {preview.ignored.map((f) => (
              <div key={`i:${f.path}`} className={TURN_REWIND_ROW_CLASS}>
                <span className={FILE_CHANGE_NAME_CLASS}>{f.path}</span>
                <span className="shrink-0 text-muted-foreground">
                  {t("git.rewindIgnored", { defaultValue: "已忽略" })}
                </span>
              </div>
            ))}
            {preview.safe.length === 0 &&
              preview.unsafe.length === 0 &&
              preview.ignored.length === 0 && (
                <div className={TURN_REWIND_HINT_CLASS}>
                  {t(
                    "git.rewindNoChanges",
                    "本轮没有可回滚的文件更改。此操作只会恢复本轮 AI 修改、且之后未被再次修改的文件。",
                  )}
                </div>
              )}
            {!canApplyPreview && preview.unsafe.length > 0 && (
              <p className={TURN_REWIND_HINT_CLASS}>
                {t("git.rewindCannotApply", {
                  defaultValue:
                    "有文件在本轮之后被修改，无法安全回滚；本次不会写入任何文件。",
                })}
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function visibleFileChanges(
  files: readonly TurnFileChange[],
  showAll: boolean,
): TurnFileChange[] {
  if (showAll || files.length <= FILE_CHANGE_PREVIEW) return [...files];
  const head = files.slice(0, FILE_CHANGE_PREVIEW);
  const pending = files
    .slice(FILE_CHANGE_PREVIEW)
    .filter((file) => file.pending);
  return [...head, ...pending];
}
