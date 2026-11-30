/**
 * ChannelsPanel.test.tsx — manual create-flow default enablement.
 *
 * Regression test for the "channel born disabled" bug: the create drawer's
 * enable switch used to default OFF while the server-side create always
 * writes enabled=1. Saving then fired a follow-up PATCH {enabled: false},
 * producing a born-disabled row (created_at == updated_at) with no warning —
 * the bot looked "muted" from then on.
 *
 * Contract under test:
 *   - create drawer opens with the enable switch ON
 *   - saving a new channel sends exactly one POST (no PATCH churn)
 */

import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../../api/request", () => ({
  request: vi.fn(),
}));

import { request } from "../../../api/request";
import ChannelsPanel from "./ChannelsPanel";

const api = vi.mocked(request, true);

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  // GET list -> empty; POST create -> server-echoed row with enabled=1
  api.mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      return { id: "c1", kind: "telegram", name: "telegram", enabled: true };
    }
    return [];
  });
});

describe("<ChannelsPanel /> create-flow default", () => {
  it.each([undefined, false, true])(
    "preserves plugin switch values and defaults (%s)",
    async (saved) => {
      const row = { id: "a1", kind: "acme", name: "acme", enabled: true };
      api.mockImplementation(async (url, init) => {
        if (url.endsWith("/plugin-kinds"))
          return [
            {
              kind: "acme",
              label: "Acme",
              icon: "",
              intro_url: "https://example.com/plugin-config",
              plugin_id: "acme-plugin",
              description: "Acme description",
              fields: [
                {
                  name: "stream",
                  label: "Stream",
                  type: "switch",
                  defaultValue: false,
                  legacyDefaultValue: true,
                  helpKey: "Stream help",
                },
              ],
            },
          ];
        if (init?.method === "PATCH") return row;
        if (url.endsWith("/a1"))
          return {
            ...row,
            config: saved === undefined ? {} : { stream: saved },
          };
        return [row];
      });
      render(<ChannelsPanel agentId="ag1" />);
      await userEvent.click(await screen.findByText("Acme"));
      expect(screen.queryByText("Stream help")).not.toBeInTheDocument();
      await userEvent.hover(
        await screen.findByRole("img", { name: "Stream: ?" }),
      );
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "Stream help",
      );
      expect(screen.getAllByText("Acme description")).toHaveLength(2);
      expect(
        screen.getByRole("link", { name: /channels.viewPluginConfig/ }),
      ).toHaveAttribute("href", "https://example.com/plugin-config");
      expect(
        screen.queryByRole("link", { name: /channels.getCredentials/ }),
      ).not.toBeInTheDocument();
      expect(await screen.findByLabelText("Stream")).toHaveAttribute(
        "aria-checked",
        String(saved ?? true),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "common.save" }),
      );
      await waitFor(() => {
        const patch = api.mock.calls.find(
          ([, init]) => init?.method === "PATCH",
        );
        expect(patch).toBeDefined();
        expect(JSON.parse(String(patch![1]!.body)).config.stream).toBe(
          saved ?? true,
        );
      });
    },
  );

  it("uses plugin defaults when creating a channel", async () => {
    api.mockImplementation(async (url, init) => {
      if (url.endsWith("/plugin-kinds"))
        return [
          {
            kind: "acme",
            label: "Acme",
            icon: "",
            intro_url: "",
            plugin_id: "acme-plugin",
            fields: [
              {
                name: "stream",
                label: "Stream",
                type: "switch",
                defaultValue: false,
                legacyDefaultValue: true,
              },
              { name: "limit", label: "Limit", type: "text", defaultValue: 0 },
            ],
          },
        ];
      if (init?.method === "POST")
        return { id: "a1", kind: "acme", name: "acme", enabled: true };
      return [];
    });
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click((await screen.findAllByText("Acme"))[0]);
    expect(await screen.findByLabelText("Stream")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(await screen.findByLabelText("Limit")).toHaveValue("0");
  });
  it("defaults Discord to all channels and saves without channel IDs", async () => {
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click(
      await screen.findByRole("button", { name: /channels\.showMoreChannels/ }),
    );
    await userEvent.click(
      (await screen.findAllByText("channels.label_discord"))[0],
    );
    expect(
      await screen.findByLabelText("channels.discordAllowAllChannels"),
    ).toBeChecked();
    expect(
      screen.getByLabelText("channels.discordAllowedChannels"),
    ).toBeDisabled();
    expect(screen.getByLabelText("channels.discordAllowedUsers")).toBeEnabled();
    await userEvent.type(
      screen.getByLabelText(/Bot Token/i),
      "fake-discord-token",
    );
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => {
      const post = api.mock.calls.find(([, init]) => init?.method === "POST");
      expect(post).toBeDefined();
      expect(JSON.parse(String(post![1]!.body)).config).toMatchObject({
        bot_token: "fake-discord-token",
        allow_all_channels: true,
      });
    });
  });

  it.each([undefined, true, false])(
    "loads and saves Discord all-channels setting %s without losing boolean false",
    async (allowAll) => {
      const row = { id: "d1", kind: "discord", name: "discord", enabled: true };
      api.mockImplementation(async (url, init) => {
        if (init?.method === "PATCH") return row;
        if (url.endsWith("/d1"))
          return {
            ...row,
            config: {
              bot_token: "fake",
              ...(allowAll === undefined
                ? {}
                : { allow_all_channels: allowAll }),
              allowed_channel_ids: ["1234567890123456789"],
            },
          };
        return [row];
      });
      render(<ChannelsPanel agentId="ag1" />);
      await userEvent.click(
        (await screen.findAllByText("channels.label_discord"))[0],
      );
      const toggle = await screen.findByLabelText(
        "channels.discordAllowAllChannels",
      );
      expect(toggle.getAttribute("aria-checked")).toBe(
        String(allowAll ?? true),
      );
      const ids = screen.getByLabelText("channels.discordAllowedChannels");
      expect(ids).toHaveValue("1234567890123456789");
      if (allowAll === false) expect(ids).toBeEnabled();
      else expect(ids).toBeDisabled();
      await userEvent.click(
        screen.getByRole("button", { name: "common.save" }),
      );
      await waitFor(() => {
        const patch = api.mock.calls.find(
          ([, init]) => init?.method === "PATCH",
        );
        expect(patch).toBeDefined();
        expect(JSON.parse(String(patch![1]!.body)).config).toMatchObject({
          allow_all_channels: allowAll ?? true,
          allowed_channel_ids: ["1234567890123456789"],
        });
      });
    },
  );

  it("opens Discord and saves the token with exact channel/user IDs", async () => {
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click(
      await screen.findByRole("button", { name: /channels\.showMoreChannels/ }),
    );
    await userEvent.click(
      (await screen.findAllByText("channels.label_discord"))[0],
    );
    expect(
      await screen.findByText("channels.discordSetupHelp"),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByLabelText("channels.discordAllowAllChannels"),
    );
    expect(
      screen.getByLabelText("channels.discordAllowedChannels"),
    ).toBeEnabled();
    await userEvent.type(
      await screen.findByLabelText(/Bot Token/i),
      "fake-discord-token",
    );
    await userEvent.type(
      screen.getByLabelText("channels.discordAllowedChannels"),
      "1234567890123456789,2345678901234567890",
    );
    await userEvent.type(
      screen.getByLabelText("channels.discordAllowedUsers"),
      "3456789012345678901",
    );
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => {
      const post = api.mock.calls.find(([, init]) => init?.method === "POST");
      expect(post).toBeDefined();
      expect(JSON.parse(String(post![1]!.body))).toMatchObject({
        kind: "discord",
        config: {
          bot_token: "fake-discord-token",
          allow_all_channels: false,
          allowed_channel_ids: ["1234567890123456789", "2345678901234567890"],
          allowed_user_ids: ["3456789012345678901"],
        },
      });
    });
  });

  it("renders QQ credentials before the group chat policy", async () => {
    const row = {
      id: "qq-channel-1",
      kind: "qq",
      name: "qq",
      enabled: true,
    };
    api.mockImplementation(async (url) => {
      if (url.endsWith("/qq-channel-1")) {
        return {
          ...row,
          config: { app_id: "1905353226", secret: "test-secret" },
        };
      }
      return [row];
    });

    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click((await screen.findAllByText("channels.label_qq"))[0]);

    const channelType = await screen.findByText("channels.channelType");
    const channelId = screen.getByText("Channel ID");
    const appId = screen.getByText("App ID");
    const appSecret = screen.getByText("App Secret");
    const displaySettings = screen.getByText("channels.channelSettings");
    const groupPolicy = screen.getByText("channels.qqGroupPolicyTitle");
    const expectBefore = (first: Element, second: Element) => {
      expect(
        first.compareDocumentPosition(second) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    };

    expectBefore(channelType, channelId);
    expectBefore(channelId, appId);
    expectBefore(appId, appSecret);
    expectBefore(appSecret, displaySettings);
    expectBefore(displaySettings, groupPolicy);
  });

  async function openQqEditDrawer(groupContext?: Record<string, unknown>) {
    const row = { id: "qq-policy", kind: "qq", name: "qq", enabled: true };
    api.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") return row;
      if (url.endsWith("/qq-policy")) {
        return {
          ...row,
          config: {
            app_id: "offline-app",
            secret: "offline-secret",
            group_context: groupContext,
          },
        };
      }
      return [row];
    });
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click((await screen.findAllByText("channels.label_qq"))[0]);
  }

  it.each([undefined, true, false])(
    "round-trips QQ command protection %s and the owner allowlist",
    async (ownerOnly) => {
      await openQqEditDrawer({
        enabled: true,
        owner_ids: ["owner-1"],
        ...(ownerOnly === undefined ? {} : { owner_commands_only: ownerOnly }),
      });
      const toggle = await screen.findByLabelText(
        "channels.qqGroupOwnerCommandsOnly",
      );
      await waitFor(() => {
        expect(toggle.getAttribute("aria-checked")).toBe(
          String(ownerOnly ?? true),
        );
        expect(screen.getByText("owner-1")).toBeInTheDocument();
      });
      const owners = screen.getByRole("combobox", {
        name: "channels.qqGroupOwnerIds",
      });
      if (ownerOnly === false) expect(owners).toBeDisabled();
      else expect(owners).toBeEnabled();
      await userEvent.click(
        screen.getByRole("button", { name: "common.save" }),
      );
      await waitFor(() => {
        const patch = api.mock.calls.find(
          ([, init]) => init?.method === "PATCH",
        );
        expect(patch).toBeDefined();
        expect(
          JSON.parse(String(patch![1]!.body)).config.group_context,
        ).toMatchObject({
          enabled: true,
          owner_commands_only: ownerOnly ?? true,
          owner_ids: ["owner-1"],
        });
      });
    },
  );

  it("keeps the shared allowlist enabled when only tool protection is on", async () => {
    await openQqEditDrawer({
      enabled: true,
      owner_commands_only: false,
      owner_tools_only: true,
      owner_ids: ["owner-1"],
    });
    const owners = await screen.findByRole("combobox", {
      name: "channels.qqGroupOwnerIds",
    });
    expect(owners).toBeEnabled();
    await userEvent.click(
      screen.getByLabelText("channels.qqGroupOwnerToolsOnly"),
    );
    expect(owners).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => {
      const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(
        JSON.parse(String(patch![1]!.body)).config.group_context,
      ).toMatchObject({
        owner_commands_only: false,
        owner_tools_only: false,
        owner_ids: ["owner-1"],
      });
    });
  });

  it("enables tool protection for new QQ channels", async () => {
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click((await screen.findAllByText("channels.label_qq"))[0]);
    expect(
      await screen.findByLabelText("channels.qqGroupOwnerToolsOnly"),
    ).toBeChecked();
  });

  it("hides QQ command controls while group context is off", async () => {
    await openQqEditDrawer({ enabled: false, owner_ids: ["stored-owner"] });
    expect(
      screen.queryByLabelText("channels.qqGroupOwnerCommandsOnly"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("channels.qqGroupOwnerToolsOnly"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "channels.qqGroupOwnerIds" }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByLabelText("channels.qqGroupContextEnabled"),
    );
    const toggle = await screen.findByLabelText(
      "channels.qqGroupOwnerCommandsOnly",
    );
    expect(toggle).toBeChecked();
    expect(await screen.findByText("stored-owner")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => {
      const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patch).toBeDefined();
      expect(
        JSON.parse(String(patch![1]!.body)).config.group_context,
      ).toMatchObject({
        enabled: true,
        owner_commands_only: true,
        owner_ids: ["stored-owner"],
      });
    });
  });

  it("edits a CLI-created QQ channel whose secret is stored as client_secret", async () => {
    const row = {
      id: "qq-channel-2",
      kind: "qq",
      name: "qq",
      enabled: true,
    };
    api.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") return row;
      if (url.endsWith("/qq-channel-2")) {
        return {
          ...row,
          config: { app_id: "1905353226" },
          secrets_set: ["client_secret"],
        };
      }
      return [row];
    });

    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click((await screen.findAllByText("channels.label_qq"))[0]);

    const appSecret = await screen.findByLabelText(/App Secret/i);
    expect(appSecret).toHaveAttribute("placeholder", "common.unchanged");
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patch).toBeDefined();
      const config = JSON.parse(String(patch![1]!.body)).config;
      expect(config).toMatchObject({ app_id: "1905353226" });
      expect(config).not.toHaveProperty("secret");
      expect(config).not.toHaveProperty("client_secret");
    });
  });

  async function openTelegramCreateDrawer() {
    render(<ChannelsPanel agentId="ag1" />);
    // Telegram is collapsed behind "更多通道" until expanded.
    await userEvent.click(
      await screen.findByRole("button", {
        name: /channels\.showMoreChannels/,
      }),
    );
    // telegram has no quick-config path -> clicking its card opens the
    // manual create drawer directly.
    const card = (await screen.findAllByText("channels.label_telegram"))[0];
    await userEvent.click(card);
  }

  it("opens the create drawer with the enable switch ON", async () => {
    await openTelegramCreateDrawer();

    // the drawer's "Enable channel" switch (Form.Item wires label<->control)
    const sw = await screen.findByLabelText("channels.enableChannel");
    expect(sw.getAttribute("aria-checked")).toBe("true");
  });

  it("saves a new channel with a single POST and no follow-up PATCH", async () => {
    await openTelegramCreateDrawer();

    await userEvent.type(
      await screen.findByLabelText(/Bot Token/i),
      "123456:ABC-token",
    );
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      const post = api.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === "POST",
      );
      expect(post).toBeDefined();
    });

    // server echoes the created row, enabled=1 == requested true ->
    // the "align enablement" PATCH must NOT fire
    const patch = api.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
    );
    expect(patch).toBeUndefined();

    const [, init] = api.mock.calls.find(
      ([, i]) => (i as RequestInit | undefined)?.method === "POST",
    ) as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      kind: "telegram",
      name: "telegram",
      config: expect.objectContaining({
        bot_token: "123456:ABC-token",
        group_activation: "always",
        topic_isolation: false,
        edited_messages: false,
        streaming_mode: "off",
        allow_unaddressed_commands: true,
        reply_to_message: true,
        status_reactions: false,
        disable_notification: false,
        protect_content: false,
        link_preview: true,
        command_menu: false,
        albums: false,
        audio_as_voice: false,
      }),
    });
  });

  it("saves Telegram allowed user IDs as a deduplicated list", async () => {
    await openTelegramCreateDrawer();
    expect(
      screen.getByText("channels.telegramAllowedUsersHelp"),
    ).toBeInTheDocument();

    await userEvent.type(
      await screen.findByLabelText(/Bot Token/i),
      "123456:ABC-token",
    );
    await userEvent.type(
      screen.getByLabelText("channels.telegramAllowedUsers"),
      "123456789, 111222333\n123456789",
    );
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      const post = api.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === "POST",
      );
      expect(post).toBeDefined();
      expect(JSON.parse(String(post![1]!.body))).toMatchObject({
        kind: "telegram",
        config: {
          bot_token: "123456:ABC-token",
          allowed_user_ids: ["123456789", "111222333"],
        },
      });
    });
  });

  it("round-trips Telegram group policy and clears a modelled field", async () => {
    const row = { id: "t1", kind: "telegram", name: "telegram", enabled: true };
    api.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") return row;
      if (url.endsWith("/t1"))
        return {
          ...row,
          config: {
            bot_token: "123456:ABC",
            group_activation: "mention",
            allowed_chat_ids: ["-1001234567890"],
            allow_unaddressed_commands: false,
            http_proxy: "http://proxy.example:1",
          },
        };
      return [row];
    });
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click(
      await screen.findByRole("button", {
        name: /channels\.showMoreChannels/,
      }),
    );
    await userEvent.click(
      (await screen.findAllByText("channels.label_telegram"))[0],
    );
    expect(
      await screen.findByLabelText("channels.telegram_group_activation"),
    ).toBeInTheDocument();
    expect(
      screen
        .getByLabelText("channels.telegram_allow_unaddressed_commands")
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      screen.getByLabelText("channels.telegram_allowed_chat_ids"),
    ).toHaveValue(
      "-1001234567890",
    );
    await userEvent.clear(screen.getByLabelText("HTTP Proxy"));
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => {
      const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patch).toBeDefined();
      const config = JSON.parse(String(patch![1]!.body)).config;
      expect(config).toMatchObject({
        group_activation: "mention",
        allowed_chat_ids: ["-1001234567890"],
        allow_unaddressed_commands: false,
      });
      expect(config).not.toHaveProperty("http_proxy");
    });
  });
  it("still honors a deliberate opt-out: unchecking fires the alignment PATCH", async () => {
    await openTelegramCreateDrawer();

    await userEvent.type(
      await screen.findByLabelText(/Bot Token/i),
      "123456:ABC-token",
    );
    // user explicitly turns the switch off before saving
    await userEvent.click(screen.getByLabelText("channels.enableChannel"));
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      const patch = api.mock.calls.find(
        ([, init]) => (init as RequestInit | undefined)?.method === "PATCH",
      );
      expect(patch).toBeDefined();
      expect(String((patch![1] as RequestInit).body)).toBe(
        JSON.stringify({ enabled: false }),
      );
    });
  });
});

