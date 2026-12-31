import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "@octop/ui";
import { useState } from "react";
import { beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { request } from "@/api/request";
import type { ProviderRow, ProviderPreset } from "../../useProviders";
import { PresetProviderCard } from "./PresetProviderCard";

vi.mock("@/api/request", () => ({ request: vi.fn() }));

const preset: ProviderPreset = {
  id: "openai-codex",
  name: "OpenAI (ChatGPT)",
  base_url: "https://api.openai.com/v1",
  protocol: "openai",
  api_key_prefix: "",
  auth_method: "codex_oauth",
  models: [],
};
const row: ProviderRow = {
  id: 9,
  name: preset.id,
  kind: "openai",
  base_url: preset.base_url,
  api_key: null,
  api_key_set: true,
  note: null,
  enabled: true,
  models: [{ id: "example", name: "example", enabled: true }],
};
const statusPath = "/admin/providers/codex-oauth/status";
const signedIn = {
  connected: true,
  plan_usage_enabled: true,
  email: "tester@example.com",
  client_id: "registered",
};
const onSaved = vi.fn();

beforeEach(() => {
  vi.mocked(request).mockReset();
  onSaved.mockClear();
});

function openCard(provider?: ProviderRow, template = preset) {
  render(
    <App>
      <PresetProviderCard
        preset={template}
        providers={provider ? [provider] : []}
        onSaved={onSaved}
        isHover={false}
        onMouseEnter={vi.fn()}
        onMouseLeave={vi.fn()}
      />
    </App>,
  );
  fireEvent.click(screen.getByText(provider?.name ?? template.name));
}

it("keeps first-time ChatGPT setup on OAuth", async () => {
  vi.mocked(request).mockResolvedValue({ connected: false });
  openCard();
  expect(await screen.findByText("models.codexOAuthLogin")).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith(statusPath);
  expect(screen.queryByLabelText("API Key")).toBeNull();
});

it.each([true, false])(
  "offers reauthorization on legacy rows with api_key_set=%s",
  async (hasKey) => {
    vi.mocked(request).mockResolvedValue({
      connected: false,
      legacy_token_present: true,
    });
    openCard({
      ...row,
      api_key_set: hasKey,
      enabled: hasKey,
      base_url: "https://chatgpt.com/backend-api/codex",
    });
    expect(
      await screen.findByText("models.codexOAuthLegacyNotice"),
    ).toBeInTheDocument();
    expect(screen.getByText("models.codexOAuthLogin")).toBeInTheDocument();
    expect(screen.queryByLabelText("Base URL")).toBeNull();
    expect(screen.queryByLabelText("API Key")).toBeNull();
    expect(screen.queryByText("models.revokeAuthorization")).toBeNull();
    expect(screen.queryByText("models.codexSync")).toBeNull();
    expect(
      screen.getByRole("button", { name: "models.testConnection" }),
    ).toBeDisabled();
  },
);

it("unlocks model actions after an existing provider completes the OAuth callback", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  onTestFinished(() => open.mockRestore());
  vi.mocked(request)
    .mockResolvedValueOnce({ connected: false, legacy_token_present: true })
    .mockResolvedValueOnce({
      state_id: "flow",
      authorize_url: "https://example.test/authorize",
    })
    .mockResolvedValueOnce({ status: "ok" })
    .mockResolvedValueOnce(signedIn);
  openCard({ ...row, base_url: "https://chatgpt.com/backend-api/codex" });
  await screen.findByText("models.codexOAuthLegacyNotice");
  fireEvent.click(screen.getByText("models.codexOAuthLogin"));
  const callback = await screen.findByPlaceholderText(/auth\/callback/);
  expect(open).toHaveBeenCalledWith(
    "https://example.test/authorize",
    "_blank",
    "noopener,noreferrer",
  );
  const url = "http://127.0.0.1:1455/auth/callback?code=fake&state=flow";
  fireEvent.change(callback, { target: { value: url } });
  fireEvent.click(screen.getByText("models.codexOAuthCompleteManual"));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith(
    "/admin/providers/codex-oauth/callback",
    {
      method: "POST",
      body: JSON.stringify({ state_id: "flow", callback_url: url }),
    },
  );
  expect(screen.getByText("models.codexOAuthConnectedAs")).toBeInTheDocument();
  await waitFor(() => {
    expect(
      screen.getByText("models.codexSync").closest("button"),
    ).toBeEnabled();
    expect(
      screen.getByText("models.testConnection").closest("button"),
    ).toBeEnabled();
  });
});

