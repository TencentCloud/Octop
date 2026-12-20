import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  fetchPublicShare,
  type PublicShareView,
} from "@/api/modules/octopThreads";
import { isNotFoundApiError } from "@/utils/apiError";
import { primeServerTimezone } from "@/hooks/useServerTimezone";
import { VoiceOutputProvider } from "@/context/VoiceOutputContext";
import { convertHistoryMessages } from "../Chat/hooks/useChat";
import { groupConsecutiveAssistantMessages } from "../Chat/utils/messageGrouping";
import AssistantTurnView from "../Chat/components/AssistantTurnView";
import MessageBubble from "../Chat/components/MessageBubble";
import { Badge, Button, cn } from "@octop/ui";
import type { MessageGroup } from "../Chat/utils/messageGrouping";

const SPEAKER_CLASS = "mt-0 mb-1 text-xs leading-snug text-muted-foreground";
const NOTE_CLASS = "mt-0 mb-4 text-sm text-muted-foreground";
const STATE_CLASS = "mt-12 text-center text-muted-foreground";

type LoadState =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error" }
  | { kind: "ready"; view: PublicShareView };

function turnLabel(group: MessageGroup): string {
  const first = group.messages[0];
  if (!first) return "";
  if (first.role === "user") return first.author?.displayName?.trim() || "";
  return (
    group.messages
      .find((item) => item.speakerFace?.name)
      ?.speakerFace?.name?.trim() ||
    group.messages
      .find((item) => item.speakerAgentId)
      ?.speakerAgentId?.trim() ||
    ""
  );
}

export default function SharePage() {
  const { shareId = "" } = useParams();
  const { t } = useTranslation();
  const [state, setState] = useState<LoadState>({ kind: "loading" });

  const load = useCallback(async () => {
    if (!shareId) {
      setState({ kind: "missing" });
      return;
    }
    setState({ kind: "loading" });
    try {
      const view = await fetchPublicShare(shareId);
      setState({ kind: "ready", view });
    } catch (error) {
      setState({ kind: isNotFoundApiError(error) ? "missing" : "error" });
    }
  }, [shareId]);

  useEffect(() => {
    void load();
  }, [load]);

  const title =
    state.kind === "ready"
      ? state.view.title || t("chat.sharePage.fallbackTitle")
      : t("chat.sharePage.fallbackTitle");

  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);

  const groups = useMemo(() => {
    if (state.kind !== "ready") return [];
    primeServerTimezone(state.view.timezone);
    const faces = state.view.messages
      .filter((message) => message.role === "assistant")
      .map((message) => ({
        name: message.speaker_name || state.view.agent_name,
        iconUrl: message.speaker_icon_url ?? null,
        iconName: message.speaker_icon_name ?? null,
        color: message.speaker_color ?? null,
      }));
    const converted = convertHistoryMessages(
      state.view.messages.map((message) => ({
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        decision: message.decision,
        author:
          message.role === "user"
            ? {
                user_id: 1,
                display_name: message.author_name || t("chat.sharePage.user"),
                username: "",
                avatar_icon: message.author_avatar_icon || null,
                avatar_url: message.author_avatar_url || null,
              }
            : undefined,
      })),
    );
    let faceIdx = 0;
    let currentFace = faces[0] ?? {
      name: state.view.agent_name,
      iconUrl: null,
      iconName: null,
      color: null,
    };
    const messages = converted.map((message) => {
      if (message.role === "assistant") {
        currentFace = faces[faceIdx] ?? currentFace;
        faceIdx += 1;
        return { ...message, speakerFace: currentFace };
      }
      if (message.role === "tool") {
        return { ...message, speakerFace: currentFace };
      }
      return message;
    });
    return groupConsecutiveAssistantMessages(messages);
  }, [state, t]);

  return (
    <div className="fixed inset-0 overflow-auto bg-background text-foreground">
      <div className="box-border mx-auto w-[min(760px,100%)] px-6 pt-7 pb-16">
        <header className="mb-7 flex items-start justify-between gap-4">
          <div>
            <h1 className="m-0 text-2xl leading-tight font-semibold tracking-tight">
              {title}
            </h1>
            {state.kind === "ready" && state.view.agent_name ? (
              <p className="mt-1.5 mb-0 text-sm text-muted-foreground">
                {state.view.agent_name}
              </p>
            ) : null}
          </div>
          <Badge variant="outline" className="mt-1 flex-none rounded-full">
            {t("chat.sharePage.readonly")}
          </Badge>
        </header>

        {state.kind === "loading" ? (
          <p className={STATE_CLASS}>{t("common.loading", "加载中…")}</p>
        ) : null}

        {state.kind === "missing" ? (
          <p className={STATE_CLASS}>{t("chat.sharePage.notFound")}</p>
        ) : null}

        {state.kind === "error" ? (
          <div className={STATE_CLASS}>
            <p>{t("chat.sharePage.loadFailed")}</p>
            <Button variant="default" onClick={() => void load()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : null}

        {state.kind === "ready" ? (
          <VoiceOutputProvider>
            {!state.view.ready ? (
              <p className={NOTE_CLASS}>{t("chat.sharePage.preparing")}</p>
            ) : null}
            {state.view.truncated ? (
              <p className={NOTE_CLASS}>{t("chat.sharePage.truncated")}</p>
            ) : null}
            {groups.length === 0 ? (
              state.view.ready ? (
                <p className={STATE_CLASS}>{t("chat.sharePage.empty")}</p>
              ) : null
            ) : (
              <div className="flex min-w-0 flex-col gap-2">
                {groups.map((group) => {
                  const first = group.messages[0];
                  if (!first) return null;
                  const assistant =
                    group.isGroup ||
                    first.role === "assistant" ||
                    first.role === "tool";
                  const label = turnLabel(group);
                  return (
                    <section key={first.id} className="flex min-w-0 flex-col">
                      {label ? (
                        <div
                          className={cn(
                            SPEAKER_CLASS,
                            first.role === "user"
                              ? "mr-11.5 ml-0 text-right"
                              : "mr-0 ml-11.5",
                          )}
                        >
                          {label}
                        </div>
                      ) : null}
                      {assistant ? (
                        <AssistantTurnView
                          messages={group.messages}
                          readAloud={false}
                        />
                      ) : (
                        <MessageBubble message={first} readAloud={false} />
                      )}
                    </section>
                  );
                })}
              </div>
            )}
            <p className="mt-9 text-center text-xs text-muted-foreground">
              {t("chat.sharePage.footer")}
            </p>
            <div className={STATE_CLASS}>
              <Button variant="outline" onClick={() => void load()}>
                {t("chat.sharePage.refresh")}
              </Button>
            </div>
          </VoiceOutputProvider>
        ) : null}
      </div>
    </div>
  );
}
