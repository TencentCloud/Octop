import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import api from "../../../api";
import { providerApi } from "../../../api/modules/provider";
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

vi.mock("../../../api/modules/provider", () => ({
  providerApi: { listResolvedModels: vi.fn() },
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
  vi.mocked(providerApi.listResolvedModels).mockResolvedValue([]);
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
      model_ref: null,
      reasoning_effort: "auto",
      generation_timeout_seconds: 30,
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

it("loads an inherited care model and saves a supported effort and timeout for a different model", async () => {
  const user = userEvent.setup();
  vi.mocked(api.getProactiveCareConfig).mockResolvedValue({
    enabled: true,
    active_hours_start: "09:00",
    active_hours_end: "22:00",
    min_interval_hours: 5,
    max_interval_hours: 24,
    default_model_ref: "demo/main",
    model_ref: null,
    reasoning_effort: "disabled",
    generation_timeout_seconds: 45,
  });
  vi.mocked(providerApi.listResolvedModels).mockResolvedValue(
    ["main", "fast"].map((model) => ({
      provider_id: 1,
      provider_name: "demo",
      provider_kind: "openai",
      model,
      name: model,
      reasoning_config: {
        supported: true,
        toggle: model === "main",
        default_mode: "auto",
        efforts: model === "fast" ? ["low", "high"] : [],
        effort_type: "enum",
        adapter: "openai_reasoning_effort",
      },
    })),
  );
  render(<ProactiveConfig agentId="expert" showSchedule />);
  const timeout = await screen.findByLabelText(
    "proactiveConfig.generationTimeout",
  );
  expect(timeout).toHaveValue("45");
  expect(
    screen.getByText("proactiveConfig.disableThinking"),
  ).toBeInTheDocument();
  await user.click(screen.getByLabelText("proactiveConfig.generationModel"));
  await user.click(await screen.findByTitle("demo / fast"));
  expect(screen.getByText("proactiveConfig.modelDefault")).toBeInTheDocument();
  await user.click(screen.getByLabelText("proactiveConfig.reasoningEffort"));
  await user.click(await screen.findByTitle("low"));
  await user.clear(timeout);
  await user.type(timeout, "90");
  await user.click(screen.getByRole("button", { name: /保\s*存/ }));
  await waitFor(() =>
    expect(api.updateProactiveCareConfig).toHaveBeenCalledWith("expert", {
      enabled: true,
      active_hours_start: "09:00",
      active_hours_end: "22:00",
      min_interval_hours: 5,
      max_interval_hours: 24,
      model_ref: "demo/fast",
      reasoning_effort: "low",
      generation_timeout_seconds: 90,
    }),
  );
});

it("refreshes inherited capabilities after a memory save and keeps schedule edits", async () => {
  const user = userEvent.setup();
  vi.mocked(api.getProactiveCareConfig).mockResolvedValue({
    ...saved,
    default_model_ref: "demo/main",
    model_ref: null,
    reasoning_effort: "low",
  });
  vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
    {
      provider_id: 1,
      provider_name: "demo",
      provider_kind: "openai",
      model: "main",
      name: "main",
      reasoning_config: {
        supported: true,
        toggle: false,
        default_mode: "auto",
        efforts: ["low"],
        effort_type: "enum",
        adapter: "openai_reasoning_effort",
      },
    },
    {
      provider_id: 1,
      provider_name: "demo",
      provider_kind: "openai",
      model: "fast",
      name: "fast",
    },
  ]);
  const { rerender } = render(
    <ProactiveConfig agentId="expert" showSchedule />,
  );
  await screen.findByText("low");
  fireEvent.change(screen.getAllByRole("spinbutton")[0], {
    target: { value: "11" },
  });
  vi.mocked(api.getProactiveCareConfig).mockResolvedValue({
    ...saved,
    default_model_ref: "demo/fast",
    model_ref: null,
    reasoning_effort: "low",
  });
  rerender(<ProactiveConfig agentId="expert" showSchedule modelRevision={1} />);
  expect(
    await screen.findByText("proactiveConfig.unsupportedEffort"),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /保\s*存/ }));
  await waitFor(() =>
    expect(update).toHaveBeenCalledWith("expert", {
      ...saved,
      min_interval_hours: 11,
      model_ref: null,
      reasoning_effort: "auto",
      generation_timeout_seconds: 30,
    }),
  );
});

it("shows the saved model while collapsed and explains how inheritance and overrides differ", async () => {
  const user = userEvent.setup();
  vi.mocked(api.getProactiveCareConfig).mockResolvedValue({
    ...saved,
    model_ref: null,
    default_model_ref: "demo/light",
  });
  vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
    {
      provider_id: 1,
      provider_name: "demo",
      provider_kind: "openai",
      model: "fast",
      name: "fast",
    },
  ]);
  render(<ProactiveConfig agentId="expert" showSchedule={false} />);
  expect(await screen.findByText("demo / light")).toBeVisible();
  expect(screen.getByText("proactiveConfig.followMemory")).toBeVisible();
  expect(providerApi.listResolvedModels).not.toHaveBeenCalled();
  const expand = screen.getByRole("button", {
    name: "proactiveConfig.schedule",
  });
  await user.click(expand);
  expect(screen.getByText("proactiveConfig.modelHint")).toBeVisible();
  expect(screen.getByText("proactiveConfig.timeoutHint")).toBeVisible();
  await user.click(screen.getByLabelText("proactiveConfig.generationModel"));
  await user.click(await screen.findByTitle("demo / fast"));
  expect(screen.getByText("proactiveConfig.customModelHint")).toBeVisible();
  await user.click(expand);
  expect(screen.getByText("demo / light")).toBeVisible();
  expect(update).not.toHaveBeenCalled();
  await user.click(expand);
  await user.click(screen.getByRole("button", { name: /保\s*存/ }));
  await waitFor(() => expect(update).toHaveBeenCalled());
  await user.click(expand);
  expect(screen.getByText("proactiveConfig.customModel")).toHaveTextContent(
    "demo / fast",
  );
});

it("warns before expanding when no inherited model is available", async () => {
  vi.mocked(api.getProactiveCareConfig).mockResolvedValue({
    ...saved,
    model_ref: null,
    default_model_ref: null,
  });
  render(<ProactiveConfig agentId="expert" showSchedule={false} />);
  expect(
    (await screen.findAllByText("proactiveConfig.noAvailableModel"))[0],
  ).toBeVisible();
});
