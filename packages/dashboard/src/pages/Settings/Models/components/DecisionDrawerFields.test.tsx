import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DrawerFields } from "./DecisionDrawerFields";
import {
  defaultEndpoint,
  defaultModel,
  JEV_MODEL,
  type PresetId,
} from "./decisionShared";

function Editor({ preset }: { preset: PresetId }) {
  const [model, setModel] = useState(defaultModel(preset));
  return (
    <DrawerFields
      preset={preset}
      endpoint={defaultEndpoint(preset)}
      model={model}
      apiKey=""
      apiKeySet={false}
      filledSavedKey={false}
      onEndpoint={() => {}}
      onModel={setModel}
      onApiKey={() => {}}
      onUseSavedKey={() => {}}
      layaActive={false}
      onLayaStatus={() => {}}
    />
  );
}

describe("decision model editor", () => {
  it.each(["jev", "microsoft", "custom"] as const)(
    "renders the %s model input and accepts a typed model name",
    (preset) => {
      render(<Editor preset={preset} />);
      const input = screen.getByPlaceholderText(
        defaultModel(preset) || JEV_MODEL,
      );
      expect(input).toHaveValue(defaultModel(preset));
      expect(input).toHaveAttribute("spellcheck", "false");
      fireEvent.change(input, { target: { value: "example/model" } });
      expect(input).toHaveValue("example/model");
    },
  );

  it("allows selecting a preset model suggestion", () => {
    render(<Editor preset="jev" />);
    const input = screen.getByPlaceholderText(JEV_MODEL);
    fireEvent.change(input, { target: { value: "typesafe" } });
    fireEvent.click(screen.getByText("~typesafe/jev-latest"));
    expect(input).toHaveValue("~typesafe/jev-latest");
  });
});
