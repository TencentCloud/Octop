import { request } from "../request";

export interface SwarmStep {
  title: string;
  depends_on: number[];
}
export interface SwarmClaim {
  run: string;
  step: number;
  worker: number | null;
}
export interface SwarmRequest {
  goal: string;
  workflow: { steps: SwarmStep[] } | null;
  concurrency: number;
  call_limit: number;
  token_limit: number;
  review: boolean;
}
export interface SwarmTask extends SwarmStep {
  state: "pending" | "running" | "done" | "failed" | "cancelled";
  worker: number | null;
  previous: number | null;
  note: string;
  answer: string;
}
export interface SwarmBoard {
  thread_id?: string | null;
  run_id: string;
  request: SwarmRequest;
  members: { agent_id: string; name: string }[];
  phase:
    | "planning"
    | "claiming"
    | "working"
    | "reviewing"
    | "completed"
    | "failed"
    | "cancelled"
    | "limited";
  tasks: SwarmTask[];
  calls: number;
  tokens: number;
  unmetered_calls: number;
  truncated: boolean;
  delivery_failed?: boolean;
  reviewer: number | null;
  result: string;
  reason:
    | "plan"
    | "model"
    | "timeout"
    | "calls"
    | "tokens"
    | "handoff"
    | "member"
    | "auth"
    | "balance"
    | "quota"
    | "rate"
    | "network"
    | "context"
    | "access"
    | "interrupted"
    | "delivery"
    | null;
}

const path = (team: string) => `/teams/${encodeURIComponent(team)}/swarm`;
export const swarmApi = {
  current: (team: string, signal?: AbortSignal) =>
    request<SwarmBoard | null>(path(team), { signal }),
  assign: (team: string, { run, step, worker }: SwarmClaim) =>
    request<SwarmBoard>(`${path(team)}/${encodeURIComponent(run)}`, {
      method: "PATCH",
      body: JSON.stringify({ step, worker }),
    }),
  run: (team: string, threadId: string, run: string, signal: AbortSignal) =>
    request<SwarmBoard>(
      `${path(team)}/${encodeURIComponent(run)}?thread_id=${encodeURIComponent(threadId)}`,
      { signal },
    ),
  start: (team: string, body: SwarmRequest, threadId?: string) =>
    request<SwarmBoard>(
      path(team) +
        (threadId ? `?thread_id=${encodeURIComponent(threadId)}` : ""),
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),
  deliver: (team: string, threadId: string, run: string) =>
    request<SwarmBoard>(
      `${path(team)}/${encodeURIComponent(run)}/deliver?thread_id=${encodeURIComponent(threadId)}`,
      { method: "POST" },
    ),
  stop: (team: string, run: string) =>
    request<SwarmBoard>(`${path(team)}/${encodeURIComponent(run)}/stop`, {
      method: "POST",
    }),
};
