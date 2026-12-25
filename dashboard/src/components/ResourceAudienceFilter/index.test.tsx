import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

import { ResourceAudienceFilter } from "./index";

describe("ResourceAudienceFilter", () => {
  it("hides the all-experts option unless enabled for admins", () => {
    render(
      <ResourceAudienceFilter
        value="all"
        onChange={() => undefined}
        includeCloud
      />,
    );
    expect(
      screen.queryByText("resourceAudience.allExperts"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("resourceAudience.shared")).toBeInTheDocument();
  });

  it("renders and selects the all-experts option for admins", () => {
    const onChange = vi.fn();
    render(
      <ResourceAudienceFilter
        value="all"
        onChange={onChange}
        includeCloud
        includeAllUsers
      />,
    );
    fireEvent.click(screen.getByText("resourceAudience.allExperts"));
    expect(onChange).toHaveBeenCalledWith("all_users");
  });
});
