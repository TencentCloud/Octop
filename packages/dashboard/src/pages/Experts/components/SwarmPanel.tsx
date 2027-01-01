import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  Copy,
  GitMerge,
  LoaderCircle,
  Plus,
  Square,
  X,
} from "lucide-react";
import { Button, Input, InputNumber, Switch, cn } from "@octop/ui";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import TabBar from "@/components/TabLabel/TabBar";
import { teamsApi } from "@/api/modules/teams";
import { queryKeys } from "@/query/queryKeys";
import {
  swarmApi,
  type SwarmBoard,
  type SwarmClaim,
  type SwarmRequest,
  type SwarmStep,
  type SwarmTask,
} from "@/api/modules/swarm";
import { apiErrorMessage } from "@/utils/apiError";
import { copyText } from "@/utils/copyText";
import { message } from "@/utils/message";
import { isSwarmRunning, useSwarmBoard } from "./useSwarmBoard";

const modes = [
  { key: "auto", labelKey: "swarm.auto" },
  { key: "workflow", labelKey: "swarm.workflow" },
] as const;

function withoutStep(steps: SwarmStep[], removed: number) {
  // Keep prerequisite order when removing the middle of a chain.
  const number = removed + 1;
  return steps
    .filter((_, i) => i !== removed)
    .map((step) => {
      const parents = step.depends_on
        .flatMap((id) => (id === number ? steps[removed].depends_on : [id]))
        .map((id) => (id > number ? id - 1 : id));
      return {
        ...step,
        depends_on: [...new Set(parents)].sort((a, b) => a - b),
      };
    });
}

