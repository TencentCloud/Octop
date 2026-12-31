import { getApiUrl } from "@/api/config";
import { getAuthToken } from "@/api/request";
import { parseHarnessChunk } from "@/utils/parseHarnessChunk";
import { hasPendingHitl } from "../utils/pendingHitl";
import { type SessionStreamState } from "./sseHelpers";
import { emitStreamEvent } from "./chatStoreEvents";
import { sealInFlightAssistantMessages } from "./chatStoreFocus";
import { handleHarnessChunk } from "./chatStoreHarness";
import {
  appendErrorBubble,
  pendingCardSpeaker,
  resolveHitlPending,
} from "./chatStoreHitl";
import {
  beginStream,
  clearStreamActivity,
  clearStreamingFlags,
  getOrCreate,
  isLiveSocketOpen,
  markSpeakerLive,
  notify,
} from "./chatStoreRuntime";
import { liveSockets, pendingResumeBySession } from "./chatStoreState";

async function consumeSseResponse(
  state: SessionStreamState,
  sessionId: string,
  res: Response,
  controller: AbortController,
  finish: (skipRefresh?: boolean, keepPaused?: boolean) => void,
): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) {
    finish();
    return;
  }

  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nlIdx: number;
    while ((nlIdx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nlIdx).replace(/\r$/, "");
      buffer = buffer.slice(nlIdx + 1);
      if (!line) continue;
      const chunk = parseHarnessChunk(line);
      if (!chunk) continue;
      if (
        chunk.type === "done" &&
        chunk.steer_continuing === true &&
        isLiveSocketOpen(sessionId)
      ) {
        // What the user said goes on as a turn on the open socket, so this is
        // not the end: sealing here would keep the call the model never made.
        controller.abort();
        if (state.abortController === controller) state.abortController = null;
        return;
      }
      handleHarnessChunk(state, chunk, sessionId);
      if (chunk.type === "done" || chunk.type === "error") {
        controller.abort();
        const teamContinuing =
          chunk.type === "done" && chunk.team_member_continuing === true;
        const cronContinuing =
          chunk.type === "done" && chunk.cron_continuing === true;
        const hitlPaused = chunk.type === "done" && chunk.hitl_paused === true;
        finish(teamContinuing || cronContinuing || hitlPaused, hitlPaused);
        return;
      }
    }
  }

  if (buffer.length > 0) {
    const chunk = parseHarnessChunk(buffer);
    if (chunk) handleHarnessChunk(state, chunk, sessionId);
  }

  finish(false, hasPendingHitl(state.messages));
}

export async function resumeHitl(
  sessionId: string,
  agentId: string,
  threadId: string,
  decisions: Array<{ type: string; message?: string }>,
  onStreamEnd?: () => void,
  dismissed = false,
  hitlPolicy?: { mode: string; tools?: string[] },
  pendingId?: string,
): Promise<void> {
  const state = getOrCreate(sessionId);
  const live = liveSockets.get(sessionId);
  // The pause parks the dashboard socket as listen-only. Aborting it sends
  // cancel and streamEnd, which flushes messages the user queued during the
  // turn. Team rooms also keep that socket so the member answer can continue.
  const parkedListen =
    live?.listenOnly === true && live.ws.readyState === WebSocket.OPEN;
  const keepRoomListen = Boolean(state.isTeamRoom) && parkedListen;
  if (!parkedListen) {
    state.abortController?.abort();
  }
  const hitlStatus =
    dismissed || decisions.some((d) => d.type === "reject")
      ? "rejected"
      : "approved";
  const continuedSpeaker = keepRoomListen
    ? pendingCardSpeaker(state, pendingId)
    : undefined;
  const responseAnswer =
    hitlStatus === "approved"
      ? decisions
          .find((d) => d.type === "respond" && d.message?.trim())
          ?.message?.trim()
      : undefined;
  resolveHitlPending(state, hitlStatus, hitlPolicy, pendingId, responseAnswer);
  if (keepRoomListen) {
    // The member is still in this turn. Keep their bubble and the
    // "responding" indicator until their own done frame arrives.
    if (continuedSpeaker) markSpeakerLive(state, continuedSpeaker);
    notify(state);
  } else {
    beginStream(state, sessionId);
    notify(state);
    emitStreamEvent({ kind: "streamStart", sessionId });
  }

  const controller = new AbortController();
  state.abortController = controller;

  const headers: HeadersInit = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  const token = getAuthToken();
  if (token) {
    (headers as Record<string, string>).Authorization = `Bearer ${token}`;
  }

  let finished = false;
  const finish = (skipRefresh = false, keepPaused = false) => {
    if (finished) return;
    finished = true;
    pendingResumeBySession.delete(sessionId);
    if (state.abortController === controller) {
      state.abortController = null;
    }
    if (skipRefresh && keepRoomListen && !keepPaused) {
      if (continuedSpeaker) markSpeakerLive(state, continuedSpeaker);
      notify(state);
      return;
    }
    if (keepPaused) {
      clearStreamingFlags(state, { keepSteer: true });
      clearStreamActivity(sessionId);
      state.streamMsg = "";
      state.streamId = "";
      state.streamBlockType = "";
      sealInFlightAssistantMessages(state);
      notify(state);
      emitStreamEvent({ kind: "streamEnd", sessionId });
      return;
    }
    clearStreamingFlags(state);
    clearStreamActivity(sessionId);
    state.streamMsg = "";
    state.streamId = "";
    state.streamBlockType = "";
    sealInFlightAssistantMessages(state);
    notify(state);
    emitStreamEvent({ kind: "streamEnd", sessionId });
    // History reload now would replace the live member bubbles with a room
    // transcript that does not yet contain this answer.
    if (!skipRefresh) onStreamEnd?.();
  };

  try {
    const resumeUrl = agentId.startsWith("ws_")
      ? `/workspaces/${encodeURIComponent(agentId)}/chat/hitl/resume`
      : `/agents/${agentId}/chat/hitl/resume`;
    const res = await fetch(getApiUrl(resumeUrl), {
      method: "POST",
      headers,
      body: JSON.stringify({
        thread_id: threadId,
        decisions,
        ...(pendingId ? { pending_id: pendingId } : {}),
        ...(hitlPolicy ? { hitl_policy: hitlPolicy } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      appendErrorBubble(state, `HITL resume failed (${res.status})`);
      finish();
      return;
    }
    await consumeSseResponse(state, sessionId, res, controller, finish);
  } catch (err: unknown) {
    if ((err as Error).name === "AbortError") return;
    appendErrorBubble(state, (err as Error).message || "HITL resume error");
    finish();
  }
}
