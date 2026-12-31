import { isPlainObject } from "es-toolkit";
import {
  DEFAULT_CHANNEL_DISPLAY_CONFIG,
  applyQqChannelSaveConfig,
  normalizeChannelFieldValue,
  type ChannelKey,
} from "@/constants/channels";
import type { ChannelFormValues } from "./ChannelDrawerFields";
import {
  YUANBAO_DEFAULT_API_DOMAIN,
  YUANBAO_DEFAULT_WS_URL,
  type QrPhase,
} from "./channelQrShared";

/** QR auto-save keys (module-wide) so Strict Mode remounts don't double-submit. */
const QR_AUTOSAVE_TTL_MS = 10 * 60 * 1000;
const qrAutoSavedAt = new Map<string, number>();

export function hasRecentQrAutoSave(key: string): boolean {
  const at = qrAutoSavedAt.get(key);
  if (at == null) return false;
  if (Date.now() - at > QR_AUTOSAVE_TTL_MS) {
    qrAutoSavedAt.delete(key);
    return false;
  }
  return true;
}

export function markQrAutoSave(key: string): void {
  qrAutoSavedAt.set(key, Date.now());
  if (qrAutoSavedAt.size <= 64) return;
  const cutoff = Date.now() - QR_AUTOSAVE_TTL_MS;
  for (const [k, t] of qrAutoSavedAt) {
    if (t < cutoff) qrAutoSavedAt.delete(k);
  }
}

export function clearQrAutoSave(key: string): void {
  qrAutoSavedAt.delete(key);
}

export function buildQrAutoSavePayload(
  s: QrPhase,
  mergeDisplayConfig: (
    config: Record<string, unknown>,
  ) => Record<string, unknown>,
  getQqGroupContextConfig: () => unknown,
): {
  dedupeKey: string;
  payload: {
    kind: ChannelKey;
    name: string;
    config: Record<string, unknown>;
  };
} | null {
  if (s.phase === "wecom_success") {
    return {
      dedupeKey: `wecom:${s.botId}:${s.secret}`,
      payload: {
        kind: "wecom",
        name: "wecom",
        config: mergeDisplayConfig({ bot_id: s.botId, secret: s.secret }),
      },
    };
  }
  if (s.phase === "qq_success") {
    return {
      dedupeKey: `qq:${s.appId}:${s.secret}`,
      payload: {
        kind: "qq",
        name: "qq",
        config: mergeDisplayConfig({
          app_id: s.appId,
          secret: s.secret,
          group_context: getQqGroupContextConfig(),
        }),
      },
    };
  }
  if (s.phase === "weixin_success") {
    return {
      dedupeKey: `weixin:${s.accountId}:${s.token}`,
      payload: {
        kind: "weixin",
        name: "weixin",
        config: mergeDisplayConfig({
          accounts: [
            {
              account_id: s.accountId || "weixin",
              token: s.token,
              base_url: s.baseUrl || "https://ilinkai.weixin.qq.com",
              bot_uin: s.accountId || "",
            },
          ],
          bot_uin: s.accountId || "",
          token: s.token,
          base_url: s.baseUrl || "https://ilinkai.weixin.qq.com",
        }),
      },
    };
  }
  if (s.phase === "feishu_done") {
    return {
      dedupeKey: `feishu:${s.appId}:${s.appSecret}`,
      payload: {
        kind: "feishu",
        name: "feishu",
        config: mergeDisplayConfig({
          app_id: s.appId,
          app_secret: s.appSecret,
          ...(s.openId ? { open_id: s.openId } : {}),
        }),
      },
    };
  }
  if (s.phase === "yuanbao_done") {
    return {
      dedupeKey: `yuanbao:${s.appKey}:${s.appSecret}`,
      payload: {
        kind: "yuanbao",
        name: "yuanbao",
        config: mergeDisplayConfig({
          app_key: s.appKey,
          app_secret: s.appSecret,
          api_domain: YUANBAO_DEFAULT_API_DOMAIN,
          ws_url: YUANBAO_DEFAULT_WS_URL,
        }),
      },
    };
  }
  return null;
}

export function buildChannelConfigFromForm(
  values: ChannelFormValues,
  hasSchema: boolean,
): Record<string, unknown> | null {
  const {
    kind,
    __raw_config,
    response_mode,
    show_thinking,
    show_tool_hints,
    ...rest
  } = values;
  let config: Record<string, unknown> = {
    response_mode:
      response_mode ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.response_mode,
    show_thinking:
      show_thinking ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_thinking,
    show_tool_hints:
      show_tool_hints ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_tool_hints,
  };
  if (hasSchema) {
    for (const [k, v] of Object.entries(rest)) {
      if (
        k === "name" ||
        k === "enabled" ||
        k === "c2c_streaming" ||
        v === undefined ||
        v === null ||
        v === ""
      ) {
        continue;
      }
      config[k] = normalizeChannelFieldValue(k, v);
    }
  } else if (__raw_config !== undefined) {
    const trimmed = __raw_config.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed);
        if (isPlainObject(parsed)) {
          config = parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  config = {
    ...config,
    response_mode:
      response_mode ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.response_mode,
    show_thinking:
      show_thinking ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_thinking,
    show_tool_hints:
      show_tool_hints ?? DEFAULT_CHANNEL_DISPLAY_CONFIG.show_tool_hints,
  };
  applyQqChannelSaveConfig(config, kind);
  return config;
}
