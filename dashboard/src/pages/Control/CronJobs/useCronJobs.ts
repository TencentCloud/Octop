import { useState, useEffect, useCallback, useRef } from "react";
import type { Dayjs } from "dayjs";
import { useTranslation } from "react-i18next";
import { octopCronApi } from "../../../api/modules/cronjob";
import { octopThreadsApi } from "../../../api/modules/octopThreads";
import { useAgent } from "../../../context/AgentContext";
import type {
  CronJobSpecOutput,
  OctopCronPatchBody,
  OctopCronRow,
} from "../../../api/types";
import {
  LATEST_SESSION_TARGET,
  THREAD_TARGET_PREFIX,
  channelFromSessionKey,
  cronDisplayChannel,
  pinnedThreadId,
} from "./cronDisplay";
import { presetToCron, cronToPreset } from "./components/constants";
import {
  isOnceTrigger,
  onceRunAtFromTrigger,
  scheduleFieldFromTrigger,
} from "./onceSchedule";
import { message } from "@/utils/antdMessage";

import {
  defaultModelFromForm,
  defaultModelToForm,
} from "../../../utils/modelOptions";

type CronJob = CronJobSpecOutput;

/** Octop-aligned form values for create / edit drawer. */
export interface CronJobFormValues {
  id?: string;
  name: string;
  enabled: boolean;
  schedule: {
    type: "cron";
    cron?: string;
    timezone: string;
  };
  _scheduleMode?: "preset" | "custom" | "agently" | "once";
  mail_instance_id?: string;
  /** Server-timezone wall clock (`YYYY-MM-DDTHH:mm:ss`) or a DatePicker value. */
  run_at?: string | Dayjs;
  _preset?: string;
  prompt: string;
  task_type: "text" | "agent" | "script";
  allow_all: boolean;
  script_lang?: "python" | "bash" | "powershell";
  script_source?: "inline" | "file";
  script_path?: string;
  model?: string;
  fresh_thread: boolean;
  /** ``latest`` or a historical thread id. Ignored while ``fresh_thread`` is on. */
  session_target?: string;
  /** Preserved channel key when the choice is "latest". */
  session_key?: string | null;
  mcp_servers?: string[];
  knowledge_base_ids?: string[];
}

