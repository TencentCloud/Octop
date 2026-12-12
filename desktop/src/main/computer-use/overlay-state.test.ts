import assert from "node:assert/strict";
import { test } from "node:test";

import {
  bannerBounds,
  bannerPage,
  isTakeoverLive,
  overlayCopy,
  parseTakeoverState,
  STALE_AFTER_MS,
  STOP_URL,
  subtitle,
  updateSubtitleScript,
} from "./overlay-state";

test("parses the backend takeover state", () => {
  const state = parseTakeoverState(
    JSON.stringify({ active: true, agent: "电脑助手", action: "正在点击 · TextEdit", locale: "zh", updated_at: 100.5 }),
  );
  assert.deepEqual(state, {
    active: true,
    agent: "电脑助手",
    action: "正在点击 · TextEdit",
    locale: "zh",
    updatedAt: 100_500,
  });
  assert.equal(parseTakeoverState("not json"), null);
  assert.equal(parseTakeoverState("null"), null);
  assert.equal(parseTakeoverState("{}")?.active, false);
});

test("a takeover is live only while active and fresh", () => {
  const now = 1_000_000;
  const state = { active: true, agent: "", action: "", locale: "", updatedAt: now - 1000 };
  assert.equal(isTakeoverLive(state, now), true);
  assert.equal(isTakeoverLive({ ...state, active: false }, now), false);
  assert.equal(isTakeoverLive({ ...state, updatedAt: now - STALE_AFTER_MS - 1 }, now), false);
  assert.equal(isTakeoverLive(null, now), false);
});

test("copy names the client product", () => {
  assert.equal(overlayCopy("zh-CN", "Octop").title, "Octop 正在接管你的电脑");
  assert.equal(overlayCopy("en-US", "Octop").title, "Octop is controlling your computer");
  const copy = overlayCopy("zh-CN", "Octop");
  assert.equal(subtitle({ active: true, agent: "电脑助手", action: "", locale: "zh", updatedAt: 0 }, copy), "电脑助手 · 正在操作…");
});

test("banner escapes text and links Stop to the intercepted URL", () => {
  const html = bannerPage(overlayCopy("en", "Octop"), '<img src=x onerror="1">');
  assert.ok(html.includes("&#60;img src=x onerror=&#34;1&#34;&#62;"));
  assert.ok(html.includes(`href="${STOP_URL}"`));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(!html.includes("<script"));
  const script = updateSubtitleScript('a"); alert(1); ("');
  assert.ok(script.includes(JSON.stringify('a"); alert(1); ("')));
});

test("banner sits centered at the top of the work area", () => {
  const bounds = bannerBounds({ x: 0, y: 25, width: 1440 });
  assert.equal(bounds.width, 518 + 56);
  assert.equal(bounds.x, Math.round((1440 - bounds.width) / 2));
  assert.equal(bounds.y, 27);
  assert.equal(bannerBounds({ x: 0, y: 0, width: 800 }).width, 360 + 56);
});
