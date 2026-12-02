/**
 * SearchConfig.test.tsx — search provider settings page.
 *
 * Covers the search-source hint introduced for #109 and Kimi region selection:
 *   - no provider configured → built-in search hint is shown
 *   - a provider configured → it is shown as the current search source
 *   - Kimi drawer reads/writes region via SettingsRepo (/search/kimi/settings)
 *     while keeping MOONSHOT_API_KEY in env
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "antd";

vi.mock("../../../api/modules/env", () => ({
  envsApi: {
    listEnvs: vi.fn(),
    batchSaveEnvs: vi.fn(),
    deleteEnv: vi.fn(),
  },
}));

vi.mock("../../../api", () => ({
  default: {
    getSearchSettings: vi.fn(),
    saveSearchSettings: vi.fn(),
    deleteSearchSettings: vi.fn(),
    testSearch: vi.fn(),
  },
}));

import { envsApi } from "../../../api/modules/env";
import rootApi from "../../../api";
import SearchConfigPage from "./index";

const api = vi.mocked(envsApi, true);
const searchApi = vi.mocked(rootApi, true);

function envResp(keys: string[]) {
  return keys.map((key, i) => ({ key, value: `v${i}` })) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  searchApi.getSearchSettings.mockResolvedValue({ region: "cn" });
});

describe("<SearchConfigPage />", () => {
  it("shows the built-in search hint when no provider is configured", async () => {
    api.listEnvs.mockResolvedValue(envResp([]));

    render(<SearchConfigPage />);
    await waitFor(() => expect(api.listEnvs).toHaveBeenCalled());

    expect(
      screen.getByText("advancedSettings.search.desc"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "搜索引擎" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("当前搜索源：内置搜索")).toBeInTheDocument();
  });

  it("shows the configured provider as the current search source", async () => {
    api.listEnvs.mockResolvedValue(envResp(["TAVILY_API_KEY"]));

    render(<SearchConfigPage />);
    await waitFor(() => expect(api.listEnvs).toHaveBeenCalled());

    expect(screen.getByText("当前搜索源：Tavily")).toBeInTheDocument();
  });

  it("shows DeepSeek Search when its API key is configured", async () => {
    api.listEnvs.mockResolvedValue(envResp(["DEEPSEEK_API_KEY"]));

    render(<SearchConfigPage />);
    await waitFor(() => expect(api.listEnvs).toHaveBeenCalled());

    expect(screen.getByText("当前搜索源：DeepSeek Search")).toBeInTheDocument();
    expect(screen.getByText("DeepSeek Search")).toBeInTheDocument();
  });

  it("defaults Kimi region to China and probes/saves International via search settings API", async () => {
    api.listEnvs.mockResolvedValue([] as never);
    api.batchSaveEnvs.mockResolvedValue([] as never);
    searchApi.saveSearchSettings.mockResolvedValue({ region: "intl" });
    searchApi.testSearch.mockResolvedValue({
      success: true,
      provider_id: "kimi",
      response_time_ms: 120,
      result_count: 1,
      message: "Kimi search test successful",
    });

    render(
      <App>
        <SearchConfigPage />
      </App>,
    );
    await waitFor(() => expect(api.listEnvs).toHaveBeenCalled());

    fireEvent.click(screen.getByText("Kimi (Moonshot)"));

    const cnRadio = await screen.findByLabelText(
      "setupWizard.search.kimiRegionCn",
    );
    const intlRadio = screen.getByLabelText(
      "setupWizard.search.kimiRegionIntl",
    );
    expect(cnRadio).toBeChecked();
    expect(intlRadio).not.toBeChecked();

    fireEvent.click(intlRadio);
    expect(intlRadio).toBeChecked();

    const keyInput = screen.getByLabelText("MOONSHOT_API_KEY");
    fireEvent.change(keyInput, { target: { value: "sk-intl-key" } });

    fireEvent.click(screen.getByText("advancedSettings.search.probe"));
    await waitFor(() =>
      expect(searchApi.testSearch).toHaveBeenCalledWith(
        "kimi",
        { MOONSHOT_API_KEY: "sk-intl-key" },
        { region: "intl" },
      ),
    );

    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => {
      expect(api.batchSaveEnvs).toHaveBeenCalledWith({
        MOONSHOT_API_KEY: "sk-intl-key",
      });
      expect(searchApi.saveSearchSettings).toHaveBeenCalledWith("kimi", {
        region: "intl",
      });
    });
  });

  it("loads persisted region and resets search.kimi on revoke", async () => {
    api.listEnvs.mockResolvedValue([
      { key: "MOONSHOT_API_KEY", value: "sk-intl-key" },
    ] as never);
    searchApi.getSearchSettings.mockResolvedValue({ region: "intl" });
    api.deleteEnv.mockResolvedValue([] as never);
    searchApi.deleteSearchSettings.mockResolvedValue({ region: "cn" });

    render(
      <App>
        <SearchConfigPage />
      </App>,
    );
    await waitFor(() => expect(api.listEnvs).toHaveBeenCalled());

    fireEvent.click(screen.getByText("common.edit"));
    const intlRadio = await screen.findByLabelText(
      "setupWizard.search.kimiRegionIntl",
    );
    expect(intlRadio).toBeChecked();

    const revokeButtons = await screen.findAllByText(
      "setupWizard.search.revoke",
    );
    fireEvent.click(revokeButtons[0]);

    const confirmButtons = await screen.findAllByText(
      "setupWizard.search.revoke",
    );
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(api.deleteEnv).toHaveBeenCalledWith("MOONSHOT_API_KEY");
      expect(searchApi.deleteSearchSettings).toHaveBeenCalledWith("kimi");
    });
  });
});
