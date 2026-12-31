/**
 * GitHistoryPanelContent — git log --graph history with merge lanes,
 * decorations and OpenPGP signature status (git %G?).
 */

import { useCallback, useEffect, useState } from "react";
import { Button, Spin, Tooltip, cn } from "@octop/ui";
import {
  History,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { gitApi, type GitHistoryRow } from "@/api/modules/git";
import { workspacesApi } from "@/api/modules/workspaces";
import { apiErrorMessage } from "@/utils/apiError";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDateTimeSeconds } from "@/utils/formatMessageTime";

const SIGNATURE_TONE_CLASS: Record<SignatureBadge["tone"], string> = {
  good: "text-[#1a7f37]",
  bad: "text-[#cf222e]",
  warn: "text-[#9a6700]",
  muted: "text-muted-foreground",
};

const HISTORY_GRID_COLS_CLASS =
  "grid grid-cols-[64px_52px_minmax(0,96px)_minmax(0,1fr)_92px_118px_58px] items-center gap-x-2 px-2";

const HISTORY_GRAPH_CLASS =
  "overflow-hidden font-mono whitespace-pre text-[#1a7f37]";

interface SignatureBadge {
  key: string;
  tone: "good" | "bad" | "warn" | "muted";
  Icon: typeof ShieldCheck;
}

const SIGNATURE_BADGES: Record<string, SignatureBadge> = {
  G: { key: "verified", tone: "good", Icon: ShieldCheck },
  B: { key: "bad", tone: "bad", Icon: ShieldX },
  U: { key: "unknown", tone: "warn", Icon: ShieldAlert },
  X: { key: "expired", tone: "warn", Icon: ShieldAlert },
  Y: { key: "expiredKey", tone: "warn", Icon: ShieldAlert },
  R: { key: "revoked", tone: "bad", Icon: ShieldX },
  E: { key: "missingKey", tone: "warn", Icon: ShieldAlert },
  N: { key: "unsigned", tone: "muted", Icon: ShieldAlert },
};

function SignatureBadgeView({ row }: { row: GitHistoryRow }) {
  const { t } = useTranslation();
  const status = row.signature ?? "N";
  const badge = SIGNATURE_BADGES[status] ?? SIGNATURE_BADGES.N;
  const Icon = badge.Icon;
  return (
    <Tooltip
      title={
        row.signer
          ? t(`git.history.signature.${badge.key}`, badge.key) +
            ` · ${row.signer}`
          : t(`git.history.signature.${badge.key}`, badge.key)
      }
    >
      <span
        className={cn(
          "inline-flex items-center gap-0.75 justify-self-start overflow-hidden text-[10px] whitespace-nowrap",
          SIGNATURE_TONE_CLASS[badge.tone],
        )}
        data-signature={status}
      >
        <Icon size={12} aria-hidden />
        {status !== "N" && (
          <span>{t(`git.history.signature.${badge.key}`, badge.key)}</span>
        )}
      </span>
    </Tooltip>
  );
}

function refsOf(row: GitHistoryRow): string[] {
  const raw = (row.refs ?? "").trim();
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export default function GitHistoryPanelContent({
  agentId,
  workspaceId = null,
}: {
  agentId: string;
  workspaceId?: string | null;
}) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const [rows, setRows] = useState<GitHistoryRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(
        workspaceId
          ? await workspacesApi.gitHistory(workspaceId, 80)
          : await gitApi.history(agentId, 80),
      );
    } catch (err: unknown) {
      setError(apiErrorMessage(err, t("workspace.readFailed", "读取失败")));
    } finally {
      setLoading(false);
    }
  }, [agentId, t, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="git-history"
    >
      <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
        <History size={14} aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
          {t("git.history.title", "提交历史")}
        </span>
        <Tooltip title={t("common.refresh")}>
          <Button
            size="small"
            icon={
              <RefreshCw
                size={13}
                className={loading ? "animate-spin" : undefined}
              />
            }
            onClick={() => void load()}
            aria-label={t("common.refresh")}
          />
        </Tooltip>
      </div>
      {loading && rows.length === 0 ? (
        <div className="flex justify-center p-8">
          <Spin />
        </div>
      ) : error ? (
        <div className="px-2.5 pt-1 pb-2 text-xs text-muted-foreground">
          {error}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto pt-1 pb-3 text-xs">
          {rows.map((row, index) =>
            !row.sha ? (
              <div
                key={`g:${index}`}
                className={cn(HISTORY_GRID_COLS_CLASS, "min-h-4.5 py-0")}
              >
                <span className={HISTORY_GRAPH_CLASS}>{row.graph}</span>
              </div>
            ) : (
              <div
                key={row.sha}
                className={cn(
                  HISTORY_GRID_COLS_CLASS,
                  "min-h-6 py-px hover:bg-accent",
                )}
                data-testid="git-history-row"
                data-sha={row.sha}
                data-signature={row.signature ?? "N"}
              >
                <span className={HISTORY_GRAPH_CLASS}>{row.graph}</span>
                <span className="shrink-0 font-mono text-[#8250df]">
                  {row.short}
                </span>
                <span className="flex min-w-0 gap-1 overflow-hidden">
                  {refsOf(row).map((ref) => (
                    <span
                      key={ref}
                      className="shrink-0 rounded-lg bg-[rgba(9,105,218,0.12)] px-1.5 py-0 text-[10px] text-[#0969da]"
                    >
                      {ref}
                    </span>
                  ))}
                </span>
                <span
                  className="min-w-0 truncate text-foreground"
                  title={row.subject ?? ""}
                >
                  {row.subject}
                </span>
                <span
                  className="min-w-0 truncate text-[11px] text-muted-foreground"
                  title={
                    row.author && row.author !== row.committer
                      ? `${t("git.history.author", "作者")}: ${row.author}`
                      : undefined
                  }
                >
                  {row.committer ?? row.author ?? ""}
                </span>
                <span className="text-right text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
                  {row.date
                    ? formatServerDateTimeSeconds(row.date, timeZone)
                    : ""}
                </span>
                <SignatureBadgeView row={row} />
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}
