import { useState } from "react";
import { Button, Input, Select, Progress as TaskProgress } from "@octop/ui";
import { useTranslation } from "react-i18next";
import { a2a, type Job, type Peer, type Task } from "@/api/modules/a2a";
import { Globe2, RotateCcw, UserRound } from "lucide-react";
import { OctopCardState } from "@/components/OctopCard";
import { Section, useAction } from "./shared";

export function Progress({ task }: { task: Task }) {
  const { t } = useTranslation();
  const steps = task.steps ?? [];
  if (!steps.length) return null;
  const done = steps.filter((s) =>
    ["done", "completed", "succeeded"].includes(s.state),
  ).length;
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <strong className="block font-medium">
        {t("a2a.memberProgress", { done, total: steps.length })}
      </strong>
      <TaskProgress
        aria-label={t("a2a.memberProgress", { done, total: steps.length })}
        value={Math.round((100 * done) / steps.length)}
        indicatorClassName={done === steps.length ? "bg-success" : "bg-primary"}
      />
      <ol className="m-0 list-none space-y-2 p-0">
        {steps.map((s, i) => (
          <li key={i} className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-2 wrap-break-word">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                {s.remote ? <Globe2 size={16} /> : <UserRound size={16} />}
              </span>
              <span>
                {s.name}{" "}
                {s.remote && (
                  <small className="text-muted-foreground">
                    · {t("a2a.remote")}
                  </small>
                )}
              </span>
            </span>
            <OctopCardState
              tone={
                s.state === "done"
                  ? "success"
                  : s.state === "failed"
                    ? "danger"
                    : s.state === "cancelled"
                      ? "neutral"
                      : "info"
              }
            >
              {t("a2a.stepState." + s.state, { defaultValue: s.state })}
            </OctopCardState>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Retry({
  job,
  peers,
  sent,
}: {
  job: Job;
  peers: Peer[];
  sent: (job: Job) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(job.task.input ?? "");
  const [id, setId] = useState(job.agent_id);
  const { busy, confirm, notice } = useAction();
  const [immediate, setImmediate] = useState("");
  const target = peers.find((p) => p.agent_id === id && p.enabled);
  return (
    <Section icon={RotateCcw} title={t("a2a.retry")}>
      <p>{t("a2a.retryHint")}</p>
      <Select
        className="w-full"
        value={id}
        onChange={setId}
        options={peers
          .filter((p) => p.enabled)
          .map((p) => ({ label: p.name, value: p.agent_id }))}
      />
      <Input.TextArea
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {notice}
      <Button
        disabled={!target || !text.trim()}
        loading={busy}
        onClick={() =>
          target &&
          confirm(
            t("a2a.sendAgain"),
            t("a2a.retryConfirm", { name: target.name }),
            async () => {
              const result = await a2a.send(target.agent_id, text.trim());
              if ("message" in result)
                setImmediate(
                  result.message.parts?.map((p) => p.text ?? "").join("\n") ??
                    "",
                );
              else
                sent({
                  agent_id: target.agent_id,
                  label: target.name,
                  task: result,
                });
            },
          )
        }
      >
        {t("a2a.sendAgain")}
      </Button>
      {immediate && <p>{immediate}</p>}
    </Section>
  );
}