function revealSettings(node: HTMLDivElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

function Workflow({
  steps,
  onChange,
}: {
  steps: SwarmStep[];
  onChange: (steps: SwarmStep[]) => void;
}) {
  const { t } = useTranslation();
  function update(index: number, step: SwarmStep) {
    onChange(steps.map((old, i) => (i === index ? step : old)));
  }
  return (
    <div className="space-y-3">
      {steps.map((step, index) => (
        <div key={index} className="flex gap-2">
          <span className="mt-1 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1.5">
            <Input.TextArea
              className="min-h-0"
              autoSize={{ minRows: 1, maxRows: 4 }}
              rows={1}
              aria-label={t("swarm.step", { n: index + 1 })}
              maxLength={300}
              value={step.title}
              placeholder={t("swarm.step", { n: index + 1 })}
              onChange={(e) =>
                update(index, { ...step, title: e.target.value })
              }
            />
            {index > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                {t("swarm.wait")}
                {steps.slice(0, index).map((_, i) => {
                  const chosen = step.depends_on.includes(i + 1);
                  return (
                    <button
                      key={i}
                      className={cn(
                        "flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border px-2 tabular-nums",
                        chosen &&
                          "border-primary/30 bg-primary/10 text-primary",
                      )}
                      type="button"
                      title={steps[i].title || t("swarm.step", { n: i + 1 })}
                      aria-pressed={chosen}
                      aria-label={t("swarm.dependency", {
                        step: index + 1,
                        n: i + 1,
                      })}
                      onClick={() =>
                        update(index, {
                          ...step,
                          depends_on: chosen
                            ? step.depends_on.filter((id) => id !== i + 1)
                            : [...step.depends_on, i + 1].sort((a, b) => a - b),
                        })
                      }
                    >
                      {chosen && <Check size={12} />}
                      {i + 1}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {steps.length > 1 && (
            <Button
              type="text"
              aria-label={t("swarm.remove", { n: index + 1 })}
              onClick={() => onChange(withoutStep(steps, index))}
            >
              <X size={15} />
            </Button>
          )}
        </div>
      ))}
      {steps.length < 8 && (
        <Button
          size="small"
          onClick={() =>
            onChange([...steps, { title: "", depends_on: [steps.length] }])
          }
        >
          <Plus size={14} />
          {t("swarm.add")}
        </Button>
      )}
    </div>
  );
}

export function Setup({
  previousRun,
  chatDraft,
  teamId,
  userId,
  start,
  pending,
  disabled = false,
  back,
}: {
  previousRun?: SwarmBoard;
  chatDraft?: string;
  teamId: string;
  userId: number;
  start: (value: SwarmRequest) => void;
  pending: boolean;
  disabled?: boolean;
  back?: () => void;
}) {
  const { t } = useTranslation();
  const goalId = useId();
  const previous = previousRun?.request;
  const roster = useQuery({
    queryKey: queryKeys.swarmRoster(userId, teamId),
    queryFn: () => teamsApi.get(teamId),
    staleTime: 0,
  });
  const [mode, setMode] = useState<"auto" | "workflow">(
    previous?.workflow ? "workflow" : "auto",
  );
  const inline = chatDraft !== undefined;
  const [editedGoal, setGoal] = useState<string>();
  const goal =
    editedGoal ?? (chatDraft?.trim() ? chatDraft : (previous?.goal ?? ""));
  const [showSettings, setShowSettings] = useState(!inline);
  const [steps, setSteps] = useState<SwarmStep[]>(() => {
    if (previous?.workflow) return previous.workflow.steps;
    // Carry over only the plan. Assignments, handoffs and answers belong to the old run.
    if (previousRun?.tasks.length)
      return previousRun.tasks.map(({ title, depends_on }) => ({
        title,
        depends_on,
      }));
    return [
      { title: "", depends_on: [] },
      { title: "", depends_on: [] },
    ];
  });
  const [review, setReview] = useState(previous?.review ?? true);
  const [limits, setLimits] = useState({
    concurrency: previous?.concurrency ?? 2,
    call_limit: previous?.call_limit ?? 20,
    token_limit: previous?.token_limit ?? 100000,
  });
  const workflow = mode === "workflow" ? { steps } : null;
  const members = roster.data?.members ?? [];
  const unavailable =
    roster.isError || roster.data?.roster_state === "unknown"
      ? "swarm.rosterError"
      : members.length < 2 ||
          members.length > 8 ||
          members.some((m) => m.user_id !== userId || m.kind !== "expert")
        ? "swarm.rosterInvalid"
        : members.some((m) =>
              ["stopped", "failed", "error"].includes(m.state ?? ""),
            )
          ? "swarm.reason.member"
          : null;
  if (roster.isPending) return <p className="py-4">{t("common.loading")}</p>;
  if (unavailable)
    return (
      <div role="alert" className="space-y-3 py-4">
        <p>{t(unavailable)}</p>
        <div className="flex gap-2">
          {back && <Button onClick={back}>{t("swarm.back")}</Button>}
          <Button
            loading={roster.isFetching}
            onClick={() => void roster.refetch()}
          >
            {t("swarm.retry")}
          </Button>
        </div>
      </div>
    );
  const minimum =
    members.length + (workflow ? steps.length : 3) + Number(review);
  const insufficient = limits.call_limit < minimum;
  const valid =
    !disabled &&
    !insufficient &&
    goal.trim().length <= 4000 &&
    goal.trim() &&
    (!workflow || steps.every((s) => s.title.trim()));
  return (
    <>
      <div
        className={cn(
          "min-h-0 flex-auto overflow-y-auto px-1",
          inline ? "space-y-3 pt-1 pb-3" : "space-y-5 pt-3 pb-6",
        )}
      >
        <section>
          <TabBar tabs={modes} activeKey={mode} onChange={setMode} />
          {!workflow && !previous?.workflow && !!previousRun?.tasks.length ? (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {t("swarm.replan")}
              <button
                type="button"
                className="cursor-pointer font-medium text-foreground underline underline-offset-4"
                onClick={() => setMode("workflow")}
              >
                {t("swarm.editPlan")}
              </button>
            </p>
          ) : (
            (!inline || workflow) && (
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t(mode === "auto" ? "swarm.autoHint" : "swarm.workflowHint")}
              </p>
            )
          )}
        </section>
        <section className="space-y-2">
          <label
            className={inline ? "sr-only" : "font-medium"}
            htmlFor={goalId}
          >
            {t("swarm.goal")}
          </label>
          <Input.TextArea
            id={goalId}
            maxLength={4000}
            autoFocus={inline}
            onKeyDown={(event) => {
              if (
                !inline ||
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing ||
                event.keyCode === 229
              )
                return;
              event.preventDefault();
              if (valid && !pending)
                start({ goal: goal.trim(), workflow, ...limits, review });
            }}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            autoSize={{ minRows: inline ? 2 : 4, maxRows: inline ? 5 : 9 }}
            placeholder={t("swarm.placeholder")}
          />
          {goal.trim().length > 4000 && (
            <p role="alert" className="text-xs text-destructive">
              {t("swarm.tooLong")}
            </p>
          )}
          {members.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {members.map(({ name, agent_id }) => (
                <span
                  key={agent_id}
                  className="max-w-full truncate rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground"
                >
                  {name}
                </span>
              ))}
            </div>
          )}
        </section>
        {workflow && <Workflow steps={steps} onChange={setSteps} />}
        {showSettings && (
          <div
            ref={inline ? revealSettings : undefined}
            className="divide-y divide-border rounded-xl border border-border px-4"
          >
            <div className="flex items-center justify-between gap-4 py-3">
              <div>
                <p className="m-0 font-medium">{t("swarm.review")}</p>
                <p className="mt-1 mb-0 text-xs text-muted-foreground">
                  {t("swarm.reviewHint")}
                </p>
              </div>
              <Switch
                aria-label={t("swarm.review")}
                checked={review}
                onChange={setReview}
              />
            </div>
            <details className="group py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-1 font-medium">
                {t("swarm.limits")}
                <span className="ms-auto text-xs font-normal text-muted-foreground">
                  {t("swarm.limitHint", {
                    n: limits.concurrency,
                    calls: limits.call_limit,
                  })}
                </span>
                <ChevronDown className="group-open:rotate-180" size={15} />
              </summary>
              <div className="mt-4 grid grid-cols-3 gap-2 max-sm:grid-cols-1">
                {(["concurrency", "call_limit", "token_limit"] as const).map(
                  (field, i) => (
                    <label
                      key={field}
                      className="flex min-w-0 flex-col gap-1.5 text-xs text-muted-foreground"
                    >
                      {t("swarm." + field)}
                      <InputNumber
                        style={{ width: "100%" }}
                        aria-label={t("swarm." + field)}
                        value={limits[field]}
                        min={[1, 1, 1000][i]}
                        max={[4, 32, 500000][i]}
                        step={i === 2 ? 1000 : 1}
                        precision={0}
                        onChange={(n) => {
                          if (typeof n === "number")
                            setLimits({ ...limits, [field]: n });
                        }}
                      />
                    </label>
                  ),
                )}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                {t("swarm.budgetHint")}
              </p>
            </details>
          </div>
        )}
        {insufficient && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-sm"
          >
            <span>{t("swarm.insufficient", { n: minimum })}</span>
            <Button
              size="small"
              onClick={() => setLimits({ ...limits, call_limit: minimum })}
            >
              {t("swarm.increase", { n: minimum })}
            </Button>
          </div>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(inline ? "swarm.chatScope" : "swarm.scope")}
        </p>
        {previous && !inline && (
          <p className="text-xs text-muted-foreground">{t("swarm.replace")}</p>
        )}
      </div>
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border",
          inline ? "pt-2" : "pt-4",
        )}
      >
        {inline && (
          <button
            type="button"
            className="me-auto inline-flex items-center gap-1 rounded-md px-1 py-1.5 text-xs text-muted-foreground hover:text-foreground"
            aria-expanded={showSettings}
            onClick={() => setShowSettings(!showSettings)}
          >
            {t("swarm.settings")}
            <ChevronDown
              size={14}
              className={showSettings ? "rotate-180" : ""}
              aria-hidden
            />
          </button>
        )}
        {back && (
          <Button disabled={pending} onClick={back}>
            {t("swarm.back")}
          </Button>
        )}
        <Button
          type="primary"
          disabled={!valid}
          loading={pending}
          onClick={() =>
            start({ goal: goal.trim(), workflow, ...limits, review })
          }
        >
          {t("swarm.start")}
          <ArrowRight size={14} />
        </Button>
      </div>
    </>
  );
}

function Answer({ text }: { text: string }) {
  return (
    <div className="min-w-0 space-y-2 overflow-x-auto text-sm leading-relaxed wrap-anywhere [&_li]:ms-4 [&_ol]:list-decimal [&_p]:whitespace-pre-line [&_pre]:whitespace-pre-wrap [&_td]:border [&_td]:border-border [&_td]:p-2 [&_th]:p-2 [&_ul]:list-disc">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        disallowedElements={["img", "a"]}
        unwrapDisallowed
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

export function StepResult({ task }: { task: SwarmTask }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0 space-y-2">
      {task.note && (
        <div className="space-y-1 rounded-lg bg-muted p-3">
          <span className="text-xs font-medium text-muted-foreground">
            {t("swarm.handoffNote")}
          </span>
          <Answer text={task.note} />
        </div>
      )}
      {task.answer && <Answer text={task.answer} />}
    </div>
  );
}

export function Run({
  board,
  inline,
  assign,
  stop,
  edit,
  pending,
}: {
  board: SwarmBoard;
  inline: boolean;
  assign: (claim: SwarmClaim) => void;
  stop: () => void;
  edit: () => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const done = board.tasks.filter((task) => task.state === "done").length;
  const running = isSwarmRunning(board);
  const member = (index: number) => board.members[index - 1]?.name;
  const review = board.reviewer && (
    <section className="space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold wrap-anywhere">
        <GitMerge size={15} />
        {t("swarm.checked", { name: member(board.reviewer) })}
      </div>
      {board.result && <Answer text={board.result} />}
    </section>
  );
  const showResultFirst = inline && !!board.result;
  const result =
    board.result ||
    board.tasks
      .filter((task) => task.answer)
      .map((task) => task.title + "\n" + task.answer)
      .join("\n\n");
  const copy = async () => {
    if (await copyText(result)) message.success(t("common.copied"));
    else message.error(t("common.copyFailed"));
  };
  return (
    <>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-1 py-5">
        <header>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span
              role="status"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 font-medium",
                running && "bg-primary/10 text-primary",
                board.phase === "completed" &&
                  "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
              )}
            >
              {running ? (
                <LoaderCircle
                  className="animate-spin motion-reduce:animate-none"
                  size={13}
                />
              ) : board.phase === "completed" ? (
                <CircleCheck size={13} />
              ) : (
                <CircleAlert size={13} />
              )}
              {t(
                "swarm." +
                  (board.request.workflow && board.phase === "planning"
                    ? "claiming"
                    : board.phase),
              )}
            </span>
            {t(board.request.workflow ? "swarm.workflow" : "swarm.auto")}
            <span className="ms-auto tabular-nums">
              {t("swarm.usage", {
                n: board.calls,
                limit: board.request.call_limit,
                tokens: board.tokens,
              })}
            </span>
          </div>
          <p className="m-0 max-h-48 overflow-y-auto text-base leading-6 font-medium whitespace-pre-wrap wrap-anywhere">
            {board.request.goal}
          </p>
          {board.unmetered_calls > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("swarm.unmetered")}
            </p>
          )}
        </header>
        {board.truncated && (
          <p role="alert" className="rounded-lg bg-muted p-3 text-sm">
            {t("swarm.truncated")}
          </p>
        )}
        {board.reason && (
          <p role="alert" className="rounded-lg bg-muted p-3 text-sm">
            {t("swarm.reason." + board.reason)}
          </p>
        )}
        {board.tasks.length === 0 && running && !board.request.workflow && (
          <p className="text-sm text-muted-foreground">{t("swarm.planHint")}</p>
        )}
        {showResultFirst && review}
        {board.tasks.length > 0 && (
          <section>
            <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
              <span>{t("swarm.board")}</span>
              <span>
                {done} / {board.tasks.length}
              </span>
            </div>
            <div className="divide-y divide-border rounded-xl border border-border">
              {board.tasks.map((task, i) => {
                const Icon = {
                  done: CircleCheck,
                  running: LoaderCircle,
                  pending: Circle,
                  cancelled: X,
                  failed: CircleAlert,
                }[task.state];
                const summary = (
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <Icon
                      size={17}
                      aria-hidden
                      className={cn(
                        "mt-0.5 shrink-0 text-muted-foreground",
                        task.state === "done" && "text-emerald-600",
                        task.state === "running" &&
                          "animate-spin text-primary motion-reduce:animate-none",
                      )}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 font-medium wrap-anywhere">
                        {i + 1}. {task.title}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {task.previous && (
                          <>
                            <span className="wrap-anywhere">
                              {member(task.previous)}
                            </span>
                            <ArrowRight size={12} />
                          </>
                        )}
                        {task.worker && (
                          <span className="font-medium wrap-anywhere">
                            {member(task.worker)}
                          </span>
                        )}
                        <span>{t("swarm." + task.state)}</span>
                        {task.depends_on.length > 0 && (
                          <span className="inline-flex items-center gap-1">
                            <GitMerge size={12} />
                            {t("swarm.after", {
                              ids: task.depends_on.join(", "),
                            })}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
                return task.answer || task.note ? (
                  <details key={i} className="group p-3.5">
                    <summary className="flex cursor-pointer list-none items-center gap-2">
                      {summary}
                      <ChevronDown
                        size={15}
                        className="shrink-0 text-muted-foreground group-open:rotate-180"
                      />
                    </summary>
                    <div className="mt-3 border-t border-border pt-3 ps-1">
                      <StepResult task={task} />
                    </div>
                  </details>
                ) : (
                  <div
                    key={i}
                    className="flex flex-wrap items-center gap-2 p-3.5"
                  >
                    {summary}
                    {task.state === "pending" && !task.previous && running && (
                      <select
                        aria-label={t("swarm.assign", { n: i + 1 })}
                        value={task.worker ?? ""}
                        disabled={pending}
                        className="max-w-36 cursor-pointer truncate rounded-md border border-border bg-background px-2 py-1.5 text-xs text-foreground"
                        onChange={(e) =>
                          assign({
                            run: board.run_id,
                            step: i + 1,
                            worker: Number(e.target.value) || null,
                          })
                        }
                      >
                        <option value="">{t("swarm.claim")}</option>
                        {board.members.map((m, n) => (
                          <option key={m.agent_id} value={n + 1}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
        {!showResultFirst && review}
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(
            board.delivery_failed
              ? "swarm.deliveryFailed"
              : running
                ? "swarm.background"
                : board.thread_id
                  ? "swarm.saved"
                  : "swarm.retention",
          )}
        </p>
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-border pt-4">
        {running ? (
          <Button loading={pending} onClick={stop}>
            <Square size={13} />
            {t("swarm.stop")}
          </Button>
        ) : (
          <>
            {result && (
              <Button onClick={() => void copy()}>
                <Copy size={14} />
                {t("swarm.copy")}
              </Button>
            )}
            <Button type="primary" onClick={edit}>
              {t("swarm.again")}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

export default function SwarmPanel({
  teamId,
  userId,
}: {
  teamId: string;
  userId: number;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const queryKey = queryKeys.swarm(userId, teamId);
  const board = useSwarmBoard(teamId, userId);
  const action = useMutation({
    mutationFn: (value: SwarmRequest | SwarmClaim | string) =>
      typeof value === "string"
        ? swarmApi.stop(teamId, value)
        : "run" in value
          ? swarmApi.assign(teamId, value)
          : swarmApi.start(teamId, value),
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, data);
      setEditing(false);
    },
    onError: (err) => {
      message.error(apiErrorMessage(err, t("swarm.error"), t));
      void client.invalidateQueries({ queryKey });
    },
  });
  if (board.isPending) return <p className="p-4">{t("common.loading")}</p>;
  if (board.isError)
    return (
      <div role="alert" className="space-y-2 p-4">
        <p>{apiErrorMessage(board.error, t("swarm.error"), t)}</p>
        <Button onClick={() => void board.refetch()}>{t("swarm.retry")}</Button>
      </div>
    );
  const data = board.data;
  if (!data || (editing && !isSwarmRunning(data)))
    return (
      <Setup
        teamId={teamId}
        userId={userId}
        previousRun={data ?? undefined}
        start={action.mutate}
        pending={action.isPending}
        back={data ? () => setEditing(false) : undefined}
      />
    );
  return (
    <Run
      board={data}
      inline={false}
      assign={action.mutate}
      pending={action.isPending}
      stop={() => action.mutate(data.run_id)}
      edit={() => setEditing(true)}
    />
  );
}
