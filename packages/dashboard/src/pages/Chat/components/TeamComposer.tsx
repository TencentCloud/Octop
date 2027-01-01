import { Activity, lazy, Suspense, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { MessageSquare, Network } from "lucide-react";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import { swarmApi, type SwarmRequest } from "@/api/modules/swarm";
import { queryKeys } from "@/query/queryKeys";
import { apiErrorMessage } from "@/utils/apiError";
import { message } from "@/utils/message";
import { sessionPathForAgent } from "../hooks/useChatSend";
import type { ChatPageViewProps } from "../ChatPageView";
import { canUseChatSwarm } from "./SwarmThread";

const Setup = lazy(async () => ({
  default: (await import("@/pages/Experts/components/SwarmPanel")).Setup,
}));

type TeamContext = Pick<
  ChatPageViewProps,
  | "activeAgent"
  | "isTeamChat"
  | "user"
  | "activeThreadId"
  | "chatInputRef"
  | "agentChatReady"
  | "composerSession"
  | "refreshHistory"
  | "fetchSessions"
  | "navigate"
  | "chatBasePath"
  | "effectiveWorkspaceId"
  | "isStreaming"
  | "hasPendingHitlPause"
  | "membersStillTalking"
  | "anchorWindowActive"
  | "historyLoading"
  | "historyRefreshing"
>;

export default function TeamComposer({
  outer,
  children,
}: {
  outer: TeamContext;
  children: ReactNode;
}) {
  const { activeAgent, user } = outer;
  if (!activeAgent || !user || !canUseChatSwarm(outer)) return children;
  return (
    <Modes
      key={JSON.stringify([
        user.id,
        activeAgent.agent_id,
        outer.activeThreadId,
        outer.effectiveWorkspaceId,
      ])}
      outer={outer}
      teamId={activeAgent.agent_id}
      userId={user.id}
    >
      {children}
    </Modes>
  );
}

function Modes({
  outer,
  teamId,
  userId,
  children,
}: {
  outer: TeamContext;
  teamId: string;
  userId: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [swarm, setSwarm] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [createdThreadId, setCreatedThreadId] = useState<string>();
  const busy = Boolean(
    outer.isStreaming ||
    outer.hasPendingHitlPause ||
    outer.membersStillTalking ||
    outer.anchorWindowActive ||
    outer.historyLoading ||
    outer.historyRefreshing ||
    outer.activeThreadId === "__pending__",
  );
  const start = useMutation({
    mutationFn: async (request: SwarmRequest) => {
      let threadId = outer.activeThreadId;
      if (!threadId && createdThreadId) {
        // The first start may have reached the server even if its response was lost.
        threadId = createdThreadId;
        const existing = await swarmApi.current(teamId);
        if (existing?.thread_id === threadId)
          return { threadId, board: existing };
      }
      if (!threadId) {
        const created = await octopThreadsApi.create(teamId, {
          workspaceId: outer.effectiveWorkspaceId,
        });
        threadId = created.thread_id;
        setCreatedThreadId(threadId);
      }
      const board = await swarmApi.start(teamId, request, threadId);
      return { threadId, board };
    },
    onSuccess: ({ threadId, board }) => {
      client.setQueryData(
        queryKeys.swarmRun(userId, teamId, threadId, board.run_id),
        board,
      );
      client.setQueryData(queryKeys.swarm(userId, teamId), board);
    },
    onError: (err) => message.error(apiErrorMessage(err, t("swarm.error"), t)),
  });
  function submit(request: SwarmRequest) {
    if (busy || start.isPending) return;
    start.mutate(request, {
      onSuccess: ({ threadId }) => {
        setSwarm(false);
        setDraft(undefined);
        void outer.fetchSessions(threadId);
        if (outer.activeThreadId)
          void outer.refreshHistory(threadId, { afterCurrent: true });
        else
          outer.navigate(
            sessionPathForAgent(teamId, threadId, outer.chatBasePath),
          );
      },
    });
  }
  function openBoard() {
    if (swarm) return;
    setDraft(outer.chatInputRef.current?.getDraftText?.() ?? "");
    setSwarm(true);
  }
  const button =
    "inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs";
  return (
    <>
      <div className="chat-input mb-1.5 shrink-0 px-(--chat-column-pad-x,24px) pt-2 max-md:px-3">
        <div className="mx-auto flex w-full max-w-(--chat-column-max,960px) items-center justify-between gap-2">
          <div
            role="group"
            aria-label={t("swarm.mode")}
            className="inline-flex shrink-0 gap-0.5 rounded-xl bg-muted p-0.5"
          >
            <button
              type="button"
              className={button}
              aria-pressed={!swarm}
              disabled={start.isPending}
              onClick={() => setSwarm(false)}
            >
              <MessageSquare size={14} aria-hidden />
              {t("swarm.chat")}
            </button>
            <button
              type="button"
              className={button}
              aria-pressed={swarm}
              onClick={openBoard}
            >
              <Network size={14} aria-hidden />
              {t("swarm.open")}
            </button>
          </div>
          {swarm && busy && (
            <span
              role="status"
              className="truncate text-xs text-muted-foreground"
            >
              {t("swarm.waitForChat")}
            </span>
          )}
        </div>
      </div>
      <Activity mode={swarm ? "hidden" : "visible"}>{children}</Activity>
      {draft !== undefined && (
        <Activity mode={swarm ? "visible" : "hidden"}>
          <div className="chat-input min-h-0 shrink px-(--chat-column-pad-x,24px) pb-3 max-md:px-3 max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <div className="mx-auto flex max-h-[min(60dvh,40rem)] w-full max-w-(--chat-column-max,960px) min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card px-3 py-2 text-sm shadow-(--shadow-surface) focus-within:border-(--border-strong)">
              <Suspense fallback={<p className="p-3">{t("common.loading")}</p>}>
                <Setup
                  teamId={teamId}
                  userId={userId}
                  chatDraft={draft}
                  start={submit}
                  pending={start.isPending}
                  disabled={busy}
                />
              </Suspense>
            </div>
          </div>
        </Activity>
      )}
    </>
  );
}
