import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ActiveModelPool } from "./ActiveModelPool";

it("shows model probes when the stored credential is masked", () => {
  render(
    <ActiveModelPool
      resolvedModels={[
        {
          provider_id: 1,
          provider_name: "OpenAI",
          provider_kind: "openai",
          model: "gpt-4o",
          name: "GPT-4o",
        },
      ]}
      activeModel={{ provider_name: "", model: "" }}
      modelReasoning={{}}
      providers={[
        {
          id: 1,
          name: "OpenAI",
          kind: "openai",
          base_url: "https://api.openai.com/v1",
          api_key: null,
          api_key_set: true,
          models: [],
          note: null,
          enabled: true,
        },
      ]}
      onSaved={() => undefined}
    />,
  );

  expect(screen.getAllByRole("button")).toHaveLength(2);
});

it("keeps distinct providers with the same display_name in separate groups", () => {
  render(
    <ActiveModelPool
      resolvedModels={[
        {
          provider_id: 10,
          provider_name: "openai-east",
          provider_display_name: "Shared Cloud",
          provider_kind: "openai",
          model: "gpt-4o",
          name: "GPT-4o",
        },
        {
          provider_id: 11,
          provider_name: "openai-west",
          provider_display_name: "Shared Cloud",
          provider_kind: "openai",
          model: "gpt-4o-mini",
          name: "GPT-4o Mini",
        },
      ]}
      activeModel={{ provider_name: "", model: "" }}
      modelReasoning={{}}
      providers={[]}
      onSaved={() => undefined}
    />,
  );

  expect(screen.getAllByText("Shared Cloud")).toHaveLength(2);
  expect(screen.getByText("Shared Cloud / GPT-4o")).toBeTruthy();
  expect(screen.getByText("Shared Cloud / GPT-4o Mini")).toBeTruthy();
});
