import { Alert, Typography } from "@/ui";
import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  CodexReviewRun,
  LastExtractRun,
} from "../../../api/modules/memoryDashboard";
import { useServerTimezone } from "../../../hooks/useServerTimezone";
import { formatServerIsoDateTime } from "../../../utils/formatMessageTime";

function ServerExtraction({
  run,
  flat = false,
}: {
  run: LastExtractRun;
  flat?: boolean;
}) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();

  const reason = run.failure_reason?.trim();
  const timedOut = /timeout|timed[\s_-]*out|超时/i.test(reason ?? "");
  const message = reason
    ? timedOut
      ? t("memory.pipeline.extractTimeout", "最近提取超时，已降级")
      : t("memory.pipeline.extractDegraded", "最近提取未完成，已降级")
    : run.quiet
    ? t("memory.pipeline.extractQuiet", "最近提取完成，无新增记忆")
    : t("memory.pipeline.extractSuccess", "最近提取成功");

  if (flat) {
    const ToneIcon = reason ? AlertTriangle : run.quiet ? Info : CheckCircle2;
    const toneClass = reason
      ? "text-warning-foreground"
      : run.quiet
      ? "text-info"
      : "text-success";
    return (
      <div
        data-source="server"
        data-tone={reason ? "warning" : run.quiet ? "info" : "success"}
        role="status"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <ToneIcon
            size={14}
            strokeWidth={1.9}
            className={`shrink-0 ${toneClass}`}
            aria-hidden
          />
          <span
            data-source-label=""
            className="text-xs font-medium text-muted-foreground"
          >
            {t("memory.pipeline.serverExtraction", "上一次服务端提取")}
          </span>
          <span className="text-xs text-border" aria-hidden>
            ·
          </span>
          <span className="text-[13px] font-medium text-foreground">
            {message}
          </span>
          {run.timestamp && (
            <span className="ms-auto text-xs tabular-nums text-muted-foreground">
              {formatServerIsoDateTime(run.timestamp, timeZone)}
            </span>
          )}
        </div>
        {reason && (
          <div className="mt-1.5 pl-[22px] text-xs leading-[1.55] text-muted-foreground">
            <p className="m-0">
              {/no LLM backend configured/i.test(reason)
                ? t(
                    "memory.pipeline.missingServerModel",
                    "此记录来自服务端提取。如需启用服务端提取，请为 Memory 服务配置模型。",
                  )
                : t(
                    "memory.pipeline.extractFailureHint",
                    "已有记忆仍可使用。可在记忆设置中调整提取模型、输出预算和请求超时。",
                  )}
            </p>
            <details className="mt-1">
              <summary className="cursor-pointer font-medium text-foreground/80">
                {t("memory.pipeline.extractFailureDetails", "失败详情")}
              </summary>
              <pre className="mt-1 mb-0 whitespace-pre-wrap [overflow-wrap:anywhere] rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 font-mono text-[11px] leading-[1.5] text-muted-foreground">
                {reason}
              </pre>
            </details>
          </div>
        )}
      </div>
    );
  }

  return (
    <Alert
      style={{ marginBottom: 16 }}
      showIcon
      type={reason ? "warning" : run.quiet ? "info" : "success"}
      message={message}
      description={
        <>
          {run.timestamp && (
            <Typography.Text type="secondary">
              {formatServerIsoDateTime(run.timestamp, timeZone)}
            </Typography.Text>
          )}
          {reason && (
            <>
              <p>
                {/no LLM backend configured/i.test(reason)
                  ? t(
                      "memory.pipeline.missingServerModel",
                      "此记录来自服务端提取。如需启用服务端提取，请为 Memory 服务配置模型。",
                    )
                  : t(
                      "memory.pipeline.extractFailureHint",
                      "已有记忆仍可使用。可在记忆设置中调整提取模型、输出预算和请求超时。",
                    )}
              </p>
              <details>
                <summary>
                  {t("memory.pipeline.extractFailureDetails", "失败详情")}
                </summary>
                <pre
                  style={{
                    whiteSpace: "pre-wrap",
                    overflowWrap: "anywhere",
                    marginBottom: 0,
                  }}
                >
                  {reason}
                </pre>
              </details>
            </>
          )}
        </>
      }
    />
  );
}

