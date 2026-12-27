/**
 * Commit dialog — action list: Commit / Commit and push / Push.
 * An empty message is generated from the pending diffs by the host model.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { App, Button, Checkbox, Input, Modal, Tooltip, cn } from "@octop/ui";
import {
  CloudUpload,
  GitBranch,
  GitCommitHorizontal,
  LoaderCircle,
  Sparkles,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { gitApi, type GitStatus } from "@/api/modules/git";
import { workspacesApi } from "@/api/modules/workspaces";
import { apiErrorMessage } from "@/utils/apiError";

const COMMIT_ACTION_CLASS =
  "flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-[6px] border-0 bg-transparent px-2.5 py-2 text-left font-[inherit] text-[13px] text-foreground hover:enabled:bg-accent disabled:cursor-not-allowed disabled:opacity-45";

const COMMIT_ACTION_ICON_CLASS =
  "inline-flex w-4.5 justify-center text-muted-foreground";

interface GitCommitDialogProps {
  open: boolean;
  agentId: string;
  workspaceId?: string | null;
  status: GitStatus;
  streaming?: boolean;
  onClose: () => void;
  /** Called after a successful commit or push so the panel can refresh. */
  onDone: () => void;
}

export default function GitCommitDialog({
  open,
  agentId,
  workspaceId = null,
  status,
  streaming = false,
  onClose,
  onDone,
}: GitCommitDialogProps) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [text, setText] = useState("");
  const [includeUnstaged, setIncludeUnstaged] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [busy, setBusy] = useState<"commit" | "commitAndPush" | "push" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setText("");
    setIncludeUnstaged(true);
    setError(null);
    setBusy(null);
    setGenerating(false);
  }, [open]);

  const stagedCount = useMemo(
    () => status.files.filter((file) => file.staged).length,
    [status.files],
  );
  const selectedCount = includeUnstaged ? status.files.length : stagedCount;
  const canCommit = selectedCount > 0 && !streaming;

  const generate = useCallback(async (): Promise<string | null> => {
    setGenerating(true);
    setError(null);
    try {
      const result = workspaceId
        ? await workspacesApi.gitGenerateMessage(workspaceId, includeUnstaged)
        : await gitApi.generateMessage(agentId, includeUnstaged);
      setText(result.message);
      return result.message;
    } catch (err: unknown) {
      setError(apiErrorMessage(err, t("git.opFailed", "Git 操作失败")));
      return null;
    } finally {
      setGenerating(false);
    }
  }, [agentId, includeUnstaged, t, workspaceId]);

  const submit = useCallback(
    async (push: boolean) => {
      if (!canCommit) return;
      const action = push ? "commitAndPush" : "commit";
      setBusy(action);
      setError(null);
      try {
        let outgoing = text.trim();
        if (!outgoing) {
          const generated = await generate();
          if (!generated) return;
          outgoing = generated;
        }
        const result = workspaceId
          ? await workspacesApi.gitCommitAdvanced(workspaceId, {
              message: outgoing,
              include_unstaged: includeUnstaged,
              push,
            })
          : await gitApi.commitAdvanced(agentId, {
              message: outgoing,
              include_unstaged: includeUnstaged,
              push,
            });
        message.success(
          result.pushed
            ? t("git.commitDialog.committedAndPushed", {
                commit: result.commit,
                defaultValue: "已提交并推送 {{commit}}",
              })
            : t("git.commitDialog.committed", {
                commit: result.commit,
                defaultValue: "已提交 {{commit}}",
              }),
        );
        onDone();
        onClose();
      } catch (err: unknown) {
        setError(apiErrorMessage(err, t("git.opFailed", "Git 操作失败")));
      } finally {
        setBusy(null);
      }
    },
    [
      agentId,
      canCommit,
      generate,
      includeUnstaged,
      message,
      onClose,
      onDone,
      t,
      text,
    ],
  );

  const pushOnly = useCallback(async () => {
    setBusy("push");
    setError(null);
    try {
      const result = await gitApi.push(agentId);
      message.success(
        t("git.commitDialog.pushed", {
          branch: result.branch,
          defaultValue: "已推送 {{branch}}",
        }),
      );
      onDone();
      onClose();
    } catch (err: unknown) {
      setError(apiErrorMessage(err, t("git.opFailed", "Git 操作失败")));
    } finally {
      setBusy(null);
    }
  }, [agentId, message, onClose, onDone, t]);

  const actionDisabled = busy !== null || generating || streaming;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={560}
      style={{ maxWidth: "calc(100vw - 24px)" }}
      destroyOnHidden
      closable={false}
      className="p-0"
      classNames={{ body: "px-6 pt-5 pb-4" }}
      data-testid="git-commit-dialog"
    >
      <div className="flex items-center justify-between gap-3 px-0.5 pt-0 pb-3.5">
        <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <GitBranch size={13} aria-hidden /> {status.branch ?? "—"}
        </span>
        <span className="shrink-0 font-mono text-xs">
          <span className="shrink-0 text-[#1a7f37]">+{status.added}</span>{" "}
          <span className="shrink-0 text-[#cf222e]">−{status.removed}</span>
        </span>
      </div>

      <div className="relative [&_textarea]:resize-none [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:py-1 [&_textarea]:pr-9 [&_textarea]:pl-0.5 [&_textarea]:text-sm [&_textarea]:leading-[1.65] [&_textarea]:shadow-none [&_textarea]:focus:border-0 [&_textarea]:focus:shadow-none">
        <Input.TextArea
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t(
            "git.commitDialog.placeholder",
            "Commit message（留空自动生成）",
          )}
          autoSize={{ minRows: 6, maxRows: 12 }}
          disabled={actionDisabled}
          data-testid="git-commit-dialog-input"
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              void submit(false);
            }
          }}
        />
        <Tooltip
          title={
            text.trim()
              ? t("git.commitDialog.regenerate", "重新生成")
              : t("git.commitDialog.generate", "生成提交信息")
          }
        >
          <Button
            type="text"
            size="small"
            className="absolute top-1 right-1 text-muted-foreground"
            loading={generating}
            disabled={actionDisabled || selectedCount === 0}
            onClick={() => void generate()}
            aria-label={t("git.commitDialog.generate", "生成提交信息")}
            data-testid="git-commit-generate"
            icon={<Sparkles size={14} />}
          />
        </Tooltip>
      </div>

      <label className="flex cursor-pointer items-center gap-2 px-0.5 pt-3.5 pb-2.5 text-[13px] text-foreground">
        <Checkbox
          checked={includeUnstaged}
          disabled={actionDisabled || stagedCount === status.files.length}
          onChange={(event) => setIncludeUnstaged(event.target.checked)}
          data-testid="git-commit-include-unstaged"
        />
        <span>{t("git.commitDialog.includeUnstaged", "包含未暂存的更改")}</span>
        <span className="ml-auto text-muted-foreground">
          {t("git.commitDialog.fileCount", {
            count: selectedCount,
            defaultValue: "{{count}} 个文件",
          })}
        </span>
      </label>

      {error && (
        <div
          className="px-2.5 pt-1 pb-2 text-xs text-muted-foreground"
          data-testid="git-commit-error"
        >
          {error}
        </div>
      )}

      <div className="flex flex-col gap-px border-t border-border pt-1.5">
        <button
          type="button"
          className={cn(COMMIT_ACTION_CLASS, "bg-muted")}
          disabled={actionDisabled || !canCommit}
          onClick={() => void submit(false)}
          data-testid="git-action-commit"
        >
          <span className={COMMIT_ACTION_ICON_CLASS}>
            {busy === "commit" ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <GitCommitHorizontal size={15} />
            )}
          </span>
          <span>{t("git.commitDialog.commit", "提交")}</span>
          <kbd className="ml-auto font-mono text-[11px] text-muted-foreground">
            ⌘⏎
          </kbd>
        </button>
        <button
          type="button"
          className={COMMIT_ACTION_CLASS}
          disabled={actionDisabled || !canCommit}
          onClick={() => void submit(true)}
          data-testid="git-action-commit-push"
        >
          <span className={COMMIT_ACTION_ICON_CLASS}>
            {busy === "commitAndPush" ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <CloudUpload size={15} />
            )}
          </span>
          <span>{t("git.commitDialog.commitAndPush", "提交并推送")}</span>
        </button>
        <button
          type="button"
          className={COMMIT_ACTION_CLASS}
          disabled={actionDisabled}
          onClick={() => void pushOnly()}
          data-testid="git-action-push"
        >
          <span className={COMMIT_ACTION_ICON_CLASS}>
            {busy === "push" ? (
              <LoaderCircle size={15} className="animate-spin" />
            ) : (
              <CloudUpload size={15} />
            )}
          </span>
          <span>{t("git.commitDialog.push", "推送")}</span>
        </button>
      </div>
    </Modal>
  );
}
