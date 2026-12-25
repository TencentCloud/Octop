export const YUANBAO_DEFAULT_API_DOMAIN = "https://bot.yuanbao.tencent.com";
export const YUANBAO_DEFAULT_WS_URL =
  "wss://bot-wss.yuanbao.tencent.com/wss/connection";

// QR State Machine
export type QrPhase =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "qq_ready"; qrcodeUrl: string; qrcodeToken: string }
  | {
      phase: "qq_success";
      appId: string;
      secret: string;
    }
  | { phase: "wecom_ready"; authUrl: string; scode: string }
  | { phase: "wecom_success"; botId: string; secret: string }
  | { phase: "weixin_ready"; qrcodeUrl: string; qrcodeToken: string }
  | {
      phase: "weixin_success";
      accountId: string;
      token: string;
      baseUrl: string;
    }
  | {
      phase: "dingtalk_ready";
      qrcodeUrl: string;
      userCode: string;
    }
  | { phase: "dingtalk_success"; channelId: string }
  | { phase: "feishu_creating"; message: string }
  | { phase: "feishu_qr"; qrUrl: string }
  | { phase: "feishu_progress"; message: string }
  | {
      phase: "feishu_done";
      appId: string;
      appSecret: string;
      openId?: string;
      botName?: string;
      manageUrl?: string;
    }
  | { phase: "yuanbao_creating"; message: string }
  | { phase: "yuanbao_scan"; scanCode: string; scanUrl?: string }
  | { phase: "yuanbao_progress"; message: string }
  | { phase: "yuanbao_done"; appKey: string; appSecret: string }
  | { phase: "error"; reason: string };
