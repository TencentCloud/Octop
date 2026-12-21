import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { StarProbe, StarResult } from "../shared/ipc-contract";
import { resolveDashboardFile, resolveStaticPath } from "./protocol/static-handler";
import { isApiPath } from "./protocol/stream-proxy";

const ENDPOINT = "user/starred/TencentCloud/Octop";
const WEB = { kind: "web" } as const;
type Run = (args: string[], timeout: number) => Promise<{ ok: boolean; stdout: string }>;

// The API proxy and static assets also use octop://app. Only the bundled
// Dashboard entry document and its client routes may use the local account.
export function isStarDashboard(raw: string, root: string, exists: (path: string) => boolean = existsSync) {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "octop:" &&
      url.host === "app" &&
      !url.username &&
      !url.password &&
      !isApiPath(url.pathname) &&
      resolveDashboardFile(root, url.pathname, exists) === resolveStaticPath(root, "/")
    );
  } catch {
    return false;
  }
}

// Use known installation paths. Never run a gh binary from an agent workspace
// or let inherited CI credentials override the local desktop user's account.
function executable(): string | undefined {
  const paths =
    process.platform === "win32"
      ? [join(process.env.ProgramFiles || "C:\\Program Files", "GitHub CLI", "gh.exe")]
      : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", "/snap/bin/gh"];
  return paths.find(existsSync);
}

export function ghEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GH_PROMPT_DISABLED: "1",
    GH_NO_UPDATE_NOTIFIER: "1",
    GH_PAGER: "cat",
    NO_COLOR: "1",
  };
  for (const key of [
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "SystemRoot",
    "TEMP",
    "TMP",
    "XDG_CONFIG_HOME",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "HTTPS_PROXY",
    "NO_PROXY",
    "SSL_CERT_FILE",
  ]) {
    if (source[key]) env[key] = source[key];
  }
  return env;
}

const runGh: Run = (args, timeout) =>
  new Promise((resolve) => {
    const file = executable();
    if (!file || timeout <= 0) return resolve({ ok: false, stdout: "" });
    const child = execFile(
      file,
      ["api", "--hostname", "github.com", ...args],
      {
        cwd: homedir(),
        env: ghEnvironment(process.env),
        windowsHide: true,
        timeout,
        maxBuffer: 32 * 1024,
        encoding: "utf8",
        killSignal: "SIGKILL",
      },
      (err, stdout) => {
        // gh exits nonzero for HTTP 404. Only trust a complete HTTP response,
        // never error text or a timeout. Do not log credentials or response bodies.
        const httpError = err?.code === 1 && !err.killed;
        resolve({ ok: !err, stdout: !err || httpError ? stdout : "" });
      },
    );
    child.stdin?.end();
  });

function status(stdout: string) {
  return /^HTTP\/\S+\s+(\d{3})\b/.exec(stdout)?.[1];
}

async function account(run: Run, deadline: number) {
  const { ok, stdout } = await run(["user", "--jq", "[.id,.login]"], deadline - Date.now());
  if (!ok) return null;
  const [id, login] = JSON.parse(stdout);
  return Number.isSafeInteger(id) && id > 0 && typeof login === "string" && /^[a-zA-Z0-9-]{1,39}$/.test(login)
    ? { id, login }
    : null;
}

// One service per loaded Dashboard document. The renderer never chooses an
// account, endpoint, method or repository. Discard the grant before any await.
export function createGitHubStar(run: Run = runGh) {
  let pending: Promise<StarProbe> | undefined;
  let grant: { ticket: string; login: string; id: number; expires: number } | undefined;
  let writing = false;

  async function probe(valid: () => boolean): Promise<StarProbe> {
    grant = undefined;
    const deadline = Date.now() + 4000;
    const user = await account(run, deadline);
    if (!user || !valid()) return WEB;
    const { ok, stdout } = await run(["--include", ENDPOINT], deadline - Date.now());
    if (!valid()) return WEB;
    if (ok && status(stdout) === "204") return { kind: "already_starred" };
    if (status(stdout) !== "404") return WEB;
    grant = { ...user, ticket: randomUUID(), expires: Date.now() + 300_000 };
    return { kind: "can_star", login: user.login, ticket: grant.ticket };
  }

  return {
    check(valid: () => boolean): Promise<StarProbe> {
      if (writing || !valid()) return Promise.resolve(WEB);
      pending ??= probe(valid)
        .catch(() => WEB)
        .finally(() => {
          pending = undefined;
        });
      return pending;
    },
    async star(ticket: unknown, valid: () => boolean): Promise<StarResult> {
      if (!grant || ticket !== grant.ticket || !valid()) return "unknown";
      const prior = grant;
      grant = undefined;
      if (prior.expires <= Date.now()) return "unknown";
      writing = true;
      try {
        const deadline = Date.now() + 8000;
        const user = await account(run, deadline);
        if (!user || !valid() || prior.expires <= Date.now()) return "unknown";
        if (user.id !== prior.id || user.login !== prior.login) return "account_changed";
        const { ok, stdout } = await run(["--include", "-X", "PUT", ENDPOINT], deadline - Date.now());
        return ok && status(stdout) === "204" ? "starred" : "unknown";
      } catch {
        return "unknown";
      } finally {
        writing = false;
      }
    },
  };
}
