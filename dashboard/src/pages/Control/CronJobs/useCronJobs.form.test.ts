import { describe, expect, it } from "vitest";

import type { CronJobSpecOutput } from "../../../api/types";
import { buildDefaultFormValues } from "./components/constants";
import { jobToFormValues, toOctopCreateBody } from "./useCronJobs";

describe("cron form mapping", () => {
  it("keeps a script file job as script and sends the picked path", () => {
    const job = {
      id: "c1",
      name: "nightly",
      enabled: true,
      schedule: { type: "cron", cron: "0 9 * * *", timezone: "UTC" },
      task_type: "script",
      request: {
        input: [
          {
            role: "user",
            content: [{ type: "text", text: "scripts/nightly.py" }],
          },
        ],
      },
      meta: {
        octop_allow_all: true,
        octop_script_lang: "python",
        octop_script_source: "file",
        octop_script_path: "scripts/nightly.py",
        octop_model: "gpt-x",
        octop_mcp_servers: ["mail"],
      },
    } as CronJobSpecOutput;

    const values = jobToFormValues(job, "UTC");
    expect(values.task_type).toBe("script");
    expect(values.script_source).toBe("file");
    expect(values.script_path).toBe("scripts/nightly.py");

    const body = toOctopCreateBody({
      ...buildDefaultFormValues("UTC"),
      ...values,
      allow_all: true,
      model: "gpt-x",
      mcp_servers: ["mail"],
    });
    expect(body.task_type).toBe("script");
    expect(body.prompt).toBe("scripts/nightly.py");
    expect(body.script_path).toBe("scripts/nightly.py");
    expect(body.allow_all).toBe(false);
    expect(body.model).toBeNull();
    expect(body.mcp_servers).toEqual([]);
  });

  it("routes to a chosen channel while keeping latest/pinned semantics", () => {
    const base = buildDefaultFormValues("UTC");
    const channel = "agent:telegram:123:dm";

    // Channel + latest: follow that channel's newest conversation.
    const latest = toOctopCreateBody({
      ...base,
      session_key: channel,
      session_target: "latest",
    });
    expect(latest.session_key).toBe(channel);

    // A history pick still wins over the channel and pins the conversation.
    const pinned = toOctopCreateBody({
      ...base,
      session_key: channel,
      session_target: "t1",
    });
    expect(pinned.session_key).toBe("thread:t1");

    // Fresh thread keeps the channel and drops the pin.
    const fresh = toOctopCreateBody({
      ...base,
      session_key: channel,
      session_target: "t1",
      fresh_thread: true,
    });
    expect(fresh.session_key).toBe(channel);

    // No channel keeps the previous Dashboard behavior.
    const dashboard = toOctopCreateBody({
      ...base,
      session_key: "",
      session_target: "latest",
    });
    expect(dashboard.session_key).toBe("latest");
  });

  it("keeps a stored channel when editing a job", () => {
    const job = {
      id: "c2",
      name: "digest",
      enabled: true,
      schedule: { type: "cron", cron: "0 9 * * *", timezone: "UTC" },
      task_type: "agent",
      request: {
        input: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      },
      meta: { octop_session_key: "agent:telegram:123:dm" },
    } as CronJobSpecOutput;

    const values = jobToFormValues(job, "UTC");
    expect(values.session_key).toBe("agent:telegram:123:dm");
    expect(toOctopCreateBody(values).session_key).toBe("agent:telegram:123:dm");
  });

  it("sends allow-all only for an agent job", () => {
    const agent = toOctopCreateBody({
      ...buildDefaultFormValues("UTC"),
      name: "digest",
      prompt: "summarize",
      task_type: "agent",
      allow_all: true,
    });
    expect(agent.allow_all).toBe(true);
    expect(agent.script_lang).toBeNull();

    const text = toOctopCreateBody({
      ...buildDefaultFormValues("UTC"),
      name: "water",
      prompt: "drink",
      task_type: "text",
      allow_all: true,
    });
    expect(text.allow_all).toBe(false);
  });
});