it("keeps model actions locked when the account has not granted plan usage", async () => {
  vi.mocked(request).mockResolvedValue({
    ...signedIn,
    plan_usage_enabled: false,
  });
  openCard(row);
  expect(
    await screen.findByText("models.codexOAuthEnablePlanUsage"),
  ).toBeInTheDocument();
  expect(screen.queryByText("models.codexSync")).toBeNull();
});

it("uses the OAuth logout endpoint and lets the same account sign back in", async () => {
  vi.mocked(request)
    .mockResolvedValueOnce(signedIn)
    .mockResolvedValueOnce({ revocation_confirmed: true })
    .mockResolvedValueOnce({
      ...signedIn,
      connected: false,
      plan_usage_enabled: false,
    });
  openCard(row);
  expect(
    await screen.findByText("models.codexOAuthConnectedAs"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("models.codexOAuthUseAnotherAccount"),
  ).toBeInTheDocument();
  expect(screen.getByText("models.codexOAuthManageUsage")).toBeInTheDocument();
  fireEvent.click(screen.getByText("models.codexOAuthSignOut"));
  expect(
    await screen.findByText("models.codexOAuthContinueAccount"),
  ).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith("/admin/providers/codex-oauth", {
    method: "DELETE",
  });
  expect(onSaved).toHaveBeenCalledOnce();
  expect(screen.queryByText("models.codexSync")).toBeNull();
});

it("syncs without Save, updates the open drawer and keeps retired models out of later edits", async () => {
  vi.mocked(request)
    .mockResolvedValueOnce(signedIn)
    .mockResolvedValueOnce({
      ok: true,
      total: 1,
      enabled: 1,
      added: ["latest"],
      removed: ["example"],
      changed: true,
    })
    .mockResolvedValueOnce({});
  function Parent() {
    const [provider, setProvider] = useState({
      ...row,
      model: "example" as string | null,
    });
    return (
      <App>
        <PresetProviderCard
          preset={preset}
          providers={[provider]}
          isHover={false}
          onMouseEnter={vi.fn()}
          onMouseLeave={vi.fn()}
          onSaved={() => {
            onSaved();
            setProvider({
              ...row,
              model: null,
              models: [{ id: "latest", name: "Latest", enabled: true }],
            });
          }}
        />
      </App>
    );
  }
  render(<Parent />);
  fireEvent.click(screen.getByText(row.name));
  const sync = await screen.findByText("models.codexSync");
  fireEvent.change(screen.getByLabelText("models.noteLabel"), {
    target: { value: "keep draft" },
  });
  fireEvent.click(sync);
  expect(await screen.findByText("Latest")).toBeInTheDocument();
  expect(screen.queryByText("example")).toBeNull();
  expect(screen.queryByText("models.addModel")).toBeNull();
  expect(onSaved).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith(
    "/admin/providers/codex-oauth/sync-models",
    {
      method: "POST",
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "common.save" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
  expect(request).toHaveBeenCalledWith("/admin/providers/9", {
    method: "PATCH",
    body: JSON.stringify({ note: "keep draft" }),
  });
});

it("keeps the catalog and offers retry when sync fails", async () => {
  vi.mocked(request)
    .mockResolvedValueOnce(signedIn)
    .mockResolvedValueOnce({ ok: false, reason: "empty" });
  openCard(row);
  fireEvent.click(await screen.findByText("models.codexSync"));
  expect(await screen.findByText("models.codexSyncFailed")).toBeInTheDocument();
  expect(screen.getByText("models.codexSync").closest("button")).toBeEnabled();
  expect(screen.getByText("example")).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
});

it("leaves OpenAI API key providers alone", async () => {
  openCard(
    { ...row, name: "openai" },
    { ...preset, id: "openai", name: "OpenAI", auth_method: undefined },
  );
  expect(await screen.findByLabelText("API Key")).toBeInTheDocument();
  expect(screen.getByLabelText("Base URL")).toBeInTheDocument();
  expect(screen.queryByText("models.codexOAuthLogin")).toBeNull();
  expect(request).not.toHaveBeenCalledWith(statusPath);
});
