import { Form } from "antd";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ExpertCompactModel } from "./CompactModelSelect";
import { buildAgentRuntimeRequest } from "../utils/agentRuntimeConfig";

const models = [{ provider_name: "provider", model: "small", name: "Small" }];

it("defaults to the conversation and lets the expert select or clear a model with automatic compaction off", async () => {
  const user = userEvent.setup();
  const submit = vi.fn();
  render(
    <Form
      initialValues={{ compaction: { enabled: false } }}
      onFinish={(v) =>
        submit(buildAgentRuntimeRequest(v, { clearMissing: true }))
      }
    >
      <Form.Item hidden name={["compaction", "enabled"]}>
        <input />
      </Form.Item>
      <ExpertCompactModel models={models} />
      <button type="submit">save</button>
    </Form>,
  );
  const picker = screen.getByRole("combobox");
  const save = screen.getByRole("button", { name: "save" });
  const follow = "Follow the current conversation";
  expect(screen.getByText(follow)).toBeInTheDocument();
  await user.click(picker);
  expect(screen.getAllByRole("option")).toHaveLength(2);
  await user.click(screen.getByText("provider / Small"));
  await user.click(save);
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        compaction: expect.objectContaining({
          model: "provider/small",
          enabled: false,
        }),
      }),
    ),
  );
  await user.click(picker);
  await user.click(
    screen.getByText(follow, { selector: ".ant-select-item-option-content" }),
  );
  await user.click(save);
  await waitFor(() =>
    expect(submit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        compaction: expect.objectContaining({ model: null, enabled: false }),
      }),
    ),
  );
});