it.each([undefined, false, true])(
  "preserves Telegram legacy activation and boolean %s on edit",
  async (enabled) => {
    const row = { id: "t1", kind: "telegram", name: "telegram", enabled: true };
    api.mockImplementation(async (url, init) => {
      if (init?.method === "PATCH") return row;
      if (url.endsWith("/t1"))
        return {
          ...row,
          config: {
            bot_token: "fake",
            allowed_chat_ids: ["-100123"],
            allowed_user_ids: ["42"],
            ...(enabled === undefined
              ? {}
              : { topic_isolation: enabled, edited_messages: enabled }),
          },
        };
      return [row];
    });
    render(<ChannelsPanel agentId="ag1" />);
    await userEvent.click(
      (await screen.findAllByText("channels.label_telegram"))[0],
    );
    expect(
      await screen.findByLabelText("channels.telegram_topic_isolation"),
    ).toHaveAttribute("aria-checked", String(enabled ?? false));
    expect(
      screen.getByLabelText("channels.telegram_allowed_chat_ids"),
    ).toHaveValue("-100123");
    await userEvent.click(screen.getByRole("button", { name: "common.save" }));
    await waitFor(() => {
      const patch = api.mock.calls.find(([, init]) => init?.method === "PATCH");
      expect(patch).toBeDefined();
      expect(JSON.parse(String(patch![1]!.body)).config).toMatchObject({
        group_activation: "always",
        topic_isolation: enabled ?? false,
        edited_messages: enabled ?? false,
        allowed_chat_ids: ["-100123"],
        allowed_user_ids: ["42"],
      });
    });
  },
);
