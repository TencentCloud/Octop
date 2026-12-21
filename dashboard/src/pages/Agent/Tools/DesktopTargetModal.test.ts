import { describe, expect, it } from "vitest";
import type { ComputerUseDesktop } from "../../../api/modules/computerUse";
import { suggestedTarget } from "./DesktopTargetModal";

const local: ComputerUseDesktop = {
  id: "local",
  display: ":0",
  connected: false,
};
const remote: ComputerUseDesktop = {
  id: "remote",
  display: ":99",
  connected: false,
};

describe("suggestedTarget", () => {
  it("keeps the user's last pick", () => {
    expect(
      suggestedTarget([local, { ...remote, connected: true }], "local"),
    ).toBe("local");
  });

  it("suggests a remote desktop someone is watching", () => {
    expect(suggestedTarget([local, { ...remote, connected: true }])).toBe(
      "remote",
    );
  });

  it("falls back to the first desktop", () => {
    expect(suggestedTarget([local, remote])).toBe("local");
    expect(suggestedTarget([local, remote], null)).toBe("local");
  });

  it("ignores a pick that is no longer reachable", () => {
    expect(suggestedTarget([local], "remote")).toBe("local");
  });
});
