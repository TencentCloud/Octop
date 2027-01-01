import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleX,
  LoaderCircle,
  Network,
  PanelRightOpen,
  RotateCcw,
  Square,
} from "lucide-react";
import { cn } from "@octop/ui";
import {
  swarmApi,
  type SwarmBoard,
  type SwarmRequest,
  type SwarmClaim,
} from "@/api/modules/swarm";
import { queryKeys } from "@/query/queryKeys";
import { message } from "@/utils/message";
import { apiErrorMessage } from "@/utils/apiError";
import CatalogDrawer from "@/pages/Experts/components/CatalogDrawer";
import { Run, Setup, StepResult } from "@/pages/Experts/components/SwarmPanel";
import { isSwarmRunning } from "@/pages/Experts/components/useSwarmBoard";
import type { ThreadRun } from "./SwarmThread";

function readSummary(value: unknown) {
  if (
    !value ||
    typeof value !== "object" ||
    !("phase" in value) ||
    !("total" in value) ||
    !("done" in value)
  )
    return;
  const { phase, total, done } = value;
  if (
    typeof phase === "string" &&
    ["completed", "failed", "cancelled", "limited"].includes(phase) &&
    typeof total === "number" &&
    typeof done === "number" &&
    done >= 0 &&
    done <= total &&
    total <= 8
  )
    return { phase, total, done };
}

