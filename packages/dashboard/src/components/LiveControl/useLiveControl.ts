import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useAgent } from "@/context/AgentContext";
import { useAgentThreadChat } from "@/hooks/useAgentThreadChat";
import { isSttAvailable, useVoiceInput } from "@/hooks/useVoiceInput";
import { useVoiceConfig } from "@/hooks/useVoiceConfig";
import { getSnapshot } from "@/pages/Chat/hooks/chatStoreSession";
import {
  getActiveTurnId,
  onSteerRestore,
  sendSteerWhileBusy,
} from "@/pages/Chat/hooks/chatStoreSteer";
import {
  findPendingApproval,
  findPendingAsk,
} from "@/pages/Chat/utils/pendingHitl";
import { isDesktopShell } from "@/utils/desktopBridge";
import { LIVE_CONTROL_EXPERT_KEY } from "@/utils/liveControl";
import { isBridgeAgentId } from "@/utils/remoteExpert";
import {
  liveControlExperts,
  liveTurn,
  pickExpert,
  transcriptDelta,
  type LivePhase,
} from "./liveControlModel";
import { useCloudLink } from "./useCloudLink";
import { useLiveControlSetup } from "./useLiveControlSetup";

const EXPERT_KEY = LIVE_CONTROL_EXPERT_KEY;
const THREAD_KEY = "octop:live-control-thread";
const RETRY_MS = 250;

/**
 * State behind the Live Control capsule. ``active`` is false while the capsule
 * is hidden: a running task goes on, listening stops. ``cloud`` also offers
 * experts on connected clouds; they operate the desktop over there.
 */
