import assert from "node:assert/strict";
import { test } from "node:test";

import { initialBounds, isCapsuleUrl, isDashboardPath, resizedBounds } from "./capsule-state";

const AREA = { x: 100, y: 25, width: 1440, height: 875 };

test("opens at the bottom centre of the work area", () => {
  const bounds = initialBounds(AREA);
  assert.equal(bounds.x + bounds.width / 2, 100 + 720);
  assert.ok(bounds.y + bounds.height <= 900);
});

test("grows upwards and keeps the bottom edge in place", () => {
  const before = initialBounds(AREA);
  const after = resizedBounds(before, 400, AREA);
  assert.equal(after.height, 400);
  assert.equal(after.y + after.height, before.y + before.height);
  assert.deepEqual(resizedBounds(after, before.height, AREA), before);
});

test("never grows past the work area or takes a bad height", () => {
  const before = initialBounds(AREA);
  const tall = resizedBounds(before, 5000, AREA);
  assert.ok(tall.y >= AREA.y);
  assert.ok(tall.height <= AREA.height);
  assert.ok(Number.isInteger(resizedBounds(before, Number.NaN, AREA).height));
});

test("only Dashboard paths can be opened in the main window", () => {
  assert.equal(isDashboardPath("/chat/a/b"), true);
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "", null, 3]) {
    assert.equal(isDashboardPath(bad), false);
  }
});

test("a redirect to the login page leaves the capsule", () => {
  assert.equal(isCapsuleUrl("octop://app/live-control"), true);
  assert.equal(isCapsuleUrl("octop://app/login"), false);
});