function ProgressSteps({
  board,
  selected,
  select,
}: {
  board: SwarmBoard;
  selected: number | null;
  select: (step: number | null) => void;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  return (
    <ol className="m-0 list-none p-0">
      {board.tasks.map((task, i) => {
        const Icon = {
          done: CircleCheck,
          running: LoaderCircle,
          pending: Circle,
          failed: CircleAlert,
          cancelled: CircleX,
        }[task.state];
        const waiting =
          task.state === "pending"
            ? task.depends_on.filter(
                (id) => board.tasks[id - 1]?.state !== "done",
              )
            : [];
        const inspectable = !!(task.answer || task.note);
        const active = selected === i;
        const worker = task.worker && board.members[task.worker - 1]?.name;
        const row = (
          <>
            <Icon
              size={15}
              aria-hidden
              className={cn(
                "mt-0.5 shrink-0 text-muted-foreground",
                task.state === "running" &&
                  "motion-safe:animate-spin text-primary",
                task.state === "done" &&
                  "text-emerald-600 dark:text-emerald-400",
                task.state === "failed" && "text-destructive",
              )}
            />
            <span className="sr-only">{t("swarm." + task.state)}</span>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="text-muted-foreground tabular-nums">
                {i + 1}.{" "}
              </span>
              {task.title}
              {waiting.length > 0 && (
                <span className="ms-2 inline-block text-xs text-muted-foreground">
                  {t("swarm.waitingFor", { ids: waiting.join(", ") })}
                </span>
              )}
            </span>
            {worker && (
              <span
                title={worker}
                className="max-w-1/3 truncate text-xs leading-5 text-muted-foreground"
              >
                {worker}
              </span>
            )}
            <ChevronDown
              aria-hidden
              size={14}
              className={cn(
                "mt-0.5 shrink-0 text-muted-foreground",
                !inspectable && "invisible",
                active && "rotate-180",
              )}
            />
          </>
        );
        const id = prefix + "-" + i;
        const line =
          "flex w-full items-start gap-2 rounded-lg px-2 py-2 text-start text-[13px] leading-5";
        return (
          <li key={i}>
            {inspectable ? (
              <button
                type="button"
                className={cn(
                  line,
                  "cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
                  active && "bg-muted",
                )}
                aria-expanded={active}
                aria-controls={active ? id : undefined}
                onClick={() => select(active ? null : i)}
              >
                {row}
              </button>
            ) : (
              <div className={line}>{row}</div>
            )}
            {active && (
              <div
                id={id}
                className="ms-4 my-2 max-h-[min(38dvh,22rem)] overflow-y-auto border-s-2 border-border px-3 py-1"
              >
                <StepResult task={task} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function SwarmProgress({
  teamId,
  userId,
  threadId,
  runId,
  refresh,
  hasReply,
  summary,
  blocked,
}: ThreadRun) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [drawer, setDrawer] = useState<"details" | "edit" | null>(null);
  const [expanded, setExpanded] = useState<boolean>();
  const [selected, select] = useState<number | null>(null);
  const key = queryKeys.swarmRun(userId, teamId, threadId, runId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => swarmApi.run(teamId, threadId, runId, signal),
    // Old replies need no board fetch until their details are opened.
    enabled: !hasReply || !!drawer || !!expanded || selected !== null,
    staleTime: (q) =>
      isSwarmRunning(q.state.data) || q.state.data?.delivery_failed
        ? 0
        : Infinity,
    refetchInterval: (q) => (isSwarmRunning(q.state.data) ? 1500 : false),
    retry: 2,
  });
  // An assistant message in history supersedes an active board cached before navigation.
  const board = hasReply && isSwarmRunning(query.data) ? undefined : query.data;
  const running = isSwarmRunning(board);
  const missingReply = board?.delivery_failed && !hasReply;
  const sync = useEffectEvent(refresh);
  const requested = useRef(false);
  const ready =
    !!board &&
    !running &&
    !hasReply &&
    !blocked &&
    !board.delivery_failed &&
    board.reason !== "interrupted" &&
    board.reason !== "delivery";
  useEffect(() => {
    if (ready && !requested.current) {
      requested.current = true;
      sync();
    }
  }, [ready]);
  const action = useMutation({
    mutationFn: (value: SwarmClaim | SwarmRequest | "stop" | "deliver") => {
      if (value === "stop") return swarmApi.stop(teamId, runId);
      if (value === "deliver") return swarmApi.deliver(teamId, threadId, runId);
      if ("run" in value) return swarmApi.assign(teamId, value);
      return swarmApi.start(teamId, value, threadId);
    },
    onSuccess: async (data) => {
      const target = queryKeys.swarmRun(userId, teamId, threadId, data.run_id);
      await client.cancelQueries({ queryKey: target });
      client.setQueryData(target, data);
      void client.invalidateQueries({
        queryKey: queryKeys.swarm(userId, teamId),
      });
    },
    onError: (err) => {
      message.error(apiErrorMessage(err, t("swarm.error"), t));
      void query.refetch();
    },
  });
  function restart(request: SwarmRequest) {
    if (blocked || action.isPending) return;
    action.mutate(request, {
      onSuccess: () => {
        setDrawer(null);
        refresh();
      },
    });
  }
  // Keep an answer open if the run finishes while it is being read.
  const open = expanded ?? (running || selected !== null);
  const counts = board
    ? {
        phase: board.phase,
        done: board.tasks.filter((task) => task.state === "done").length,
        total: board.tasks.length,
      }
    : readSummary(summary);
  const toggle =
    "inline-flex min-h-7 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 max-sm:min-h-8 max-sm:gap-1 max-sm:px-1";
  const title = t("swarm.details");
  return (
    <section
      aria-label={t("swarm.open")}
      className={cn(
        "my-2 w-full min-w-0 text-sm",
        open && "rounded-2xl border border-border bg-card p-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          className={cn(toggle, "min-w-0 flex-wrap")}
          aria-expanded={open}
          onClick={() => {
            setExpanded(!open);
            if (open) select(null);
          }}
        >
          {running ? (
            <LoaderCircle size={14} className="motion-safe:animate-spin" />
          ) : (
            <Network size={14} />
          )}
          {t("swarm.open")}
          {counts && (
            <span
              role="status"
              className="flex items-center gap-1.5 tabular-nums"
            >
              <span aria-hidden>·</span>
              {t("swarm." + counts.phase)}
              {counts.total > 0 && (
                <span>
                  {counts.done}/{counts.total}
                </span>
              )}
            </span>
          )}
          <ChevronDown size={13} className={cn(open && "rotate-180")} />
        </button>
        <button
          type="button"
          className={toggle}
          onClick={() => setDrawer("details")}
        >
          <PanelRightOpen size={14} className="max-sm:hidden" />
          {title}
        </button>
        {!board && !hasReply && query.isPending ? (
          <span role="status" className="text-xs text-muted-foreground">
            {t("common.loading")}
          </span>
        ) : running ? (
          <button
            type="button"
            className={cn(toggle, "ms-auto")}
            disabled={action.isPending}
            onClick={() => action.mutate("stop")}
          >
            <Square size={12} className="max-sm:hidden" />
            {t("swarm.stop")}
          </button>
        ) : missingReply ? (
          <button
            type="button"
            className={cn(toggle, "text-primary")}
            disabled={blocked || action.isPending}
            onClick={() => action.mutate("deliver")}
          >
            {t("swarm.resend")}
          </button>
        ) : (
          <button
            type="button"
            className={toggle}
            disabled={blocked || action.isPending}
            onClick={() => setDrawer("edit")}
          >
            <RotateCcw size={13} className="max-sm:hidden" />
            {t(
              counts && counts.phase !== "completed"
                ? "swarm.retry"
                : "swarm.rerun",
            )}
          </button>
        )}
      </div>
      {query.isError && (
        <button className={toggle} onClick={() => void query.refetch()}>
          {t("swarm.error")} {t("swarm.retry")}
        </button>
      )}
      {board?.reason && (
        <p role="alert" className="px-2 py-1 text-xs text-muted-foreground">
          {t("swarm.reason." + board.reason)}
        </p>
      )}
      {missingReply && (
        <p role="alert" className="px-2 py-1 text-xs text-muted-foreground">
          {t("swarm.deliveryFailed")}
        </p>
      )}
      {open && (
        <div className="mt-1 border-t border-border pt-1">
          {!board && !query.isError && <p>{t("common.loading")}</p>}
          {board && (
            <ProgressSteps board={board} selected={selected} select={select} />
          )}
          {board && board.tasks.length === 0 && (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t(running ? "swarm.planHint" : "swarm.noSteps")}
            </p>
          )}
          {board?.reviewer && (
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {t("swarm.checked", {
                name: board.members[board.reviewer - 1]?.name,
              })}
            </p>
          )}
        </div>
      )}
      {drawer && (
        <CatalogDrawer
          open
          title={drawer === "edit" ? t("swarm.again") : title}
          onClose={() => setDrawer(null)}
          width="min(640px,95vw)"
        >
          {!board ? (
            query.isError ? (
              <button className={toggle} onClick={() => void query.refetch()}>
                {t("swarm.retry")}
              </button>
            ) : (
              <p className="py-4">{t("common.loading")}</p>
            )
          ) : drawer === "edit" && !running ? (
            <Setup
              teamId={teamId}
              userId={userId}
              previousRun={board}
              chatDraft=""
              start={restart}
              pending={action.isPending}
              disabled={blocked}
              back={() => setDrawer("details")}
            />
          ) : (
            <Run
              board={board}
              inline
              assign={action.mutate}
              stop={() => action.mutate("stop")}
              pending={action.isPending}
              edit={() => setDrawer("edit")}
            />
          )}
        </CatalogDrawer>
      )}
    </section>
  );
}
