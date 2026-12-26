import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAgent } from "@/context/AgentContext";
import { useAgentThreadChat } from "@/hooks/useAgentThreadChat";
import { isSttAvailable, useVoiceInput } from "@/hooks/useVoiceInput";
import { useVoiceConfig } from "@/hooks/useVoiceConfig";
import {
  getActiveTurnId,
  sendSteerWhileBusy,
} from "@/pages/Chat/hooks/chatStoreSteer";
import {
  findPendingApproval,
  findPendingAsk,
} from "@/pages/Chat/utils/pendingHitl";
import { isDesktopShell } from "@/utils/desktopBridge";
import {
  liveControlExperts,
  liveTurn,
  pickExpert,
  transcriptDelta,
  type LivePhase,
} from "./liveControlModel";
import { useLiveControlSetup } from "./useLiveControlSetup";

const EXPERT_KEY = "octop:live-control-expert";
const THREAD_KEY = "octop:live-control-thread";
const RETRY_MS = 250;

/**
 * State behind the Live Control capsule. ``active`` is false while the capsule
 * is hidden: a running task goes on, listening stops.
 */
export function useLiveControl(active: boolean) {
  const { t } = useTranslation();
  const { agents, activeAgentId, agentsLoading } = useAgent((state) => ({
    agents: state.agents,
    activeAgentId: state.activeAgentId,
    agentsLoading: state.loading,
  }));
  const experts = useMemo(() => liveControlExperts(agents), [agents]);
  const [picked, setPicked] = useState<string | null>(() =>
    localStorage.getItem(EXPERT_KEY),
  );
  const agentId = pickExpert(experts, picked, activeAgentId);
  const expert = experts.find((item) => item.agent_id === agentId) ?? null;

  const setup = useLiveControlSetup(agentId, active);
  const chat = useAgentThreadChat(agentId, {
    hitlMode: "ask",
    pinKey: THREAD_KEY,
  });
  const { threadId, messages, isStreaming, send, resolveHitl, cancelStream } =
    chat;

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
    Boolean(agentId && threadId) && !setup.loading && setup.need === null;
  const canSend = ready && !approval;

  const connectors = setup.connectors;
  const deliver = useCallback(
    (text: string): boolean => {
      if (!threadId) return false;
      if (ask?.pendingId) {
        resolveHitl([{ type: "respond", message: text }], ask.pendingId);
        return true;
      }
      if (isStreaming) {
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
    [ask, connectors, isStreaming, resolveHitl, send, threadId],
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
  stopVoiceRef.current = stopVoice;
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
  if (agentsLoading || (agentId && (setup.loading || chat.booting)))
    phase = "loading";
  else if (!agentId || setup.need || setup.error) phase = "setup";
  else if (ask || approval) phase = "waiting";
  else if (isStreaming || queue.length) phase = "working";
  else if (recording) phase = "listening";
  else if (turn.error || chat.bootError) phase = "error";
  else if (turn.answered) phase = "done";
  else if (turn.steps.length) phase = "stopped";

  return {
    phase,
    experts,
    expert,
    selectExpert,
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
