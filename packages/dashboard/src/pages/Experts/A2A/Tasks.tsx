import { Progress, Retry } from "./Progress";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Input, Select, Spin, Segmented, cn } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  a2a,
  type Job,
  type Task,
  type Peer,
  type Content,
} from "@/api/modules/a2a";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useServerTimezone } from "@/hooks/useServerTimezone";
import { formatServerDateTime } from "@/utils/formatMessageTime";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  ClipboardList,
  FileDown,
  History,
  RefreshCw,
  Send,
} from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import {
  OctopCardState,
  type OctopCardStateTone,
} from "@/components/OctopCard";
import { Panel, Section, useAction } from "./shared";

function state(task: Task) {
  return task.status.state.replace(/^TASK_STATE_/, "");
}
function running(task: Task) {
  return ["SUBMITTED", "WORKING"].includes(state(task));
}
function waiting(task: Task) {
  return ["INPUT_REQUIRED", "AUTH_REQUIRED"].includes(state(task));
}
function updated(task: Task) {
  return Date.parse(task.status.timestamp ?? "") / 1000 || 0;
}

function TaskState({ task }: { task: Task }) {
  const { t } = useTranslation();
  const status = state(task);
  let tone: OctopCardStateTone = "neutral";
  if (task.paused || waiting(task)) tone = "warning";
  else if (running(task)) tone = "info";
  else if (status === "COMPLETED") tone = "success";
  else if (["FAILED", "REJECTED"].includes(status)) tone = "danger";
  return (
    <OctopCardState tone={tone} role="status">
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {task.paused
        ? t("a2a.paused")
        : t("a2a.state." + status, { defaultValue: status })}
    </OctopCardState>
  );
}

function Parts({ content }: { content?: Content }) {
  const { t } = useTranslation();
  if (!content?.parts?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-4 py-3 leading-relaxed">
      {content.parts.map((part, index) => (
        <span
          key={index}
          className={cn(
            "whitespace-pre-wrap wrap-break-word empty:hidden",
            part.text == null && "block",
          )}
        >
          {part.text ??
            (part.raw ? (
              <a
                className="inline-flex items-center gap-2 font-medium text-(--fn-text-brand) underline underline-offset-2"
                href={"data:application/octet-stream;base64," + part.raw}
                download={part.filename || "attachment"}
              >
                <FileDown size={16} />
                {part.filename || t("a2a.download")}
              </a>
            ) : (
              (part.url ?? JSON.stringify(part.data, null, 2))
            ))}
        </span>
      ))}
    </div>
  );
}

function SendForm({
  agent,
  peer,
  task,
  sent,
}: {
  agent: string;
  peer?: Peer;
  task?: Task;
  sent: (task: Task) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [skill, setSkill] = useState("");
  const [reply, setReply] = useState<Content>();
  const { busy, run, notice } = useAction();
  const skills =
    peer?.skills.filter((s) => s.id.startsWith("octop/skill/")) ?? [];
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground">
        {t(stateIsAuth(task) ? "a2a.waitOwner" : "a2a.remoteData")}
      </p>
      {!!skills.length && (
        <Select
          className="w-full"
          value={skill}
          onChange={setSkill}
          options={[
            { label: t("a2a.standard"), value: "" },
            ...skills.map((s) => ({
              label: s.name,
              value: s.id.slice("octop/skill/".length),
            })),
          ]}
        />
      )}
      <Input.TextArea
        rows={4}
        maxLength={32000}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("a2a.message")}
      />
      {notice}
      <Button
        type="primary"
        loading={busy}
        disabled={!text.trim()}
        onClick={() =>
          run(async () => {
            const result = await a2a.send(
              agent,
              text.trim(),
              skill || undefined,
              task?.id,
            );
            setText("");
            if ("message" in result) setReply(result.message);
            else sent(result);
          })
        }
      >
        {t(task ? "a2a.resume" : "a2a.send")}
      </Button>
      <Parts content={reply} />
    </div>
  );
}

function stateIsAuth(task?: Task) {
  return task?.status.state === "TASK_STATE_AUTH_REQUIRED";
}

export function SendTask({
  peer,
  close,
  sent,
}: {
  peer: Peer;
  close: () => void;
  sent: (job: Job) => void;
}) {
  return (
    <Panel icon={Send} title={peer.name} close={close}>
      <SendForm
        agent={peer.agent_id}
        peer={peer}
        sent={(task) =>
          sent({ agent_id: peer.agent_id, label: peer.name, task })
        }
      />
    </Panel>
  );
}