function promptLabel(prompt: string, id: string): string {
  const text = prompt.trim();
  if (!text) return id;
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

function fromOctop(
  row: OctopCronRow,
  timezone: string,
  threadChannels?: ReadonlyMap<string, string>,
): CronJob {
  const cron = scheduleFieldFromTrigger(row.trigger);
  const channel = cronDisplayChannel(row.session_key, threadChannels);

  return {
    id: row.id,
    name: row.name?.trim() || promptLabel(row.prompt, row.id),
    enabled: row.enabled,
    schedule: {
      type: "cron",
      cron,
      timezone,
    },
    task_type:
      row.task_type === "text" || row.task_type === "script"
        ? row.task_type
        : "agent",
    model: row.model ?? undefined,
    request: {
      input: [
        {
          role: "user",
          content: [{ text: row.prompt || "", type: "text" }],
        },
      ],
    },
    dispatch: {
      type: "channel",
      channel,
      target: {
        user_id: "admin",
        session_id: "default",
      },
      mode: "final",
    },
    meta: {
      orca_agent_id: row.agent_id,
      octop_fresh_thread: row.fresh_thread,
      octop_session_key: row.session_key,
      octop_model: row.model,
      octop_task_type: row.task_type,
      octop_allow_all: Boolean(row.allow_all),
      octop_script_lang: row.script_lang,
      octop_script_source: row.script_source,
      octop_script_path: row.script_path,
      octop_mcp_servers: row.mcp_servers ?? [],
      octop_knowledge_base_ids: row.knowledge_base_ids ?? [],
      octop_last_run_at: row.last_run_at,
      octop_last_status: row.last_status,
      octop_last_error: row.last_error,
    },
  };
}

export function jobToFormValues(
  job: CronJob,
  timezone: string,
): CronJobFormValues {
  const meta = (job.meta as Record<string, unknown> | undefined) ?? {};
  const input = job.request?.input;
  let prompt = "";
  if (Array.isArray(input) && input.length > 0) {
    const last = input[input.length - 1] as
      | { content?: Array<{ type: string; text: string }> }
      | undefined;
    const part = last?.content?.find?.((c) => c.type === "text");
    if (part?.text) prompt = part.text;
  }
  const rawTrigger = job.schedule?.cron || "";
  const once = isOnceTrigger(rawTrigger);
  const mail = rawTrigger.startsWith("agently:");
  const cronExpr = once || mail ? "" : rawTrigger;
  const matchedPreset = cronToPreset(cronExpr);
  return {
    id: job.id,
    name: job.name || "",
    enabled: Boolean(job.enabled),
    schedule: {
      type: "cron",
      cron: cronExpr,
      timezone,
    },
    run_at: once ? onceRunAtFromTrigger(rawTrigger) : undefined,
    prompt,
    task_type:
      job.task_type === "text" || job.task_type === "script"
        ? job.task_type
        : "agent",
    allow_all: Boolean(meta.octop_allow_all),
    script_lang:
      meta.octop_script_lang === "bash" ||
      meta.octop_script_lang === "powershell"
        ? meta.octop_script_lang
        : "python",
    script_source: meta.octop_script_source === "file" ? "file" : "inline",
    script_path:
      typeof meta.octop_script_path === "string" ? meta.octop_script_path : "",
    model: defaultModelToForm(
      job.model ??
        (typeof meta.octop_model === "string" ? meta.octop_model : undefined),
    ),
    fresh_thread: Boolean(meta.octop_fresh_thread),
    session_target: sessionTargetFromKey(
      typeof meta.octop_session_key === "string" ? meta.octop_session_key : "",
    ),
    session_key:
      typeof meta.octop_session_key === "string" &&
      !pinnedThreadId(meta.octop_session_key)
        ? meta.octop_session_key
        : null,
    mcp_servers: Array.isArray(meta.octop_mcp_servers)
      ? (meta.octop_mcp_servers as string[])
      : [],
    knowledge_base_ids: Array.isArray(meta.octop_knowledge_base_ids)
      ? (meta.octop_knowledge_base_ids as string[])
      : [],
    _scheduleMode: once
      ? "once"
      : mail
      ? "agently"
      : matchedPreset
      ? "preset"
      : "custom",
    mail_instance_id: mail ? rawTrigger.slice("agently:".length) : undefined,
    _preset: matchedPreset || "daily_9am",
  };
}

function onceTriggerFromForm(values: CronJobFormValues): string {
  const raw = values.run_at;
  const text =
    typeof raw === "string"
      ? raw.trim()
      : raw?.format("YYYY-MM-DDTHH:mm:ss") ?? "";
  return `date:${text.replace(" ", "T")}`;
}

function resolveCronExpression(values: CronJobFormValues): string {
  if (values._scheduleMode === "once") {
    return onceTriggerFromForm(values);
  }
  if (values._scheduleMode === "agently") {
    return `agently:${values.mail_instance_id || ""}`;
  }
  if (values._scheduleMode === "preset" && values._preset) {
    const presetCron = presetToCron(values._preset);
    if (presetCron) return `cron:${presetCron}`;
  }
  const cron = values.schedule?.cron || "";
  return /^(cron|interval|date|agently):/.test(cron) ? cron : `cron:${cron}`;
}

function sessionTargetFromKey(sessionKey: string): string {
  return pinnedThreadId(sessionKey) || LATEST_SESSION_TARGET;
}

/** Channel key, ``latest``, or ``thread:{id}``. Fresh runs drop a history pin. */
function sessionKeyFromForm(values: CronJobFormValues): string | null {
  const kept =
    typeof values.session_key === "string" &&
    values.session_key &&
    !values.session_key.startsWith(THREAD_TARGET_PREFIX)
      ? values.session_key
      : "";
  if (values.fresh_thread) {
    return kept || LATEST_SESSION_TARGET;
  }
  const target = values.session_target || LATEST_SESSION_TARGET;
  if (target === LATEST_SESSION_TARGET) {
    return kept || LATEST_SESSION_TARGET;
  }
  return `${THREAD_TARGET_PREFIX}${target}`;
}

export function toOctopCreateBody(values: CronJobFormValues) {
  const scriptFile =
    values.task_type === "script" && values.script_source === "file";
  const scriptPath = (values.script_path || "").trim();
  return {
    name: (values.name || "").trim(),
    trigger: resolveCronExpression(values),
    prompt: scriptFile ? scriptPath : values.prompt.trim(),
    task_type: values.task_type,
    session_key: sessionKeyFromForm(values),
    fresh_thread: Boolean(values.fresh_thread),
    enabled: Boolean(values.enabled),
    model:
      values.task_type === "script" ? null : defaultModelFromForm(values.model),
    mcp_servers: values.task_type === "script" ? [] : values.mcp_servers ?? [],
    knowledge_base_ids:
      values.task_type === "script" ? [] : values.knowledge_base_ids ?? [],
    allow_all: values.task_type === "agent" && Boolean(values.allow_all),
    script_lang:
      values.task_type === "script" ? values.script_lang || "python" : null,
    script_source:
      values.task_type === "script" ? values.script_source || "inline" : null,
    script_path: scriptFile ? scriptPath : null,
  };
}

function sameStringArray(
  left: string[] | undefined,
  right: string[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

export function toOctopPatchBody(
  values: CronJobFormValues,
  originalValues: CronJobFormValues,
): OctopCronPatchBody {
  const next = toOctopCreateBody(values);
  const original = toOctopCreateBody(originalValues);
  const patch: OctopCronPatchBody = {};

  if (next.name !== original.name) patch.name = next.name;
  if (next.trigger !== original.trigger) patch.trigger = next.trigger;
  if (next.prompt !== original.prompt) patch.prompt = next.prompt;
  if (next.task_type !== original.task_type) patch.task_type = next.task_type;
  if (next.session_key !== original.session_key) {
    patch.session_key = next.session_key;
  }
  if (next.fresh_thread !== original.fresh_thread) {
    patch.fresh_thread = next.fresh_thread;
  }
  if (next.enabled !== original.enabled) patch.enabled = next.enabled;
  if (next.allow_all !== original.allow_all) patch.allow_all = next.allow_all;
  if (next.script_lang !== original.script_lang)
    patch.script_lang = next.script_lang;
  if (next.script_source !== original.script_source)
    patch.script_source = next.script_source;
  if (next.script_path !== original.script_path)
    patch.script_path = next.script_path;
  if (next.model !== original.model) patch.model = next.model;
  if (!sameStringArray(next.mcp_servers, original.mcp_servers)) {
    patch.mcp_servers = next.mcp_servers;
  }

  return patch;
}

export function useCronJobs() {
  const { t } = useTranslation();
  const { activeAgentId, activeAgent } = useAgent();
  const canManageJobs = activeAgent?.is_owner === true;
  const [jobs, setJobs] = useState<CronJob[]>([]);
  /** Which agent the currently painted `jobs` belong to (may lag activeAgent). */
  const [jobsOwnerId, setJobsOwnerId] = useState<string | null>(null);
  /**
   * Only true on cold start with nothing to paint.
   * Expert switches never flip this — they keep shell + previous list until new data.
   */
  const [loading, setLoading] = useState(false);
  /** Background revalidate / expert switch in flight. */
  const [refreshing, setRefreshing] = useState(false);
  const [cronTimezone, setCronTimezone] = useState("UTC");
  const fetchGenRef = useRef(0);
  const timezoneRef = useRef(cronTimezone);
  timezoneRef.current = cronTimezone;
  const activeAgentRef = useRef(activeAgentId);
  activeAgentRef.current = activeAgentId;
  const canManageRef = useRef(canManageJobs);
  canManageRef.current = canManageJobs;
  const jobsOwnerRef = useRef<string | null>(null);
  jobsOwnerRef.current = jobsOwnerId;
  /** Per-agent list cache — instant paint when hopping back to an expert. */
  const jobsCacheRef = useRef(new Map<string, CronJob[]>());
  const threadChannelsRef = useRef(new Map<string, string>());

  const resolveThreadChannels = useCallback(
    async (agentId: string, sessionKeys: string[]) => {
      const missing = sessionKeys.some((key) => {
        const threadId = pinnedThreadId(key);
        return Boolean(threadId) && !threadChannelsRef.current.has(threadId);
      });
      if (!missing) return threadChannelsRef.current;
      try {
        const threads = await octopThreadsApi.list(agentId, 200);
        const next = new Map(threadChannelsRef.current);
        for (const thread of threads) {
          const channel =
            thread.channel_type ||
            channelFromSessionKey(thread.session_key || "");
          if (thread.thread_id && channel) next.set(thread.thread_id, channel);
        }
        threadChannelsRef.current = next;
      } catch (error) {
        console.error("Failed to resolve task thread channels", error);
      }
      return threadChannelsRef.current;
    },
    [],
  );

  const writeJobs = useCallback((agentId: string, next: CronJob[]) => {
    jobsCacheRef.current.set(agentId, next);
    if (activeAgentRef.current === agentId) {
      setJobs(next);
      setJobsOwnerId(agentId);
      jobsOwnerRef.current = agentId;
    }
  }, []);

  const patchJobs = useCallback(
    (agentId: string, updater: (prev: CronJob[]) => CronJob[]) => {
      const prev =
        activeAgentRef.current === agentId
          ? undefined
          : jobsCacheRef.current.get(agentId) ?? [];
      if (activeAgentRef.current === agentId) {
        setJobs((live) => {
          const next = updater(live);
          jobsCacheRef.current.set(agentId, next);
          return next;
        });
        setJobsOwnerId(agentId);
        jobsOwnerRef.current = agentId;
      } else {
        jobsCacheRef.current.set(agentId, updater(prev ?? []));
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void octopCronApi
      .settings()
      .then((s) => {
        if (!cancelled) setCronTimezone(s.timezone || "UTC");
      })
      .catch((error) => {
        console.error("Failed to load cron settings", error);
      });
    return () => {
      cancelled = true;
    };
  }, [activeAgentId]);

  // Timezone is display-only — remap without APIs or loading toggles.
  useEffect(() => {
    const agentId = activeAgentRef.current;
    setJobs((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((job) => {
        if (job.schedule.timezone === cronTimezone) return job;
        changed = true;
        return {
          ...job,
          schedule: { ...job.schedule, timezone: cronTimezone },
        };
      });
      if (changed && agentId) {
        jobsCacheRef.current.set(agentId, next);
      }
      return changed ? next : prev;
    });
  }, [cronTimezone]);

  const fetchJobs = useCallback(
    async (opts?: { soft?: boolean }) => {
      const agentId = activeAgentRef.current;
      if (!agentId || !canManageRef.current) {
        setJobs([]);
        setJobsOwnerId(null);
        jobsOwnerRef.current = null;
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const soft = Boolean(opts?.soft);
      const gen = ++fetchGenRef.current;
      const cached = jobsCacheRef.current.get(agentId);
      const hasCache = cached !== undefined;
      // Keep previous expert's rows as a placeholder so the list chrome
      // never unmounts on the first hop to an unseen expert.
      const hasPlaceholder = jobsOwnerRef.current != null || hasCache;

      if (soft) {
        setLoading(false);
        setRefreshing(true);
      } else if (hasCache) {
        setJobs(cached);
        setJobsOwnerId(agentId);
        jobsOwnerRef.current = agentId;
        setLoading(false);
        setRefreshing(true);
      } else if (hasPlaceholder) {
        setLoading(false);
        setRefreshing(true);
      } else {
        setLoading(true);
        setRefreshing(false);
      }

      try {
        const data = await octopCronApi.list(agentId);
        if (gen !== fetchGenRef.current) return;
        const channels = await resolveThreadChannels(
          agentId,
          (data || []).map((row) => row.session_key),
        );
        if (gen !== fetchGenRef.current) return;
        const mapped = (data || []).map((row) =>
          fromOctop(row, timezoneRef.current, channels),
        );
        writeJobs(agentId, mapped);
      } catch (error) {
        if (gen !== fetchGenRef.current) return;
        console.error("Failed to load cron jobs", error);
        message.error(t("cronJobs.loadFailed"));
        if (!hasCache && jobsOwnerRef.current !== agentId) {
          setJobs([]);
          setJobsOwnerId(agentId);
          jobsOwnerRef.current = agentId;
        }
      } finally {
        if (gen === fetchGenRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [resolveThreadChannels, t, writeJobs],
  );

  // Expert switch: paint cache immediately, revalidate in background.
  useEffect(() => {
    void fetchJobs({ soft: false });
  }, [activeAgentId, canManageJobs, fetchJobs]);

  const createJob = async (values: CronJobFormValues) => {
    if (!activeAgentId) return false;
    try {
      const created = await octopCronApi.create(
        activeAgentId,
        toOctopCreateBody(values),
      );
      const channels = await resolveThreadChannels(activeAgentId, [
        created.session_key,
      ]);
      const row = fromOctop(created, cronTimezone, channels);
      patchJobs(activeAgentId, (prev) => [row, ...prev]);
      if (values.enabled && !row.enabled && isOnceTrigger(row.schedule?.cron)) {
        message.warning(t("cronJobs.oneShotEnableBlocked"));
      } else {
        message.success(t("cronJobs.createdSuccess"));
      }
      return true;
    } catch (error) {
      console.error("Failed to create cron job", error);
      message.error(t("common.saveFailed"));
      return false;
    }
  };

  const updateJob = async (jobId: string, values: CronJobFormValues) => {
    if (!activeAgentId) return false;
    const original = jobs.find((j) => j.id === jobId);
    if (!original) {
      message.error(t("common.saveFailed"));
      return false;
    }
    const body = toOctopPatchBody(
      values,
      jobToFormValues(original, cronTimezone),
    );
    const optimistic = {
      ...original,
      name: (values.name || "").trim(),
      enabled: values.enabled,
      task_type: values.task_type,
      model: values.model ?? undefined,
      schedule: {
        ...original?.schedule,
        cron: body.trigger
          ? scheduleFieldFromTrigger(body.trigger)
          : original.schedule?.cron,
      },
      request: {
        input: [
          { role: "user", content: [{ text: values.prompt, type: "text" }] },
        ],
      },
      meta: {
        ...(original?.meta as object),
        octop_fresh_thread: values.fresh_thread,
        octop_session_key: values.session_key,
        octop_model: values.model,
        octop_allow_all: values.task_type === "agent" && values.allow_all,
        octop_script_lang: values.script_lang,
        octop_script_source: values.script_source,
        octop_script_path: values.script_path,
      },
    } as CronJob;
    patchJobs(activeAgentId, (prev) =>
      prev.map((j) => (j.id === jobId ? optimistic : j)),
    );

    try {
      const updated = await octopCronApi.patch(activeAgentId, jobId, body);
      const channels = await resolveThreadChannels(activeAgentId, [
        updated.session_key,
      ]);
      const row = fromOctop(updated, cronTimezone, channels);
      patchJobs(activeAgentId, (prev) =>
        prev.map((j) => (j.id === jobId ? row : j)),
      );
      if (values.enabled && !row.enabled && isOnceTrigger(row.schedule?.cron)) {
        message.warning(t("cronJobs.oneShotEnableBlocked"));
      } else {
        message.success(t("cronJobs.updatedSuccess"));
      }
      return true;
    } catch (error) {
      console.error("Failed to update cron job", error);
      if (original) {
        patchJobs(activeAgentId, (prev) =>
          prev.map((j) => (j.id === jobId ? original : j)),
        );
      }
      message.error(t("common.saveFailed"));
      return false;
    }
  };

  const deleteJob = async (jobId: string) => {
    if (!activeAgentId) return false;
    const original = jobs.find((j) => j.id === jobId);
    patchJobs(activeAgentId, (prev) => prev.filter((j) => j.id !== jobId));

    try {
      await octopCronApi.delete(activeAgentId, jobId);
      message.success(t("cronJobs.deletedSuccess"));
      return true;
    } catch (error) {
      console.error("Failed to delete cron job", error);
      if (original) {
        patchJobs(activeAgentId, (prev) => [...prev, original]);
      }
      message.error(t("cronJobs.deleteFailed"));
      return false;
    }
  };

  const toggleEnabled = async (job: CronJob) => {
    if (!activeAgentId) return false;
    const nextEnabled = !job.enabled;
    const optimistic = { ...job, enabled: nextEnabled };
    patchJobs(activeAgentId, (prev) =>
      prev.map((j) => (j.id === job.id ? optimistic : j)),
    );

    try {
      const returned = await octopCronApi.patch(activeAgentId, job.id, {
        enabled: nextEnabled,
      });
      const channels = await resolveThreadChannels(activeAgentId, [
        returned.session_key,
      ]);
      const row = fromOctop(returned, cronTimezone, channels);
      patchJobs(activeAgentId, (prev) =>
        prev.map((j) => (j.id === job.id ? row : j)),
      );
      if (nextEnabled && !row.enabled && isOnceTrigger(row.schedule?.cron)) {
        message.warning(t("cronJobs.oneShotEnableBlocked"));
      } else {
        message.success(
          nextEnabled ? t("common.enabled") : t("common.disabled"),
        );
      }
      return true;
    } catch (error) {
      console.error("Failed to toggle cron job", error);
      patchJobs(activeAgentId, (prev) =>
        prev.map((j) => (j.id === job.id ? job : j)),
      );
      message.error(t("cronJobs.operationFailed"));
      return false;
    }
  };

  const executeNow = async (jobId: string) => {
    if (!activeAgentId) return false;
    try {
      await octopCronApi.runNow(activeAgentId, jobId);
      await fetchJobs({ soft: true });
      message.success(t("cronJobs.triggeredSuccess"));
      return true;
    } catch (error) {
      console.error("Failed to execute cron job", error);
      message.error(t("cronJobs.executeFailed"));
      return false;
    }
  };

  const listStale =
    Boolean(activeAgentId) &&
    jobsOwnerId != null &&
    jobsOwnerId !== activeAgentId;

  return {
    jobs,
    loading,
    listRefreshing: refreshing,
    listStale,
    cronTimezone,
    activeAgentId,
    createJob,
    updateJob,
    deleteJob,
    toggleEnabled,
    executeNow,
    refetchJobs: (soft = true) => fetchJobs({ soft }),
    jobToFormValues,
  };
}

