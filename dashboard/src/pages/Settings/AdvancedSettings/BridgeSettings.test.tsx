/**
 * BridgeSettings panel smoke coverage (create query + card list).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../../../api/modules/bridge", () => ({
  bridgeApi: {
    list: vi.fn(),
    listAgents: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    remove: vi.fn(),
    patch: vi.fn(),
  },
}));

vi.mock("../../../context/AgentContext", () => ({
  useAgent: () => ({ refresh: refreshAgents }),
}));

// The shared setup mocks ``t`` as a fresh arrow per call; the panel keeps it in
// effect/callback deps, so an unstable ``t`` would re-run the polling effect on
// every render and replace the DOM nodes a click is aimed at.
vi.mock("react-i18next", () => {
  const t = (key: string, opts?: { name?: string; count?: number }) => {
    if (key === "advancedSettings.bridge.agentsHeading") {
      return `${opts?.name ?? ""} · ${opts?.count ?? 0}`;
    }
    return key;
  };
  return {
    useTranslation: () => ({ t, i18n: { language: "zh" } }),
    Trans: ({ children }: { children?: React.ReactNode }) => children,
  };
});

import { bridgeApi } from "../../../api/modules/bridge";
import BridgeSettingsPanel from "./BridgeSettings";

const refreshAgents = vi.fn();
const api = vi.mocked(bridgeApi, true);

const OUTBOUND = {
  connection_id: "outbound-1",
  peer_base_url: "https://demo.octop.chat",
  peer_username: "alice",
  display_name: "demo",
  notes: null,
  icon_name: null,
  status: "connected",
  last_error: null,
  last_seen_at: null,
  auto_reconnect: false,
  created_at: 1,
  updated_at: 1,
  has_password: true,
  inbound: false,
};

const INBOUND = {
  connection_id: "inbound-1",
  peer_base_url: "http://127.0.0.1:8088",
  peer_username: "jubaoliang",
  display_name: "jubaoliang 的 Octop",
  notes: null,
  icon_name: null,
  status: "connected",
  last_error: null,
  last_seen_at: null,
  auto_reconnect: false,
  created_at: 1,
  updated_at: 1,
  has_password: false,
  inbound: true,
  peer_client_host: "203.0.113.8",
};

function renderPanel(initialEntry = "/bridge") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <BridgeSettingsPanel />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  api.list.mockResolvedValue([OUTBOUND, INBOUND] as never);
  api.listAgents.mockResolvedValue([] as never);
});

describe("<BridgeSettingsPanel /> create query", () => {
  it("opens the add drawer from ?create=1", async () => {
    renderPanel("/bridge?create=1");
    expect(
      await screen.findByText("advancedSettings.bridge.drawerHint"),
    ).toBeInTheDocument();
  });
});

describe("<BridgeSettingsPanel /> cards", () => {
  it("hides peer address/account/IP and shows inbound text as description", async () => {
    renderPanel();
    await waitFor(() => expect(api.list).toHaveBeenCalled());

    expect(await screen.findByText("demo")).toBeInTheDocument();
    expect(screen.getByText("jubaoliang 的 Octop")).toBeInTheDocument();
    expect(
      screen.getByText("advancedSettings.bridge.inboundHint"),
    ).toBeInTheDocument();

    expect(screen.queryByText("de••••••at")).not.toBeInTheDocument();
    expect(screen.queryByText("demo.octop.chat")).not.toBeInTheDocument();
    expect(screen.queryByText("alice")).not.toBeInTheDocument();
    expect(screen.queryByText("203.0.113.8")).not.toBeInTheDocument();
    expect(screen.queryByText("203.•••.•••.8")).not.toBeInTheDocument();
    expect(
      screen.queryByText("advancedSettings.bridge.peerUrl"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("advancedSettings.bridge.peerAccount"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("advancedSettings.bridge.peerIp"),
    ).not.toBeInTheDocument();
  });
});
