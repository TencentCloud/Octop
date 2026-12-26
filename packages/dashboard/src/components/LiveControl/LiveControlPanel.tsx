/**
 * The Live Control capsule: say or type what to do, watch the current step,
 * correct it on the way. Hosted by the desktop app's floating window and by
 * the remote desktop page, so nothing here may open a popover: the floating
 * window is exactly as tall as this panel and would clip it.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowUp,
  Check,
  ChevronDown,
  CircleAlert,
  Keyboard,
  Loader2,
  MessageSquare,
  Mic,
  Plus,
  Square,
  X,
} from "lucide-react";
import { Button, cn } from "@octop/ui";
import AskQuestionCard from "@/components/hitl/AskQuestionCard";
import HitlApprovalCard from "@/components/hitl/HitlApprovalCard";
import { ExpertIcon } from "@/components/iconForName";
import LazyMarkdown from "@/components/Markdown/LazyMarkdown";
import {
  resolveDeferredToolLabel,
  resolveToolLabel,
  useToolDisplayNames,
} from "@/hooks/useToolDisplayNames";
import { DESKTOP_DRAG_REGION_CLASS } from "@/utils/desktopChrome";
import type { LivePhase, LiveStep } from "./liveControlModel";
import type { LiveControlState } from "./useLiveControl";

const ICON_BUTTON_CLASS =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-(--focus-accent) disabled:cursor-default disabled:opacity-40";

const PHASE_RING: Record<LivePhase, string> = {
  loading: "ring-border",
  setup: "ring-border",
  idle: "ring-border",
  done: "ring-border",
  stopped: "ring-border",
  listening: "ring-(--focus-accent)/60",
  working: "ring-(--focus-accent)/60",
  waiting: "ring-(--fn-color-warning)/70",
  error: "ring-destructive/50",
};

const PHASE_DOT: Record<LivePhase, string> = {
  loading: "bg-muted-foreground/50",
  setup: "bg-(--fn-color-warning)",
  idle: "bg-muted-foreground/50",
  done: "bg-(--success)",
  stopped: "bg-muted-foreground/50",
  listening: "bg-(--focus-accent) animate-pulse motion-reduce:animate-none",
  working: "bg-(--focus-accent) animate-pulse motion-reduce:animate-none",
  waiting: "bg-(--fn-color-warning)",
  error: "bg-destructive",
};

interface LiveControlPanelProps {
  state: LiveControlState;
  onClose: () => void;
  /** Open a Dashboard page, in the main window when this is the floating one. */
  onOpen: (path: string) => void;
  /** Called after an instruction goes out, so the host can release the keyboard. */
  onSent?: () => void;
  /** Shortcut editor; only the desktop app has one. */
  shortcut?: ReactNode;
  /** Bumped by the host when the capsule is shown, to put the cursor back. */
  focusKey?: number;
}

