/**
 * useChatComposerResources.test.tsx — per-expert knowledge base selection.
 *
 * Regression for the "remember KB selection" bug: one global selection array
 * + a touched flag reset on expert switch meant Expert B's selection leaked
 * into (or replaced) Expert A's remembered selection when switching back.
 * Selection is now persisted per expert (chatStorage) and restored on switch.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/api/modules/connectors", () => ({
  connectorsApi: {
    listInstances: vi.fn().mockResolvedValue([
      {
        status: "active",
        has_credentials: true,
        mcp_server_name: "c1",
        display_name: "C1",
        owner_user_id: 7,
        kind: "mcp",
      },
      {
        status: "active",
        has_credentials: true,
        mcp_server_name: "c2",
        display_name: "C2",
        owner_user_id: 7,
        kind: "mcp",
      },
    ]),
  },
}));
vi.mock("@/api/modules/provider", () => ({
  providerApi: {
    listResolvedModels: vi.fn().mockResolvedValue([]),
    getActiveModel: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock("@/api/modules/preferences", () => ({
  preferencesApi: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("@/api/modules/octopThreads", () => ({
  octopThreadsApi: { patch: vi.fn().mockResolvedValue({}) },
}));
vi.mock("@/api/request", () => ({
  request: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/api/modules/knowledgeBases", () => ({
  knowledgeBasesApi: {
    getCapability: vi.fn().mockResolvedValue({ usable: true }),
    list: vi.fn().mockResolvedValue([
      { id: "k1", default_open: false, owner_user_id: 7 },
      { id: "k2", default_open: false, owner_user_id: 7 },
      { id: "k3", default_open: false, owner_user_id: 7 },
      { id: "k4", default_open: false, owner_user_id: 7 },
    ]),
  },
}));
vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 7 }),
}));
const { agentState } = vi.hoisted(() => ({
  agentState: {
    loading: false,
    agents: [
      { agent_id: "expertA", knowledge_base_ids: ["k1"] },
      { agent_id: "expertB", knowledge_base_ids: ["k3"] },
    ] as Array<Record<string, unknown>>,
  },
}));

vi.mock("@/context/AgentContext", () => ({
  useAgent: () => ({
    agents: agentState.agents,
    loading: agentState.loading,
  }),
}));

import { ApiResponseError } from "@/api/responseError";
import { useKnowledgeCatalog } from "@/hooks/useKnowledgeCatalog";
import { connectorsApi } from "@/api/modules/connectors";
import { knowledgeBasesApi } from "@/api/modules/knowledgeBases";
import { preferencesApi } from "@/api/modules/preferences";
import { providerApi } from "@/api/modules/provider";
import { octopThreadsApi } from "@/api/modules/octopThreads";
import type { ResolvedModel } from "@/api/types";
import { useChatComposerResources } from "./useChatComposerResources";

const model = (name: string): ResolvedModel => ({
  provider_id: 1,
  provider_name: "prov",
  provider_kind: "openai",
  model: name,
  name,
});

const baseAgents = [
  { agent_id: "expertA", knowledge_base_ids: ["k1"] },
  { agent_id: "expertB", knowledge_base_ids: ["k3"] },
];

const baseKnowledgeBases = [
  { id: "k1", default_open: false, owner_user_id: 7 },
  { id: "k2", default_open: false, owner_user_id: 7 },
  { id: "k3", default_open: false, owner_user_id: 7 },
  { id: "k4", default_open: false, owner_user_id: 7 },
];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  agentState.loading = false;
  agentState.agents = baseAgents.map((item) => ({ ...item }));
  vi.mocked(knowledgeBasesApi.list).mockResolvedValue(
    baseKnowledgeBases as never,
  );
  vi.mocked(connectorsApi.listInstances).mockResolvedValue([
    {
      status: "active",
      has_credentials: true,
      mcp_server_name: "c1",
      display_name: "C1",
      owner_user_id: 7,
      kind: "mcp",
    },
    {
      status: "active",
      has_credentials: true,
      mcp_server_name: "c2",
      display_name: "C2",
      owner_user_id: 7,
      kind: "mcp",
    },
  ] as never);
  vi.mocked(preferencesApi.get).mockResolvedValue(null as never);
  vi.mocked(providerApi.listResolvedModels).mockResolvedValue(
    ["expert", "preferred", "sticky", "peer", "local"].map(model),
  );
});

describe("useChatComposerResources — knowledge queries", () => {
  it("starts the list before capability resolves, and reuses both for other local experts", async () => {
    let release!: (capability: { usable: boolean }) => void;
    vi.mocked(knowledgeBasesApi.getCapability).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      }) as never,
    );
    const { result, rerender } = renderHook(
      ({ agentId, thread }: { agentId: string; thread: string | null }) =>
        useChatComposerResources(agentId, thread),
      {
        initialProps: {
          agentId: "expertA",
          thread: "existing" as string | null,
        },
      },
    );
    expect(knowledgeBasesApi.getCapability).toHaveBeenCalledTimes(1);
    expect(knowledgeBasesApi.list).toHaveBeenCalledTimes(1);
    expect(result.current.chatKnowledgeBases).toBeUndefined();
    await act(async () => release({ usable: true }));
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]),
    );
    await act(async () => rerender({ agentId: "expertB", thread: null }));
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k3"]);
    expect(knowledgeBasesApi.getCapability).toHaveBeenCalledTimes(1);
    expect(knowledgeBasesApi.list).toHaveBeenCalledTimes(1);
  });

  it("reuses the page catalog, isolates bridge data and ignores a forbidden peer list", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const page = renderHook(() => useKnowledgeCatalog(7), { wrapper });
    await waitFor(() => expect(page.result.current.bases.data).toHaveLength(4));
    page.unmount();
    const { result, rerender } = renderHook(
      (agentId: string) => useChatComposerResources(agentId, null),
      { initialProps: "expertA", wrapper },
    );
    expect(result.current.chatKnowledgeBases).toHaveLength(4);
    expect(knowledgeBasesApi.list).toHaveBeenCalledTimes(1);
    expect(knowledgeBasesApi.getCapability).toHaveBeenCalledTimes(1);
    vi.mocked(knowledgeBasesApi.list).mockRejectedValueOnce(
      new ApiResponseError(403, null, null),
    );
    rerender("bridge:cid:peer");
    expect(knowledgeBasesApi.list).toHaveBeenLastCalledWith("bridge:cid:peer");
    expect(knowledgeBasesApi.getCapability).toHaveBeenLastCalledWith(
      "bridge:cid:peer",
    );
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(result.current.chatKnowledgeBases).toBeUndefined();
    expect(result.current.selectedKnowledgeBaseIds).toEqual([]);
  });

  it("does not expose a successful list when knowledge is disabled", async () => {
    vi.mocked(knowledgeBasesApi.getCapability).mockResolvedValueOnce({
      usable: false,
    } as never);
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", null),
    );
    await waitFor(() => expect(result.current.connectorsReady).toBe(true));
    expect(knowledgeBasesApi.list).toHaveBeenCalledTimes(1);
    expect(result.current.chatKnowledgeBases).toBeUndefined();
    expect(result.current.selectedKnowledgeBaseIds).toEqual([]);
  });
});

describe("useChatComposerResources — per-expert KB selection", () => {
  it("restores expert A's manual selection after switching A -> B -> A", async () => {
    const threadId = "thread-existing"; // existing session → saved prefs apply
    const { result, rerender } = renderHook(
      ({ agentId }: { agentId: string }) =>
        useChatComposerResources(agentId, threadId),
      { initialProps: { agentId: "expertA" } },
    );

    // A starts with its expert default (k1)
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]),
    );

    // user manually adds k2 in expert A
    act(() => result.current.handleKnowledgeBaseIdsChange(["k1", "k2"]));
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1", "k2"]);

    // switch to expert B: B's own default, nothing leaked from A
    rerender({ agentId: "expertB" });
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k3"]),
    );

    // user selects k3+k4 in expert B
    act(() => result.current.handleKnowledgeBaseIdsChange(["k3", "k4"]));

    // switch back to expert A: remembered k1+k2 (was: k3/k4 leak or reset)
    rerender({ agentId: "expertA" });
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1", "k2"]),
    );

    // and back to B: remembered k3+k4
    rerender({ agentId: "expertB" });
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k3", "k4"]),
    );
  });

  it("does not leak a cleared selection across experts", async () => {
    const threadId = "thread-existing";
    const { result, rerender } = renderHook(
      ({ agentId }: { agentId: string }) =>
        useChatComposerResources(agentId, threadId),
      { initialProps: { agentId: "expertA" } },
    );
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]),
    );

    // user clears A's selection entirely (explicit empty is a choice)
    act(() => result.current.handleKnowledgeBaseIdsChange([]));

    rerender({ agentId: "expertB" });
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k3"]),
    );
    act(() => result.current.handleKnowledgeBaseIdsChange(["k4"]));

    rerender({ agentId: "expertA" });
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual([]),
    );
  });

  it("connectors get the same per-expert isolation (aligned with KB fix)", async () => {
    const threadId = "thread-existing";
    const { result, rerender } = renderHook(
      ({ agentId }: { agentId: string }) =>
        useChatComposerResources(agentId, threadId),
      { initialProps: { agentId: "expertA" } },
    );
    await waitFor(() => expect(result.current.chatConnectors.length).toBe(2));

    // manual connector selection in A (saved per agent)
    act(() => result.current.handleConnectorsChange(["c1"]));
    expect(result.current.selectedConnectors).toEqual(["c1"]);

    // switch to B: A's c1 must NOT leak; B has no saved prefs / defaults
    rerender({ agentId: "expertB" });
    await waitFor(() => expect(result.current.selectedConnectors).toEqual([]));

    // manual selection in B, then back to A: each expert remembers its own
    act(() => result.current.handleConnectorsChange(["c2"]));
    rerender({ agentId: "expertA" });
    await waitFor(() =>
      expect(result.current.selectedConnectors).toEqual(["c1"]),
    );
    rerender({ agentId: "expertB" });
    await waitFor(() =>
      expect(result.current.selectedConnectors).toEqual(["c2"]),
    );
  });
});

describe("useChatComposerResources — refresh restores defaults", () => {
  it("waits for the agent list, then selects expert knowledge bases and connectors", async () => {
    agentState.loading = true;
    agentState.agents = [];
    const { result, rerender } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing"),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(knowledgeBasesApi.list).not.toHaveBeenCalled();
    expect(connectorsApi.listInstances).not.toHaveBeenCalled();
    expect(result.current.selectedKnowledgeBaseIds).toEqual([]);
    expect(result.current.selectedConnectors).toEqual([]);

    agentState.loading = false;
    agentState.agents = [
      {
        agent_id: "expertA",
        knowledge_base_ids: ["k2"],
        mcp_servers: ["c1"],
      },
    ];
    rerender();

    await waitFor(() => {
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k2"]);
      expect(result.current.selectedConnectors).toEqual(["c1"]);
    });
  });

  it("keeps default-open picks and adds expert defaults that arrive later", async () => {
    vi.mocked(knowledgeBasesApi.list).mockResolvedValue([
      { id: "k1", default_open: true, owner_user_id: 7 },
      { id: "k2", default_open: false, owner_user_id: 7 },
    ] as never);
    agentState.agents = [{ agent_id: "expertA", knowledge_base_ids: [] }];
    const { result, rerender } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing"),
    );

    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]),
    );

    agentState.agents = [{ agent_id: "expertA", knowledge_base_ids: ["k2"] }];
    rerender();

    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1", "k2"]),
    );
  });

  it("keeps catalogs visible while a new chat reapplies defaults", async () => {
    agentState.agents = [
      {
        agent_id: "expertA",
        knowledge_base_ids: ["k1"],
        mcp_servers: ["c1"],
      },
    ];
    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | null }) =>
        useChatComposerResources("expertA", threadId),
      { initialProps: { threadId: "thread-existing" as string | null } },
    );

    await waitFor(() => {
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
      expect(result.current.selectedConnectors).toEqual(["c1"]);
    });
    act(() => {
      result.current.handleKnowledgeBaseIdsChange(["k2"]);
      result.current.handleConnectorsChange(["c1", "c2"]);
    });
    const knowledgeBases = result.current.chatKnowledgeBases;
    const connectors = result.current.chatConnectors;
    expect(knowledgeBases).toBeDefined();
    expect(connectors.length).toBeGreaterThan(0);

    let releaseKnowledge: (bases: unknown) => void = () => undefined;
    let releaseConnectors: (instances: unknown) => void = () => undefined;
    vi.mocked(knowledgeBasesApi.list).mockReturnValue(
      new Promise((resolve) => {
        releaseKnowledge = resolve;
      }) as never,
    );
    vi.mocked(connectorsApi.listInstances).mockReturnValue(
      new Promise((resolve) => {
        releaseConnectors = resolve;
      }) as never,
    );

    rerender({ threadId: null });

    expect(result.current.chatKnowledgeBases).toBe(knowledgeBases);
    expect(result.current.chatConnectors).toBe(connectors);
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.selectedConnectors).toEqual(["c1"]);

    await act(async () => {
      releaseKnowledge(baseKnowledgeBases);
      releaseConnectors([
        {
          status: "active",
          has_credentials: true,
          mcp_server_name: "c1",
          display_name: "C1",
          owner_user_id: 7,
          kind: "mcp",
        },
        {
          status: "active",
          has_credentials: true,
          mcp_server_name: "c2",
          display_name: "C2",
          owner_user_id: 7,
          kind: "mcp",
        },
      ]);
    });
    expect(result.current.chatKnowledgeBases).toBeDefined();
    expect(result.current.chatConnectors.length).toBe(2);
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.selectedConnectors).toEqual(["c1"]);
  });

  it("keeps the current selection while the agent list reloads", async () => {
    const { result, rerender } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing"),
    );
    await waitFor(() =>
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]),
    );
    const knowledgeBases = result.current.chatKnowledgeBases;

    let releaseKnowledge: (bases: unknown) => void = () => undefined;
    vi.mocked(knowledgeBasesApi.list).mockReturnValue(
      new Promise((resolve) => {
        releaseKnowledge = resolve;
      }) as never,
    );

    agentState.loading = true;
    rerender();
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.chatKnowledgeBases).toBe(knowledgeBases);

    agentState.loading = false;
    rerender();
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.chatKnowledgeBases).toBe(knowledgeBases);

    await act(async () => {
      releaseKnowledge(baseKnowledgeBases);
    });
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.chatKnowledgeBases).toBeDefined();
  });
});

describe("useChatComposerResources — expert default model", () => {
  it("prefers the expert default over the account preferred model", async () => {
    agentState.agents = [
      {
        agent_id: "expertA",
        default_model: "prov/expert",
        knowledge_base_ids: ["k1"],
      },
    ];
    vi.mocked(preferencesApi.get).mockResolvedValue({
      locale: "zh",
      remote_browser_bookmarks: [],
      preferred_model: "prov/preferred",
      model_reasoning: {},
    });

    const { result } = renderHook(() =>
      useChatComposerResources("expertA", null),
    );

    await waitFor(() =>
      expect(result.current.selectedModel).toBe("prov/expert"),
    );
  });

  it("leaves Auto unset when the expert has no default, even if a preferred model is set", async () => {
    vi.mocked(preferencesApi.get).mockResolvedValue({
      locale: "zh",
      remote_browser_bookmarks: [],
      preferred_model: "prov/preferred",
      model_reasoning: {},
    });

    const { result } = renderHook(() =>
      useChatComposerResources("expertA", null),
    );

    await waitFor(() =>
      expect(result.current.preferredModel).toBe("prov/preferred"),
    );
    expect(result.current.selectedModel).toBeNull();
  });

  it("keeps an explicit thread model ahead of the expert default", async () => {
    agentState.agents = [
      {
        agent_id: "expertA",
        default_model: "prov/expert",
        knowledge_base_ids: ["k1"],
      },
    ];

    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/sticky"),
    );

    await waitFor(() =>
      expect(result.current.selectedModel).toBe("prov/sticky"),
    );
  });
});

describe("useChatComposerResources — peer expert defaults", () => {
  it("shows the peer expert's model, connectors, knowledge bases, and mode", async () => {
    agentState.agents = [
      {
        agent_id: "bridge:cid:peer",
        bridge: true,
        bridge_connection_id: "cid",
        default_model: "prov/peer",
        knowledge_base_ids: ["k2"],
        mcp_servers: ["c2"],
        config: { conversation_mode: "plan" },
      },
    ];
    vi.mocked(preferencesApi.get).mockResolvedValue({
      locale: "zh",
      remote_browser_bookmarks: [],
      preferred_model: "prov/local",
      model_reasoning: {},
    });

    const { result } = renderHook(() =>
      useChatComposerResources("bridge:cid:peer", null),
    );

    await waitFor(() => {
      expect(result.current.modelsReady).toBe(true);
      expect(result.current.selectedModel).toBe("prov/peer");
      expect(result.current.selectedConnectors).toEqual(["c2"]);
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k2"]);
      expect(result.current.conversationMode).toBe("plan");
    });
  });

  it("shows a shared peer expert default even when this catalog omits it", async () => {
    agentState.agents = [
      {
        agent_id: "bridge:cid:peer",
        bridge: true,
        bridge_connection_id: "cid",
        is_owner: false,
        is_shared: true,
        default_model: "prov/shared-peer",
      },
    ];
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("other"),
    ]);

    const { result } = renderHook(() =>
      useChatComposerResources("bridge:cid:peer", null),
    );

    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    expect(result.current.selectedModel).toBe("prov/shared-peer");
    expect(octopThreadsApi.patch).not.toHaveBeenCalled();
  });

  it("shows a shared local expert default even when this catalog omits it", async () => {
    agentState.agents = [
      {
        agent_id: "expertA",
        is_shared: true,
        is_owner: false,
        default_model: "prov/shared-local",
      },
    ];
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("other"),
    ]);

    const { result } = renderHook(() =>
      useChatComposerResources("expertA", null),
    );

    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    expect(result.current.selectedModel).toBe("prov/shared-local");
    expect(octopThreadsApi.patch).not.toHaveBeenCalled();
  });

  it("leaves a remote Auto expert unset instead of the local preferred model", async () => {
    agentState.agents = [
      {
        agent_id: "bridge:cid:peer",
        bridge: true,
        bridge_connection_id: "cid",
        default_model: null,
      },
    ];
    let resolvePrefs: (value: {
      locale: string;
      remote_browser_bookmarks: never[];
      preferred_model: string;
      model_reasoning: Record<string, never>;
    }) => void = () => undefined;
    vi.mocked(preferencesApi.get).mockReturnValue(
      new Promise((resolve) => {
        resolvePrefs = resolve;
      }),
    );

    const { result } = renderHook(() =>
      useChatComposerResources("bridge:cid:peer", null),
    );

    await waitFor(() => expect(preferencesApi.get).toHaveBeenCalled());
    await act(async () => {
      resolvePrefs({
        locale: "zh",
        remote_browser_bookmarks: [],
        preferred_model: "prov/local",
        model_reasoning: {},
      });
    });
    expect(result.current.selectedModel).toBeNull();
  });
});

describe("useChatComposerResources — disabled model recovery (#2316)", () => {
  it("clears a disabled saved model and persists Auto after reopening a thread", async () => {
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("expert"),
    ]);
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/disabled"),
    );
    await waitFor(() => {
      expect(result.current.modelsReady).toBe(true);
      expect(result.current.selectedModel).toBeNull();
    });
    expect(octopThreadsApi.patch).toHaveBeenCalledWith(
      "expertA",
      "thread-existing",
      {
        model_ref: null,
        reasoning_mode: "auto",
        reasoning_effort: null,
      },
    );
  });

  it("returns to Auto when the current model disappears on focus", async () => {
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/sticky"),
    );
    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    expect(result.current.selectedModel).toBe("prov/sticky");
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("expert"),
    ]);
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.selectedModel).toBeNull());
    expect(result.current.availableModels.map((item) => item.model)).toEqual([
      "expert",
    ]);
  });

  it("removes the selected model when every model is disabled", async () => {
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/sticky"),
    );
    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([]);
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => {
      expect(result.current.availableModels).toEqual([]);
      expect(result.current.modelsReady).toBe(true);
      expect(result.current.selectedModel).toBeNull();
    });
  });

  it("does not erase a saved choice when the model list cannot be loaded", async () => {
    vi.mocked(providerApi.listResolvedModels).mockRejectedValue(
      new Error("offline"),
    );
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/sticky"),
    );
    await waitFor(() =>
      expect(providerApi.listResolvedModels).toHaveBeenCalled(),
    );
    expect(result.current.modelsReady).toBe(false);
    expect(result.current.selectedModel).toBe("prov/sticky");
    expect(octopThreadsApi.patch).not.toHaveBeenCalled();
  });

  it("keeps the last successful catalog if a focus refresh fails", async () => {
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/sticky"),
    );
    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    vi.mocked(providerApi.listResolvedModels).mockRejectedValue(
      new Error("offline"),
    );
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(result.current.selectedModel).toBe("prov/sticky");
    expect(result.current.modelsReady).toBe(true);
    expect(octopThreadsApi.patch).not.toHaveBeenCalled();
  });

  it("ignores an older catalog response after the disabled model was removed", async () => {
    let resolveOld!: (value: ResolvedModel[]) => void;
    vi.mocked(providerApi.listResolvedModels).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
    );
    const { result } = renderHook(() =>
      useChatComposerResources("expertA", "thread-existing", "prov/sticky"),
    );
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("expert"),
    ]);
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    await act(async () => resolveOld([model("sticky")]));
    expect(result.current.availableModels.map((item) => item.model)).toEqual([
      "expert",
    ]);
    expect(result.current.selectedModel).toBeNull();
  });

  it("waits for the next expert's own model catalog before validating its default", async () => {
    agentState.agents = [
      { agent_id: "expertA", default_model: "prov/expert" },
      { agent_id: "expertB", default_model: "prov/other" },
    ];
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("expert"),
    ]);
    const { result, rerender } = renderHook(
      ({ agentId }) => useChatComposerResources(agentId, "thread-existing"),
      { initialProps: { agentId: "expertA" } },
    );
    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    let resolveModels!: (value: ResolvedModel[]) => void;
    vi.mocked(providerApi.listResolvedModels).mockReturnValue(
      new Promise((resolve) => {
        resolveModels = resolve;
      }),
    );
    rerender({ agentId: "expertB" });
    expect(result.current.modelsReady).toBe(false);
    expect(octopThreadsApi.patch).not.toHaveBeenCalled();
    await act(async () => resolveModels([model("other")]));
    await waitFor(() => expect(result.current.modelsReady).toBe(true));
    expect(result.current.selectedModel).toBe("prov/other");
    expect(octopThreadsApi.patch).not.toHaveBeenCalled();
  });
});

describe("useChatComposerResources — connectorsReady & new-chat promotion (#3209)", () => {
  it("reports connectorsReady false until the expert's connector catalog resolves", async () => {
    let releaseConnectors!: (instances: unknown) => void;
    vi.mocked(connectorsApi.listInstances).mockReturnValue(
      new Promise((resolve) => {
        releaseConnectors = resolve;
      }) as never,
    );
    agentState.agents = [
      { agent_id: "expertA", mcp_servers: ["c1"] },
      { agent_id: "expertB", mcp_servers: ["c2"] },
    ];

    const { result, rerender } = renderHook(
      ({ agentId }: { agentId: string }) =>
        useChatComposerResources(agentId, null),
      { initialProps: { agentId: "expertA" } },
    );

    expect(result.current.connectorsReady).toBe(false);
    expect(result.current.selectedConnectors).toEqual([]);

    await act(async () => {
      releaseConnectors([
        {
          status: "active",
          has_credentials: true,
          mcp_server_name: "c1",
          display_name: "C1",
          owner_user_id: 7,
          kind: "mcp",
        },
        {
          status: "active",
          has_credentials: true,
          mcp_server_name: "c2",
          display_name: "C2",
          owner_user_id: 7,
          kind: "mcp",
        },
      ]);
    });

    await waitFor(() => {
      expect(result.current.connectorsReady).toBe(true);
      expect(result.current.selectedConnectors).toEqual(["c1"]);
    });

    vi.mocked(connectorsApi.listInstances).mockReturnValue(
      new Promise(() => undefined) as never,
    );
    rerender({ agentId: "expertB" });
    expect(result.current.connectorsReady).toBe(false);
  });

  it("keeps connectorsReady false when connector loading fails", async () => {
    vi.mocked(connectorsApi.listInstances).mockRejectedValue(
      new Error("offline"),
    );
    agentState.agents = [{ agent_id: "expertA", mcp_servers: ["c1"] }];

    const { result } = renderHook(() =>
      useChatComposerResources("expertA", null),
    );

    await waitFor(() => expect(connectorsApi.listInstances).toHaveBeenCalled());
    expect(result.current.connectorsReady).toBe(false);
  });

  it("keeps newly applied expert MCP defaults when a new chat promotes to a real thread", async () => {
    localStorage.setItem("octop:chat-connectors:expertA", JSON.stringify([]));
    agentState.agents = [{ agent_id: "expertA", mcp_servers: ["c1"] }];

    const { result, rerender } = renderHook(
      ({ threadId }: { threadId: string | null }) =>
        useChatComposerResources("expertA", threadId),
      { initialProps: { threadId: null as string | null } },
    );

    await waitFor(() => {
      expect(result.current.connectorsReady).toBe(true);
      expect(result.current.selectedConnectors).toEqual(["c1"]);
    });

    // First turn creates __pending__, then resolves to thr_new.
    rerender({ threadId: "__pending__" });
    rerender({ threadId: "thr_new" });

    await waitFor(() =>
      expect(result.current.selectedConnectors).toEqual(["c1"]),
    );

    // Navigating to an older thread still respects saved preference.
    rerender({ threadId: "thr_old" });
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current.selectedConnectors).toEqual([]));
  });

  it("keeps all composer selections (model, MCP, knowledge base, mode, HITL) through new-chat promotion", async () => {
    agentState.agents = [
      {
        agent_id: "expertA",
        default_model: null,
        mcp_servers: [],
        knowledge_base_ids: [],
      },
    ];
    vi.mocked(providerApi.listResolvedModels).mockResolvedValue([
      model("picked"),
      model("other"),
    ]);
    vi.mocked(connectorsApi.listInstances).mockResolvedValue([
      {
        status: "active",
        has_credentials: true,
        mcp_server_name: "c1",
        display_name: "C1",
        owner_user_id: 7,
        kind: "mcp",
      },
      {
        status: "active",
        has_credentials: true,
        mcp_server_name: "c2",
        display_name: "C2",
        owner_user_id: 7,
        kind: "mcp",
      },
    ] as never);

    const { result, rerender } = renderHook(
      ({
        threadId,
        stickyModel,
        stickyMode,
        stickyHitl,
      }: {
        threadId: string | null;
        stickyModel?: string | null;
        stickyMode?: "ask" | "plan" | "craft" | null;
        stickyHitl?: { mode: "ask" | "allow_all" | "allow_tools" } | null;
      }) =>
        useChatComposerResources(
          "expertA",
          threadId,
          stickyModel,
          null,
          null,
          stickyMode,
          stickyHitl,
        ),
      {
        initialProps: {
          threadId: null as string | null,
          stickyModel: null as string | null | undefined,
          stickyMode: null as "ask" | "plan" | "craft" | null | undefined,
          stickyHitl: null as
            | { mode: "ask" | "allow_all" | "allow_tools" }
            | null
            | undefined,
        },
      },
    );

    await waitFor(() => {
      expect(result.current.modelsReady).toBe(true);
      expect(result.current.connectorsReady).toBe(true);
      expect(result.current.chatKnowledgeBases).toBeDefined();
    });

    act(() => {
      result.current.setSelectedModel("prov/picked");
      result.current.handleConnectorsChange(["c1", "c2"]);
      result.current.handleKnowledgeBaseIdsChange(["k1"]);
      result.current.handleConversationModeChange("plan");
      result.current.handleHitlPolicyChange({ mode: "allow_all" });
    });

    expect(result.current.selectedModel).toBe("prov/picked");
    expect(result.current.selectedConnectors).toEqual(["c1", "c2"]);
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.conversationMode).toBe("plan");
    expect(result.current.hitlPolicy).toEqual({ mode: "allow_all" });

    // Re-rendering while still on the new-chat screen keeps every draft pick.
    rerender({
      threadId: null,
      stickyModel: null,
      stickyMode: null,
      stickyHitl: null,
    });
    expect(result.current.selectedModel).toBe("prov/picked");
    expect(result.current.selectedConnectors).toEqual(["c1", "c2"]);
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.conversationMode).toBe("plan");
    expect(result.current.hitlPolicy).toEqual({ mode: "allow_all" });

    // First turn promotes null -> __pending__ -> thr_new with synced session settings.
    rerender({
      threadId: "__pending__",
      stickyModel: "prov/picked",
      stickyMode: "plan",
      stickyHitl: { mode: "allow_all" },
    });
    expect(result.current.selectedModel).toBe("prov/picked");
    expect(result.current.selectedConnectors).toEqual(["c1", "c2"]);
    expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
    expect(result.current.conversationMode).toBe("plan");
    expect(result.current.hitlPolicy).toEqual({ mode: "allow_all" });

    rerender({
      threadId: "thr_new",
      stickyModel: "prov/picked",
      stickyMode: "plan",
      stickyHitl: { mode: "allow_all" },
    });
    await waitFor(() => {
      expect(result.current.selectedModel).toBe("prov/picked");
      expect(result.current.selectedConnectors).toEqual(["c1", "c2"]);
      expect(result.current.selectedKnowledgeBaseIds).toEqual(["k1"]);
      expect(result.current.conversationMode).toBe("plan");
      expect(result.current.hitlPolicy).toEqual({ mode: "allow_all" });
    });
  });
});
