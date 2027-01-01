import { Form } from "@octop/ui";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { CronJobSpecOutput } from "../../../../api/types";
import { JobDrawer } from "./JobDrawer";
import {
  jobToFormValues,
  toOctopCreateBody,
  type CronJobFormValues,
} from "../useCronJobs";

// The drawer fetches these select options on mount; no live services are needed.
const translation = vi.hoisted(() => ({ t: (key: string) => key }));
vi.mock("react-i18next", () => ({ useTranslation: () => translation }));
vi.mock("../../../../api/modules/provider", () => ({
  providerApi: { listResolvedModels: async () => [] },
}));
vi.mock("../../../../api/modules/connectors", () => ({
  connectorsApi: { listInstances: async () => [] },
}));
vi.mock("../../../../api/modules/octopThreads", () => ({
  octopThreadsApi: { list: async () => [] },
}));
vi.mock("@/components/ExpertComposerDefaultsFields", () => ({
  default: () => null,
}));
vi.mock("./ScriptPathSelect", () => ({ ScriptPathSelect: () => null }));

function formValues(sessionKey: string, freshThread: boolean) {
  return jobToFormValues(
    {
      id: "job",
      name: "Digest",
      enabled: true,
      schedule: { type: "cron", cron: "0 9 * * *", timezone: "UTC" },
      task_type: "agent",
      request: {
        input: [
          { role: "user", content: [{ type: "text", text: "Summarize" }] },
        ],
      },
      meta: { octop_session_key: sessionKey, octop_fresh_thread: freshThread },
    } as CronJobSpecOutput,
    "UTC",
  );
}

function renderDrawer(editingJob: CronJobFormValues | null) {
  const onSubmit = vi.fn<(values: CronJobFormValues) => void>();
  function Harness() {
    const [form] = Form.useForm<CronJobFormValues>();
    return (
      <JobDrawer
        form={form}
        open
        editingJob={editingJob}
        activeAgentId="agent"
        cronTimezone="UTC"
        onClose={() => {}}
        onSubmit={onSubmit}
      />
    );
  }
  render(<Harness />);
  return onSubmit;
}

describe("cron drawer session routing", () => {
  it.each([
    ["agent:feishu:ou_example:dm", false],
    ["agent:feishu:ou_example:dm", true],
    ["agent:wecom:user_example:dm", false],
    ["thread:existing-thread", false],
    ["artifact:weather:existing-thread", false],
    ["latest", false],
  ])(
    "preserves %s when editing only the name (fresh=%s)",
    async (sessionKey, freshThread) => {
      const onSubmit = renderDrawer(formValues(sessionKey, freshThread));
      fireEvent.change(await screen.findByDisplayValue("Digest"), {
        target: { value: "Updated digest" },
      });
      fireEvent.click(screen.getByRole("button", { name: "common.save" }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      const body = toOctopCreateBody(onSubmit.mock.calls[0][0]);
      expect(body.name).toBe("Updated digest");
      expect(body.session_key).toBe(sessionKey);
    },
  );
});
