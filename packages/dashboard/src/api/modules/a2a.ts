import { request } from "@/api/request";

export type Source = "friend" | "partner" | "third_party" | "organization";
export interface Policy {
  mode: "chat" | "skills" | "collaborate" | "custom";
  tools: string[];
  days: number;
  daily_calls: number;
  token_limit: number;
  budget: number;
  price_per_million: number;
  recipient: string;
}
export interface Entry {
  agent_id: string;
  name: string;
  description: string;
  owner: string;
  requested: boolean;
}
export interface Health {
  last_check: number;
  latency_ms: number | null;
  status: string;
  watch?: boolean;
}
export interface Skill {
  id: string;
  name: string;
}
export interface RemoteCard {
  name: string;
  description: string;
  skills: Skill[];
  verified: boolean;
  policy?: Policy | null;
  expires_at?: number;
}
export interface Peer extends RemoteCard, Health {
  source: Source;
  favorite: boolean;
  last_used: number;
  agent_id: string;
  url: string;
  enabled: boolean;
}
export interface Invitation {
  policy?: Policy;
  expires_at?: number;
  claim_until?: number;
  renewal?: boolean;
  usage?: {
    unmeasured?: boolean;
    calls?: number;
    tokens?: number;
    cost?: number;
  };
  id: string;
  label: string;
  url: string;
  skills: string[];
}
export interface Issued extends Invitation {
  token?: string | null;
  code?: string | null;
}
export interface Profile {
  agent_id: string;
  name: string;
  enabled: boolean;
  kind: string;
  links: Invitation[];
  listed?: boolean;
  summary?: string;
  requests?: string[];
}
export interface Part {
  text?: string;
  data?: unknown;
  raw?: string;
  filename?: string;
  url?: string;
}
export interface Content {
  parts?: Part[];
}
export interface Task {
  paused?: boolean;
  input?: string;
  interrupted?: boolean;
  steps?: { name: string; state: string; remote?: boolean }[];
  id: string;
  status: { state: string; timestamp?: string; message?: Content };
  thread?: string | null;
  artifacts?: Content[];
  history?: Content[];
}
export interface Job {
  agent_id: string;
  label: string;
  key_id?: string | null;
  task: Task;
}
interface Credentials {
  url: string;
  token?: string;
  code?: string;
}
interface Activity {
  ts: number;
  action: string;
  target?: string | null;
}

const post = <T>(path: string, data: unknown) =>
  request<T>("/a2a" + path, { method: "POST", body: JSON.stringify(data) });
const links = (agent: string) =>
  "/experts/" + encodeURIComponent(agent) + "/links";

export const a2a = {
  directory: () => request<{ experts: Profile[]; peers: Peer[] }>("/a2a"),
  discover: (data: Credentials) => post<RemoteCard>("/discover", data),
  connect: (
    data: Credentials & { name: string; source?: Source; agent_id?: string },
  ) => post<Peer>("/peers", data),
  disconnect: (agent: string) =>
    request("/a2a/peers/" + encodeURIComponent(agent), { method: "DELETE" }),
  skills: (agent: string) =>
    request<Skill[]>("/a2a/experts/" + encodeURIComponent(agent) + "/skills"),
  publish: (
    agent: string,
    label: string,
    skills: string[],
    policy: Policy,
    pair: boolean,
  ) => post<Issued>(links(agent), { label, skills, policy, pair }),
  rotate: (agent: string, id: string, pair: boolean) =>
    post<Issued>(
      links(agent) + "/" + encodeURIComponent(id) + "/rotate?pair=" + pair,
      {},
    ),
  revoke: (agent: string, id: string) =>
    request("/a2a" + links(agent) + "/" + encodeURIComponent(id), {
      method: "DELETE",
    }),
  extend: (agent: string, id: string) =>
    post(links(agent) + "/" + encodeURIComponent(id) + "/renew", {}),
  renew: (agent: string) =>
    post("/peers/" + encodeURIComponent(agent) + "/renew", {}),
  probe: (agent: string) =>
    post<Health>("/peers/" + encodeURIComponent(agent) + "/probe", {}),
  preferences: (
    agent: string,
    body: Partial<Pick<Peer, "favorite" | "source" | "watch">>,
  ) =>
    request("/a2a/peers/" + encodeURIComponent(agent), {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  catalog: () => request<Entry[]>("/a2a/catalog"),
  list: (agent: string, listed: boolean, description: string) =>
    request("/a2a/catalog/" + encodeURIComponent(agent), {
      method: "PUT",
      body: JSON.stringify({ listed, description }),
    }),
  ask: (agent: string) =>
    post("/catalog/" + encodeURIComponent(agent) + "/access", {}),
  dismiss: (agent: string, username: string) =>
    request(
      "/a2a/catalog/" +
        encodeURIComponent(agent) +
        "/access/" +
        encodeURIComponent(username),
      { method: "DELETE" },
    ),
  tasks: () => request<Job[]>("/a2a/tasks"),
  inspect: (
    job: Job,
    operation: "get" | "cancel" | "pause" | "resume" = "get",
  ) =>
    post<Task>("/tasks/" + encodeURIComponent(job.agent_id), {
      id: job.task.id,
      key_id: job.key_id,
      operation,
    }),
  send: (agent: string, text: string, skill?: string, task_id?: string) =>
    post<Task | { message: Content }>(
      "/peers/" + encodeURIComponent(agent) + "/send",
      { text, skill, task_id },
    ),
  activity: () => request<Activity[]>("/a2a/activity"),
};
