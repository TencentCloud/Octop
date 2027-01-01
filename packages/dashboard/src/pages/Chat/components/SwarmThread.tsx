import {
  createContext,
  lazy,
  Suspense,
  useContext,
  type ReactNode,
} from "react";
import { ownsSwarmTeam } from "@/pages/Experts/components/useSwarmBoard";
import type { ChatPageViewProps } from "../ChatPageView";

type Access = Pick<
  ChatPageViewProps,
  "activeAgent" | "isTeamChat" | "user" | "agentChatReady" | "composerSession"
>;
export function canUseChatSwarm({
  activeAgent,
  isTeamChat,
  user,
  agentChatReady,
  composerSession,
}: Access) {
  return Boolean(
    isTeamChat &&
    agentChatReady &&
    activeAgent &&
    user &&
    ownsSwarmTeam(activeAgent, user.id) &&
    composerSession?.owned !== false &&
    !composerSession?.contributed &&
    (!composerSession?.channelType ||
      composerSession.channelType === "dashboard"),
  );
}

export interface ThreadRun {
  teamId: string;
  userId: number;
  threadId: string;
  runId: string;
  hasReply: boolean;
  summary?: unknown;
  blocked: boolean;
  refresh: () => void;
}

type Context = Omit<ThreadRun, "runId" | "hasReply"> & {
  replies: Map<string, unknown>;
};
const Thread = createContext<Context | null>(null);
const Card = lazy(() => import("./SwarmProgress"));

export function SwarmThread({
  outer,
  children,
}: {
  outer: ChatPageViewProps;
  children: ReactNode;
}) {
  const { activeAgent, user, activeThreadId } = outer;
  if (!user || !activeAgent || !activeThreadId || !canUseChatSwarm(outer))
    return children;
  const replies = new Map(
    outer.messages
      .filter((m) => m.role === "assistant" && m.id.startsWith("swarm:"))
      .map((m) => [m.id, m.metadata?.swarm] as const),
  );
  return (
    <Thread
      value={{
        teamId: activeAgent.agent_id,
        userId: user.id,
        threadId: activeThreadId,
        replies,
        blocked: Boolean(
          outer.isStreaming ||
          outer.membersStillTalking ||
          outer.hasPendingHitlPause ||
          outer.anchorWindowActive ||
          outer.historyLoading ||
          outer.historyRefreshing,
        ),
        refresh: () =>
          void outer.refreshHistory(activeThreadId, { afterCurrent: true }),
      }}
    >
      {children}
    </Thread>
  );
}

export function SwarmMessage({ runId }: { runId: string }) {
  const thread = useContext(Thread);
  if (!thread) return null;
  return (
    <Suspense fallback={null}>
      <Card
        key={runId}
        {...thread}
        runId={runId}
        hasReply={thread.replies.has(`swarm:${runId}:assistant`)}
        summary={thread.replies.get(`swarm:${runId}:assistant`)}
      />
    </Suspense>
  );
}