export function useLiveControl(active: boolean, cloud = false) {
  const { t } = useTranslation();
  const { agents, activeAgentId, agentsLoading, refreshAgents } = useAgent(
    (state) => ({
      agents: state.agents,
      activeAgentId: state.activeAgentId,
      agentsLoading: state.loading,
      refreshAgents: state.refresh,
    }),
  );
  const experts = useMemo(
    () => liveControlExperts(agents, cloud),
    [agents, cloud],
  );
  const [picked, setPicked] = useState<string | null>(() =>
    localStorage.getItem(EXPERT_KEY),
  );
  // A cloud that is not connected must not hand the next sentence to an expert
  // on this computer.
  const cloudMissing =
    cloud &&
    isBridgeAgentId(picked) &&
    !experts.some((item) => item.agent_id === picked);
  const agentId = cloudMissing
    ? null
    : pickExpert(experts, picked, activeAgentId);
  const expert = experts.find((item) => item.agent_id === agentId) ?? null;

  const cloudOffline = cloudMissing || Boolean(expert?.bridge_disconnected);
  const link = useCloudLink(agentId ?? picked, active && cloud, refreshAgents);

  const setup = useLiveControlSetup(agentId, active && !cloudOffline);
  const chat = useAgentThreadChat(agentId, {
    hitlMode: "ask",
    pinKey: THREAD_KEY,
  });
  const {
    threadId,
    messages,
    isStreaming,
    send,
    resolveHitl,
    cancelStream,
    catchUp,
  } = chat;

  // The task over there went on while the link was down.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (cloudOffline) {
      wasOffline.current = true;
    } else if (wasOffline.current && threadId) {
      wasOffline.current = false;
      catchUp();
    }
  }, [catchUp, cloudOffline, threadId]);

  const ask = useMemo(() => findPendingAsk(messages), [messages]);
  const approval = useMemo(() => findPendingApproval(messages), [messages]);
  const turn = useMemo(
    () => liveTurn(messages, isStreaming),
    [messages, isStreaming],
  );

  // Said while the turn's socket was still connecting. Sending these as a new
  // turn would cancel the one that is starting.
  const [queue, setQueue] = useState<string[]>([]);
  const ready =
    Boolean(agentId && threadId) &&
    !cloudOffline &&
    !setup.loading &&
    setup.need === null;
  const canSend = ready && !approval;

  const connectors = setup.connectors;
  const deliver = useCallback(
    (text: string): boolean => {
      if (!threadId) return false;
      // Read the store, not the last render: the sentence before this one may
      // have just answered the question or started the turn.
      const live = getSnapshot(threadId);
      const pending = findPendingAsk(live.messages);
      if (pending?.pendingId) {
        resolveHitl([{ type: "respond", message: text }], pending.pendingId);
        return true;
      }
      if (live.isStreaming) {
        return (
          sendSteerWhileBusy(threadId, text, {
            expectedTurnId: getActiveTurnId(threadId) ?? undefined,
            idleTurn: { mcp_servers: connectors, surface: "live_control" },
          }) !== "no_socket"
        );
      }
      send(text, { mcpServers: connectors, surface: "live_control" });
      return true;
    },
    [connectors, resolveHitl, send, threadId],
  );

  const submit = useCallback(
    (raw: string) => {
      const text = raw.trim();
      if (!text || !canSend) return false;
      setQueue((current) => [...current, text]);
      return true;
    },
    [canSend],
  );

  // One item per pass: the first may start a turn that the next has to steer.
  useEffect(() => {
    if (!queue.length || !canSend) return;
    const attempt = () => {
      if (deliver(queue[0])) setQueue((current) => current.slice(1));
    };
    const timer = window.setTimeout(attempt, 0);
    const retry = window.setInterval(attempt, RETRY_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(retry);
    };
  }, [queue, canSend, deliver]);

  // A sentence right behind an answer can reach the server before the answer
  // does, and is turned down as "still waiting". Send it again.
  useEffect(
    () =>
      onSteerRestore((event) => {
        if (
          event.sessionId === threadId &&
          event.reason === "hitl_paused" &&
          event.text &&
          getSnapshot(threadId).isStreaming
        )
          setQueue((current) => [...current, event.text]);
      }),
    [threadId],
  );

  const { active: voiceConfig } = useVoiceConfig();
  const [notice, setNotice] = useState("");
  const [heard, setHeard] = useState("");
  const sentRef = useRef("");
  const voice = useVoiceInput({
    onStart: () => {
      sentRef.current = "";
      setHeard("");
      setNotice("");
    },
    onInterim: (text) => setHeard(transcriptDelta(sentRef.current, text)),
    onText: (text) => {
      const next = transcriptDelta(sentRef.current, text);
      setHeard("");
      if (!next || submit(next)) sentRef.current = text;
      else setHeard(next);
    },
    onNotice: setNotice,
  });

  // Chromium ships the speech API without its service, so it never works in
  // the desktop app.
  const voiceNeedsProvider = isDesktopShell() && voiceConfig.stt === "browser";
  const { recording, stop: stopVoice, toggle: toggleVoice } = voice;
  const toggleListening = useCallback(() => {
    if (voiceNeedsProvider) {
      setNotice(t("liveControl.voiceProvider"));
      return;
    }
    toggleVoice();
  }, [t, toggleVoice, voiceNeedsProvider]);

  useEffect(() => {
    if (!active && recording) void stopVoice();
  }, [active, recording, stopVoice]);
  const stopVoiceRef = useRef(stopVoice);
  useLayoutEffect(() => {
    stopVoiceRef.current = stopVoice;
  });
  useEffect(() => () => void stopVoiceRef.current(), []);

  const stop = useCallback(() => {
    setQueue([]);
    if (recording) void stopVoice();
    cancelStream();
  }, [cancelStream, recording, stopVoice]);

  const selectExpert = useCallback((id: string) => {
    localStorage.setItem(EXPERT_KEY, id);
    setQueue([]);
    setPicked(id);
  }, []);

  let phase: LivePhase = "idle";
  if (cloudOffline && !agentsLoading) phase = "setup";
  else if (agentsLoading || (agentId && (setup.loading || chat.booting)))
    phase = "loading";
  else if (!agentId || setup.need) phase = "setup";
  else if (ask || approval) phase = "waiting";
  else if (isStreaming || queue.length) phase = "working";
  // A failed check must not hide a task that is running.
  else if (setup.error) phase = "setup";
  else if (recording) phase = "listening";
  else if (turn.error || chat.bootError) phase = "error";
  else if (turn.answered) phase = "done";
  else if (turn.steps.length) phase = "stopped";

  return {
    phase,
    experts,
    expert,
    selectExpert,
    cloudOffline,
    link,
    setup,
    threadId,
    turn,
    bootError: chat.bootError,
    ask,
    approval,
    resolveHitl,
    canSend,
    running: isStreaming || queue.length > 0,
    submit,
    stop,
    startNew: chat.startNewThread,
    voice: {
      available: isSttAvailable() || voiceNeedsProvider,
      recording,
      transcribing: voice.transcribing,
      toggle: toggleListening,
      heard,
    },
    notice,
    dismissNotice: useCallback(() => setNotice(""), []),
  };
}

export type LiveControlState = ReturnType<typeof useLiveControl>;
