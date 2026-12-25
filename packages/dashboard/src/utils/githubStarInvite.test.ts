import { describe, expect, it } from "vitest";
import {
  eligible,
  inviteKey,
  transition,
  updateInvite,
} from "./githubStarInvite";

const day = 86400000;
const initial = transition(undefined, "init", 1)!;
const first = { ...initial, completedTurns: 3 };
const now = day + 1;
const claim = { type: "claim", id: "a" } as const;
const show = { type: "show", id: "a" } as const;

describe("GitHub invite policy", () => {
  it("requires both elapsed time and three real completions", () => {
    expect(eligible(first, now - 1)).toBe(false);
    expect(eligible({ ...first, completedTurns: 2 }, now)).toBe(false);
    expect(eligible(first, now)).toBe(true);
    expect(inviteKey(2)).not.toEqual(inviteKey(1));
  });
  it("allows a single tab and never commits an expired or replaced reservation", () => {
    const held = transition(first, claim, now)!;
    expect(transition(held, { ...claim, id: "b" }, now)).toBeNull();
    expect(transition(held, { ...show, id: "b" }, now)).toBeNull();
    expect(transition(held, show, now + 15000)).toBeNull();
    expect(
      transition(held, { ...claim, id: "b" }, now + 15000)?.reservation?.id,
    ).toBe("b");
    expect(transition(held, { type: "release", id: "a" }, now)).toEqual(first);
  });
  it("a link or a dismissal does not mean starred, cooldown and turn limits both apply", () => {
    const seen = transition(transition(first, claim, now)!, show, now)!;
    const left = transition(
      transition(seen, "link_clicked", now)!,
      "later",
      now,
    )!;
    expect(left.stopReason).toBeUndefined();
    expect(eligible(left, now + 7 * day)).toBe(false);
    const enough = { ...left, completedTurns: 8 };
    expect(eligible(enough, now + 7 * day - 1)).toBe(false);
    const next = now + 7 * day;
    const last = transition(transition(enough, claim, next)!, show, next)!;
    expect(last.shownCount).toBe(2);
    expect(eligible({ ...last, completedTurns: 18 }, next + 10 * day)).toBe(
      false,
    );
  });
  it.each(["self_reported", "opted_out", "verified"] as const)(
    "preserves %s across later callbacks and upgrades",
    (reason) => {
      const stopped = transition(first, reason, now)!;
      expect(stopped.stopReason).toBe(reason);
      expect(transition(stopped, "init", now + day)).toBeNull();
      expect(transition(stopped, "write_unknown", now)).toBeNull();
      expect(transition(stopped, claim, now + 10 * day)).toBeNull();
    },
  );
  it("skips corrupt or unavailable storage", async () => {
    expect(transition({ ...first, shownCount: NaN }, claim, now)).toBeNull();
    await expect(updateInvite(1, "init")).resolves.toBeNull();
  });
});