export default function LiveControlPanel({
  state,
  onClose,
  onOpen,
  onSent,
  shortcut,
  focusKey = 0,
}: LiveControlPanelProps) {
  const { t } = useTranslation();
  const { phase, turn, expert, ask, approval, setup, voice, running } = state;
  const [draft, setDraft] = useState("");
  const [section, setSection] = useState<"experts" | "shortcut" | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (state.canSend) inputRef.current?.focus();
  }, [focusKey, state.canSend]);

  useEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 96)}px`;
  }, [draft]);

  const submit = () => {
    if (!state.submit(draft)) return;
    setDraft("");
    onSent?.();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (section) setSection(null);
    else if (running) state.stop();
    else onClose();
  };

  const toggleSection = (next: "experts" | "shortcut") =>
    setSection((current) => (current === next ? null : next));

  const step = turn.steps.at(-1);
  const showTurn = !setup.need && Boolean(turn.instruction);

  return (
    <section
      aria-label={t("liveControl.title")}
      data-phase={phase}
      onKeyDown={onKeyDown}
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-[20px] bg-background text-sm text-foreground shadow-[0_12px_32px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.08)] ring-1 transition-shadow duration-200 ring-inset",
        PHASE_RING[phase],
      )}
    >
      <header
        className={cn(
          DESKTOP_DRAG_REGION_CLASS,
          "flex items-center gap-0.5 px-2.5 pt-2",
        )}
      >
        <button
          type="button"
          className="flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-1.5 text-[13px] font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-(--focus-accent)"
          aria-expanded={section === "experts"}
          onClick={() => toggleSection("experts")}
          disabled={!expert}
        >
          {expert ? (
            <span className="inline-flex size-4.5 shrink-0 items-center justify-center overflow-hidden rounded-full [&_img]:block">
              <ExpertIcon
                iconUrl={expert.icon_url}
                iconName={expert.icon_name}
                size={expert.icon_url ? 18 : 14}
              />
            </span>
          ) : null}
          <span className="truncate">
            {expert?.name ?? t("liveControl.title")}
          </span>
          {expert ? (
            <ChevronDown
              size={13}
              className={cn(
                "shrink-0 text-muted-foreground transition-transform",
                section === "experts" && "rotate-180",
              )}
            />
          ) : null}
        </button>
        <span
          role="status"
          className="mr-auto ml-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
        >
          <span
            aria-hidden
            className={cn("size-1.5 shrink-0 rounded-full", PHASE_DOT[phase])}
          />
          <span className="truncate">{t(`liveControl.phase.${phase}`)}</span>
        </span>
        {shortcut ? (
          <IconButton
            label={t("liveControl.shortcut.title")}
            pressed={section === "shortcut"}
            onClick={() => toggleSection("shortcut")}
          >
            <Keyboard size={15} />
          </IconButton>
        ) : null}
        <IconButton
          label={t("liveControl.newTask")}
          disabled={!showTurn || running}
          onClick={() => {
            void state.startNew();
            inputRef.current?.focus();
          }}
        >
          <Plus size={16} />
        </IconButton>
        <IconButton
          label={t("liveControl.openChat")}
          disabled={!expert || !state.threadId}
          onClick={() =>
            onOpen(`/chat/${expert?.agent_id}/${state.threadId ?? ""}`)
          }
        >
          <MessageSquare size={14} />
        </IconButton>
        <IconButton label={t("liveControl.hide")} onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>

      {section === "experts" ? (
        <ul
          className="m-0 max-h-48 list-none overflow-y-auto px-2.5 pt-1.5 pb-0"
          aria-label={t("liveControl.pickExpert")}
        >
          {state.experts.map((item) => (
            <li key={item.agent_id}>
              <button
                type="button"
                aria-current={item === expert}
                disabled={running}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-1.5 py-1.5 text-left text-[13px] text-foreground hover:enabled:bg-muted disabled:cursor-default disabled:opacity-50"
                onClick={() => {
                  state.selectExpert(item.agent_id);
                  setSection(null);
                }}
              >
                <span className="inline-flex size-4.5 shrink-0 items-center justify-center overflow-hidden rounded-full [&_img]:block">
                  <ExpertIcon
                    iconUrl={item.icon_url}
                    iconName={item.icon_name}
                    size={item.icon_url ? 18 : 14}
                  />
                </span>
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                {item === expert ? <Check size={14} /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {section === "shortcut" ? (
        <div className="px-4 pt-2">{shortcut}</div>
      ) : null}

      {phase === "setup" ? <SetupCard state={state} onOpen={onOpen} /> : null}

      {showTurn ? (
        <div className="flex flex-col gap-1.5 px-4 pt-2">
          <p
            className="m-0 truncate text-xs text-muted-foreground"
            title={turn.instruction}
          >
            {turn.instruction}
          </p>
          {step ? (
            <button
              type="button"
              aria-expanded={showSteps}
              className="flex w-full min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left text-[13px] text-foreground"
              onClick={() => setShowSteps((value) => !value)}
            >
              <StepRow step={step} />
              <span className="ml-auto flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
                {t("liveControl.steps", { count: turn.steps.length })}
                <ChevronDown
                  size={13}
                  className={cn(
                    "transition-transform",
                    showSteps && "rotate-180",
                  )}
                />
              </span>
            </button>
          ) : null}
          {showSteps && turn.steps.length > 1 ? (
            <ol className="m-0 flex max-h-32 list-none flex-col gap-1 overflow-y-auto p-0 text-xs text-muted-foreground">
              {turn.steps
                .slice(0, -1)
                .reverse()
                .map((item) => (
                  <li key={item.id} className="flex min-w-0 items-center gap-2">
                    <StepRow step={item} />
                  </li>
                ))}
            </ol>
          ) : null}
          {turn.reply && !ask ? (
            <div className="max-h-40 overflow-y-auto text-[13px] leading-relaxed [&_p]:my-0">
              <LazyMarkdown
                content={turn.reply}
                isStreaming={phase === "working"}
              />
            </div>
          ) : null}
          {turn.error && phase === "error" ? (
            <p className="m-0 max-h-24 overflow-y-auto text-[13px] wrap-break-word text-destructive">
              {turn.error}
            </p>
          ) : null}
        </div>
      ) : null}

      {ask ? (
        <div className="px-2.5 pt-2 [&_.overflow-y-auto]:max-h-72!">
          <AskQuestionCard
            key={ask.pendingId ?? ask.messageId}
            questions={ask.questions}
            status="pending"
            docked
            onSubmit={(message) =>
              state.resolveHitl([{ type: "respond", message }], ask.pendingId)
            }
          />
        </div>
      ) : null}
      {approval ? (
        <div className="max-h-80 overflow-y-auto px-2.5 pt-2">
          <HitlApprovalCard
            actions={approval.actions}
            status="pending"
            pendingId={approval.pendingId}
            onDecision={(decisions, policy, pendingId) =>
              state.resolveHitl(decisions, pendingId, policy)
            }
          />
        </div>
      ) : null}

      {state.bootError || state.notice ? (
        <p
          role="alert"
          className="mx-4 mt-2 mb-0 flex items-start gap-1.5 text-xs leading-normal text-(--fn-color-warning-text)"
        >
          <CircleAlert size={13} className="mt-0.5 shrink-0" />
          <span className="min-w-0 wrap-break-word">
            {state.notice || state.bootError}
          </span>
        </p>
      ) : null}

      <div className="flex items-end gap-1.5 p-2.5">
        {voice.available ? (
          <button
            type="button"
            aria-pressed={voice.recording}
            aria-label={t(
              voice.recording
                ? "liveControl.stopListening"
                : "liveControl.startListening",
            )}
            title={t(
              voice.recording
                ? "liveControl.stopListening"
                : "liveControl.startListening",
            )}
            disabled={
              !voice.recording && (!state.canSend || voice.transcribing)
            }
            onClick={voice.toggle}
            className={cn(
              "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-accent) disabled:cursor-default disabled:opacity-40",
              voice.recording
                ? "bg-(--focus-accent) text-white"
                : "bg-muted text-foreground hover:enabled:bg-accent",
            )}
          >
            {voice.transcribing ? (
              <Loader2 size={16} className="animate-spin" />
            ) : voice.recording ? (
              <Waveform />
            ) : (
              <Mic size={16} />
            )}
          </button>
        ) : null}
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          disabled={!state.canSend}
          aria-label={t("liveControl.inputLabel")}
          placeholder={voice.heard || t(placeholderKey(state))}
          onChange={(event) => {
            setDraft(event.target.value);
            if (state.notice) state.dismissNotice();
          }}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              submit();
            }
          }}
          className="max-h-24 min-h-9 min-w-0 flex-1 resize-none border-0 bg-transparent px-1.5 py-2 text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-default"
        />
        {running && !draft.trim() ? (
          <button
            type="button"
            aria-label={t("liveControl.stop")}
            title={t("liveControl.stopHint")}
            onClick={state.stop}
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-destructive text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-accent)"
          >
            <Square size={13} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={t("liveControl.send")}
            disabled={!state.canSend || !draft.trim()}
            onClick={submit}
            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-primary text-primary-foreground transition-opacity hover:enabled:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-accent) disabled:cursor-default disabled:opacity-30"
          >
            <ArrowUp size={17} />
          </button>
        )}
      </div>
    </section>
  );
}

function placeholderKey(state: LiveControlState): string {
  if (state.approval) return "liveControl.placeholder.approval";
  if (state.ask) return "liveControl.placeholder.ask";
  if (state.voice.recording) return "liveControl.placeholder.listening";
  if (state.running) return "liveControl.placeholder.steer";
  return "liveControl.placeholder.idle";
}

function IconButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn(ICON_BUTTON_CLASS, pressed && "bg-muted text-foreground")}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function StepRow({ step }: { step: LiveStep }) {
  const toolName = useToolDisplayNames();
  const label =
    resolveDeferredToolLabel(step.tool.name, step.tool.arguments, toolName) ??
    resolveToolLabel(step.tool.name, step.tool.displayName, toolName);
  return (
    <>
      <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
        {step.running ? (
          <Loader2 size={13} className="animate-spin text-(--focus-accent)" />
        ) : step.failed ? (
          <CircleAlert size={13} className="text-destructive" />
        ) : (
          <Check size={13} className="text-(--success)" />
        )}
      </span>
      <span className="min-w-0 truncate">
        {step.app ? `${label} · ${step.app}` : label}
      </span>
    </>
  );
}

function Waveform() {
  return (
    <span aria-hidden className="flex h-4 items-center gap-0.5">
      {[0, 160, 320, 80].map((delay) => (
        <span
          key={delay}
          className="h-full w-0.5 animate-[octop-live-wave_900ms_ease-in-out_infinite] rounded-full bg-current motion-reduce:animate-none"
          style={{ animationDelay: `-${delay}ms` }}
        />
      ))}
    </span>
  );
}

function SetupCard({
  state: { expert, setup },
  onOpen,
}: {
  state: LiveControlState;
  onOpen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const { need, busy, error, fix, refresh } = setup;
  if (!expert) {
    return (
      <Setup text={t("liveControl.setup.expert")}>
        <Button size="small" type="primary" onClick={() => onOpen("/experts")}>
          {t("liveControl.setup.expertAction")}
        </Button>
      </Setup>
    );
  }
  if (!need) {
    return error ? (
      <Setup text={error}>
        <Button size="small" onClick={() => void refresh()}>
          {t("liveControl.setup.recheck")}
        </Button>
      </Setup>
    ) : null;
  }
  const oneClick =
    need === "runtime" || need === "macPermissions" || need === "connector";
  return (
    <Setup text={t(`liveControl.setup.${need}`)} error={error}>
      {oneClick ? (
        <Button
          size="small"
          type="primary"
          loading={busy}
          onClick={() => void fix()}
        >
          {t(`liveControl.setup.${need}Action`)}
        </Button>
      ) : null}
      {need === "desktop" ? (
        <Button
          size="small"
          type="primary"
          onClick={() => onOpen("/remote-desktop/desktop")}
        >
          {t("computerUse.openRemoteDesktop")}
        </Button>
      ) : null}
      {need !== "connector" ? (
        <Button size="small" type="text" onClick={() => void refresh()}>
          {t("liveControl.setup.recheck")}
        </Button>
      ) : null}
    </Setup>
  );
}

function Setup({
  text,
  error,
  children,
}: {
  text: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-2.5 mt-2 flex flex-col gap-2 rounded-xl bg-muted px-3 py-2.5">
      <p className="m-0 text-[13px] leading-normal">{text}</p>
      {error ? (
        <p className="m-0 text-xs wrap-break-word text-destructive">{error}</p>
      ) : null}
      <div className="flex items-center gap-1.5">{children}</div>
    </div>
  );
}
