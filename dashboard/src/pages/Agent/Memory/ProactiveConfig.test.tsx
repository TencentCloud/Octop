import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import api from "../../../api";
import ProactiveConfig from "./ProactiveConfig";

vi.mock("../../../api", () => ({
  default: {
    getProactiveCareConfig: vi.fn(),
    updateProactiveCareConfig: vi.fn(),
  },
}));
vi.mock("@/utils/antdMessage", () => ({
  message: { success: vi.fn(), error: vi.fn() },
}));

const saved = {
  enabled: true,
  active_hours_start: "21:00",
  active_hours_end: "08:00",
  min_interval_hours: 6,
  max_interval_hours: 24,
};
const update = vi.mocked(api.updateProactiveCareConfig);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getProactiveCareConfig).mockResolvedValue(saved);
  update.mockImplementation(async (_agentId, config) => config);
});

it("saves the switch independently of schedule edits, including an overnight window", async () => {
  const user = userEvent.setup();
  render(<ProactiveConfig agentId="expert-a" showSchedule />);
  const toggle = await screen.findByRole("switch");
  const minimum = screen.getAllByRole("spinbutton")[0];
  fireEvent.change(minimum, { target: { value: "9" } });
  await user.click(toggle);
  expect(update).toHaveBeenCalledWith("expert-a", { ...saved, enabled: false });
  await waitFor(() => expect(toggle).not.toBeChecked());
  expect(minimum).toHaveValue("9");
  await user.click(screen.getByRole("button", { name: /保\s*存/ }));
  await waitFor(() =>
    expect(update).toHaveBeenLastCalledWith("expert-a", {
      ...saved,
      enabled: false,
      min_interval_hours: 9,
    }),
  );
});

it("retains the last saved switch state on failure and allows another attempt", async () => {
  update.mockRejectedValueOnce(new Error("unavailable"));
  const user = userEvent.setup();
  render(<ProactiveConfig agentId="expert-b" showSchedule={false} />);
  const toggle = await screen.findByRole("switch");
  expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
  await user.click(toggle);
  await waitFor(() => expect(toggle).toBeEnabled());
  expect(toggle).toBeChecked();
  await user.click(toggle);
  await waitFor(() => expect(toggle).not.toBeChecked());
});
