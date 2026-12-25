import { describe, expect, it } from "vitest";
import { expertOwnerLabel } from "./ownerLabel";

describe("expertOwnerLabel", () => {
  it("shows the display name with the username in parentheses", () => {
    expect(
      expertOwnerLabel({
        owner_username: "alice",
        owner_display_name: "Alice Chen",
      }),
    ).toBe("Alice Chen (@alice)");
  });

  it("does not duplicate the username when there is no separate display name", () => {
    expect(
      expertOwnerLabel({
        owner_username: "alice",
        owner_display_name: "alice",
      }),
    ).toBe("alice");
    expect(expertOwnerLabel({ owner_username: "alice" })).toBe("alice");
  });

  it("falls back to the display name or numeric user id", () => {
    expect(expertOwnerLabel({ owner_display_name: "Alice Chen" })).toBe(
      "Alice Chen",
    );
    expect(expertOwnerLabel({ user_id: 7 })).toBe("#7");
    expect(expertOwnerLabel({})).toBe("");
  });
});
