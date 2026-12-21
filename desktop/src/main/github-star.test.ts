import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { createGitHubStar, ghEnvironment, isStarDashboard } from "./github-star";

const valid = () => true;
const account = '[1,"example"]';
const missing = "HTTP/2.0 404 Not Found\r\n";
const ok = "HTTP/2.0 204 No Content\r\n";

function fixture(...output: string[]) {
  const calls: string[][] = [];
  const service = createGitHubStar(async (args, remaining) => {
    assert.ok(remaining > 0 && remaining <= 8000);
    calls.push(args);
    const stdout = output.shift() ?? "";
    return { ok: stdout.startsWith("[") || stdout === ok, stdout };
  });
  return { calls, service };
}

test("only the packaged Dashboard entry and client routes may access local gh", () => {
  const root = resolve("bundled");
  const files = new Set([resolve(root, "index.html"), resolve(root, "preview.html")]);
  const trusted = (url: string) => isStarDashboard(url, root, (path) => files.has(path));
  assert.equal(trusted("octop://app/?octopTheme=dark"), true);
  assert.equal(trusted("octop://app/chat/agent/thread"), true);
  for (const url of [
    "octop://app/api/files",
    "octop://app/preview.html",
    "octop://app.example/chat",
    "octop://other@app/chat",
    "octop://app/%",
    "https://app/chat",
    "http://localhost:5173",
  ])
    assert.equal(trusted(url), false);
});

test("local gh never inherits a token, host override, debug output or arbitrary PATH", () => {
  const env = ghEnvironment({
    HOME: "/home/preview",
    GH_TOKEN: "ci",
    GITHUB_TOKEN: "org",
    GH_HOST: "elsewhere",
    GH_CONFIG_DIR: ".",
    GH_DEBUG: "api",
    PATH: ".",
  });
  assert.deepEqual(env, {
    HOME: "/home/preview",
    GH_PAGER: "cat",
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    NO_COLOR: "1",
  });
});

test("a verified star suppresses the offer, without writing", async () => {
  const { service, calls } = fixture(account, ok);
  const result = await Promise.all([service.check(valid), service.check(valid)]);
  assert.deepEqual(result, [{ kind: "already_starred" }, { kind: "already_starred" }]);
  assert.equal(calls.length, 2);
  assert.equal(await service.star("invalid", valid), "unknown");
  assert.equal(calls.length, 2);
});

test("invalid sender, CLI failure, ambiguous status and permissions use the web path", async () => {
  const { service, calls } = fixture(account, missing);
  assert.deepEqual(await service.check(() => false), { kind: "web" });
  assert.equal(calls.length, 0);
  for (const outputs of [[""], [account, "HTTP/2.0 403 Forbidden"], [account, "timeout 404"], ["null"]]) {
    assert.deepEqual(await fixture(...outputs).service.check(valid), { kind: "web" });
  }
  assert.deepEqual(
    await createGitHubStar(async () => {
      throw new Error("missing");
    }).check(valid),
    { kind: "web" },
  );
});

test("a click checks the same account and consumes one ticket for exactly one fixed PUT", async () => {
  const { service, calls } = fixture(account, missing, account, ok);
  const check = await service.check(valid);
  assert.equal(check.kind, "can_star");
  assert.equal(check.login, "example");
  assert.equal(await service.star("wrong", valid), "unknown");
  assert.equal(calls.length, 2);
  assert.deepEqual(
    await Promise.all([service.star(check.ticket, valid), service.star(check.ticket, valid)]),
    ["starred", "unknown"],
  );
  assert.deepEqual(calls, [
    ["user", "--jq", "[.id,.login]"],
    ["--include", "user/starred/TencentCloud/Octop"],
    ["user", "--jq", "[.id,.login]"],
    ["--include", "-X", "PUT", "user/starred/TencentCloud/Octop"],
  ]);
});

test("an expired ticket cannot recheck an account or submit", async (t) => {
  const { service, calls } = fixture(account, missing);
  const check = await service.check(valid);
  assert.equal(check.kind, "can_star");
  const future = Date.now() + 300_001;
  t.mock.method(Date, "now", () => future);
  assert.equal(await service.star(check.ticket, valid), "unknown");
  assert.equal(calls.length, 2);
});

test("account change, navigation during verification or a lost reply never cause a retry", async () => {
  for (const kind of ["change", "navigate", "timeout"]) {
    const { service, calls } = fixture(account, missing, kind === "change" ? '[2,"other"]' : account, "");
    const check = await service.check(valid);
    assert.equal(check.kind, "can_star");
    const result = await service.star(check.ticket, () => kind !== "navigate" || calls.length < 3);
    assert.equal(result, kind === "change" ? "account_changed" : "unknown");
    assert.equal(await service.star(check.ticket, valid), "unknown");
    assert.equal(calls.filter((args) => args.includes("PUT")).length, kind === "timeout" ? 1 : 0);
  }
});