export default function LastExtractionStatus({
  run,
  codex,
  flat = false,
}: {
  run?: LastExtractRun | null;
  codex?: CodexReviewRun | null;
  flat?: boolean;
}) {
  const { t } = useTranslation();
  const timeZone = useServerTimezone();
  const reviewSummary = codex
    ? codex.status === "proposed"
      ? t("memory.pipeline.codexProposed", "已提交 {{count}} 条候选", {
          count: codex.proposals,
        })
      : codex.status === "finished_without_proposal"
      ? t("memory.pipeline.codexFinished", "复核续轮已结束，未收到候选")
      : t("memory.pipeline.codexCaptured", "原文已上报，尚无复核结果记录")
    : "";
  const review = codex && (
    <Alert
      style={flat ? undefined : { marginBottom: 16 }}
      showIcon
      type={codex.status === "proposed" ? "success" : "info"}
      message={t("memory.pipeline.codexReview", "最近 Codex 复核")}
      description={
        <>
          <div>{reviewSummary}</div>
          <Typography.Text type="secondary">
            {t("memory.pipeline.codexEvidenceTime", "本轮原文时间 {{time}}", {
              time: formatServerIsoDateTime(codex.timestamp, timeZone),
            })}
            {codex.model && ` · ${codex.model}`}
          </Typography.Text>
        </>
      }
    />
  );
  if (flat) {
    const server = run && <ServerExtraction run={run} flat />;
    const reviewBlock = codex && (
      <div
        data-source="review"
        data-tone={codex.status === "proposed" ? "success" : "info"}
        role="status"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {codex.status === "proposed" ? (
            <CheckCircle2
              size={14}
              strokeWidth={1.9}
              className="shrink-0 text-success"
              aria-hidden
            />
          ) : (
            <Info
              size={14}
              strokeWidth={1.9}
              className="shrink-0 text-info"
              aria-hidden
            />
          )}
          <span className="text-xs font-medium text-muted-foreground">
            {t("memory.pipeline.codexReview", "最近 Codex 复核")}
          </span>
          <span className="text-xs text-border" aria-hidden>
            ·
          </span>
          <span className="text-[13px] font-medium text-foreground">
            {reviewSummary}
          </span>
          <span className="ms-auto text-xs tabular-nums text-muted-foreground">
            {t("memory.pipeline.codexEvidenceTime", "本轮原文时间 {{time}}", {
              time: formatServerIsoDateTime(codex.timestamp, timeZone),
            })}
            {codex.model && ` · ${codex.model}`}
          </span>
        </div>
      </div>
    );
    return codex &&
      run?.timestamp &&
      Date.parse(codex.timestamp) > Date.parse(run.timestamp) ? (
      <>
        {reviewBlock}
        {server}
      </>
    ) : (
      <>
        {server}
        {reviewBlock}
      </>
    );
  }
  if (!codex) return run ? <ServerExtraction run={run} /> : null;
  if (!run) return review;
  const serverLabel = t("memory.pipeline.serverExtraction", "上一次服务端提取");
  if (
    run.timestamp &&
    Date.parse(codex.timestamp) > Date.parse(run.timestamp)
  ) {
    return (
      <>
        {review}
        <details style={{ marginBottom: 16 }}>
          <summary>
            {serverLabel} · {formatServerIsoDateTime(run.timestamp, timeZone)}
          </summary>
          <ServerExtraction run={run} />
        </details>
      </>
    );
  }
  return (
    <>
      <Typography.Text>{serverLabel}</Typography.Text>
      <ServerExtraction run={run} />
      {review}
    </>
  );
}