function TaskDetail({
  job,
  peers,
  sent,
  close,
  changed,
}: {
  job: Job;
  peers: Peer[];
  sent: (job: Job) => void;
  close: () => void;
  changed: () => void;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const navigate = useNavigate();
  const tz = useServerTimezone();
  const { busy, confirm, notice, run } = useAction();
  const q = useQuery({
    queryKey: ["a2a", user?.id, "task", job.agent_id, job.key_id, job.task.id],
    queryFn: () => a2a.inspect(job),
    refetchInterval: (query) =>
      query.state.data && running(query.state.data) ? 2000 : false,
    retry: false,
    gcTime: 0,
  });
  const task = q.data ?? job.task;
  const canPause =
    !!job.key_id ||
    peers.some((p) => p.agent_id === job.agent_id && p.url.includes("/a2a/"));
  const approvalThread = job.key_id && stateIsAuth(task) ? task.thread : null;
  async function refresh() {
    await q.refetch();
    changed();
  }
  return (
    <Panel
      icon={ClipboardList}
      title={job.label}
      close={close}
      footer={
        <div className="flex flex-wrap gap-2">
          {canPause && running(task) && (
            <Button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await a2a.inspect(job, task.paused ? "resume" : "pause");
                  await refresh();
                })
              }
            >
              {t(task.paused ? "a2a.unpause" : "a2a.pause")}
            </Button>
          )}
          <Button icon={<RefreshCw size={15} />} onClick={() => void refresh()}>
            {t("a2a.refresh")}
          </Button>
          {(running(task) || waiting(task)) && (
            <Button
              danger
              loading={busy}
              onClick={() =>
                confirm(t("a2a.cancel"), t("a2a.cancelHint"), async () => {
                  await a2a.inspect(job, "cancel");
                  await refresh();
                })
              }
            >
              {t("a2a.cancel")}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TaskState task={task} />
        <span className="text-xs text-muted-foreground">
          {t(job.key_id ? "a2a.inbound" : "a2a.outbound")}{" "}
          {updated(task) > 0 && " · " + formatServerDateTime(updated(task), tz)}
        </span>
      </div>
      {task.interrupted && (
        <Alert showIcon type="warning" description={t("a2a.interrupted")} />
      )}
      {task.paused && (
        <Alert type="info" showIcon description={t("a2a.pauseHint")} />
      )}
      <Progress task={task} />
      {q.isLoading && <Spin />}
      {q.isError && <p role="alert">{t("a2a.taskFailed")}</p>}
      <Parts content={task.status.message} />
      {!!task.artifacts?.length && (
        <section className="space-y-2">
          <strong className="block font-medium">{t("a2a.result")}</strong>
          {task.artifacts.map((item, i) => (
            <Parts key={i} content={item} />
          ))}
        </section>
      )}
      {!!task.history?.length && (
        <Section icon={History} title={t("a2a.history")}>
          {task.history.map((item, i) => (
            <Parts key={i} content={item} />
          ))}
        </Section>
      )}
      {approvalThread && (
        <Button
          type="primary"
          onClick={() =>
            navigate(
              "/chat/" +
                encodeURIComponent(job.agent_id) +
                "/" +
                encodeURIComponent(approvalThread),
            )
          }
        >
          {t("a2a.approval")}
        </Button>
      )}
      {waiting(task) && !job.key_id && (
        <SendForm
          task={task}
          agent={job.agent_id}
          sent={() => void refresh()}
        />
      )}
      {!job.key_id &&
        (q.isError ||
          ["FAILED", "REJECTED", "CANCELED"].includes(state(task))) && (
          <Retry job={job} peers={peers} sent={sent} />
        )}
      {notice}
      <div className="break-all text-xs text-muted-foreground">
        {t("a2a.taskId")} · {task.id}
      </div>
    </Panel>
  );
}

export function Tasks({
  initial,
  peers = [],
  focused,
}: {
  initial?: Job;
  peers?: Peer[];
  focused?: string | null;
}) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const tz = useServerTimezone();
  const [filter, setFilter] = useState("all");
  const [choice, setChosen] = useState<Job | null | undefined>(initial);
  const q = useQuery({
    queryKey: ["a2a", user?.id, "tasks"],
    queryFn: a2a.tasks,
    refetchInterval: 10000,
  });
  // The list reads local snapshots. Refresh remote handles separately so an
  // offline peer never delays the first render or other experts' approvals.
  const chosen =
    choice === undefined && focused
      ? q.data?.find((j) => j.task.id === focused)
      : choice;
  const active = (q.data ?? []).filter(
    (job) =>
      !job.key_id &&
      running(job.task) &&
      !(job.agent_id === chosen?.agent_id && job.task.id === chosen.task.id),
  );
  useQuery({
    queryKey: [
      "a2a",
      user?.id,
      "poll",
      active.map((job) => [job.agent_id, job.task.id]),
    ],
    enabled: active.length > 0,
    queryFn: async ({ signal }) => {
      for (let i = 0; i < active.length && !signal.aborted; i += 4) {
        await Promise.allSettled(
          active.slice(i, i + 4).map((job) => a2a.inspect(job)),
        );
      }
      if (!signal.aborted) await q.refetch();
      return null;
    },
    gcTime: 0,
    refetchInterval: 10000,
  });
  const jobs = (q.data ?? [])
    .filter(
      ({ task }) =>
        filter === "all" ||
        (filter === "working" && running(task)) ||
        (filter === "attention" && (waiting(task) || task.paused)),
    )
    .sort((a, b) => updated(b.task) - updated(a.task));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          size="small"
          aria-label={t("a2a.tasks")}
          value={filter}
          onChange={setFilter}
          options={["all", "working", "attention"].map((value) => ({
            value,
            label: t("a2a.taskFilters." + value),
          }))}
        />
        <Button
          size="small"
          icon={<RefreshCw size={14} />}
          onClick={() => void q.refetch()}
        >
          {t("a2a.refresh")}
        </Button>
      </div>
      {q.isLoading ? (
        <Spin />
      ) : q.isError ? (
        <EmptyState
          variant="error"
          title={t("a2a.failed")}
          actionLabel={t("a2a.refresh")}
          onAction={() => void q.refetch()}
        />
      ) : !jobs.length ? (
        <EmptyState
          variant="mascot"
          title={t(filter === "all" ? "a2a.noTasks" : "a2a.noTasksFiltered")}
        />
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {jobs.map((job) => (
            <button
              key={JSON.stringify([job.agent_id, job.key_id, job.task.id])}
              type="button"
              onClick={() => setChosen(job)}
              className="flex w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-accent) max-sm:gap-2 max-sm:px-3"
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-[10px]",
                  job.key_id
                    ? "bg-muted text-muted-foreground"
                    : "bg-(--fn-color-brand-bg) text-(--fn-text-brand)",
                )}
              >
                {job.key_id ? (
                  <ArrowDownLeft size={18} />
                ) : (
                  <ArrowUpRight size={18} />
                )}
              </span>
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block truncate font-medium" title={job.label}>
                  {job.label}
                </span>
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span>{t(job.key_id ? "a2a.inbound" : "a2a.outbound")}</span>
                  {updated(job.task) > 0 && (
                    <time>{formatServerDateTime(updated(job.task), tz)}</time>
                  )}
                </span>
              </span>
              <TaskState task={job.task} />
              <ChevronRight
                size={15}
                className="shrink-0 text-muted-foreground max-sm:hidden"
              />
            </button>
          ))}
        </div>
      )}
      {!!jobs.length && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("a2a.tasksHint")}
        </p>
      )}
      {chosen && (
        <TaskDetail
          key={chosen.task.id}
          job={chosen}
          peers={peers}
          sent={(job) => {
            setChosen(job);
            void q.refetch();
          }}
          changed={() => void q.refetch()}
          close={() => {
            setChosen(null);
            void q.refetch();
          }}
        />
      )}
    </div>
  );
}

export function Activity({ names }: { names: Map<string, string> }) {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const tz = useServerTimezone();
  const q = useQuery({
    queryKey: ["a2a", user?.id, "activity"],
    queryFn: a2a.activity,
  });
  if (q.isLoading) return <Spin />;
  if (q.isError) return <p role="alert">{t("a2a.failed")}</p>;
  return (
    <div className="divide-y divide-border">
      {!q.data?.length && (
        <EmptyState variant="mascot" title={t("a2a.noActivity")} />
      )}
      {q.data?.map((item, i) => (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3"
          key={i}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <History size={16} />
          </span>
          <span className="min-w-0 flex-1 wrap-break-word">
            {t("a2a.events." + item.action.slice(4), {
              defaultValue: item.action,
            })}{" "}
            · {names.get(item.target ?? "") ?? item.target}
          </span>
          <time className="text-xs text-muted-foreground max-sm:w-full max-sm:pl-11">
            {formatServerDateTime(item.ts, tz)}
          </time>
        </div>
      ))}
    </div>
  );
}
