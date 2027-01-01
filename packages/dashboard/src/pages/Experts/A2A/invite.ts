import type { Policy } from "@/api/modules/a2a";

export function inviteUrl(address: string, code: string) {
  const url = new URL(address);
  return url.origin + "/join-expert#octop-a2a=" + url.pathname + "." + code;
}

export function invitation(value: string) {
  try {
    const url = new URL(value.trim());
    const match = url.hash.match(
      /^#octop-a2a=(\/a2a\/[\w-]+\/[a-f0-9]{32})\.([\w-]{43})$/,
    );
    if (
      !match ||
      url.username ||
      url.password ||
      url.search ||
      url.pathname !== "/join-expert"
    )
      return;
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
    )
      return;
    return { url: url.origin + match[1], code: match[2] };
  } catch {
    return;
  }
}

export type Draft = {
  address?: string;
  label?: string;
  days?: number;
  mode?: Policy["mode"];
  instructions?: string;
};
export function collaborationDraft(text: string, agent: string) {
  const raw = text.trim();
  const url =
    raw.match(/https?:\/\/[^\s#]+#octop-a2a=[^\s，。！、）)]+/i)?.[0] ??
    raw.match(/https?:\/\/[^\s，。！、）)]+/i)?.[0];
  if (
    url &&
    (url.includes("#octop-a2a=") ||
      /(?:接入|添加|连接|导入).{0,15}(?:专家|链接|https?:)|(?:add|connect|import) .*(?:expert|https?:)/i.test(
        raw,
      ))
  ) {
    return {
      path: "/experts?tab=a2a&view=peers&action=add",
      draft: { address: url },
    };
  }
  if (
    !agent ||
    !/(?:分享|开放|授权|共享)(?:一下)?(?:这个|我的|当前)?(?:专家|团队)|(?:把|将).{0,12}(?:专家|团队).{0,8}(?:分享|开放|授权|共享)|share (?:this |my )?(?:expert|agent|team)/i.test(
      raw,
    )
  )
    return;
  if (/(?:取消|不要|停止|撤销|别再|do not|stop |revoke)/i.test(raw)) return;
  const label = raw
    .match(/(?:给|邀请|with\s+)([^，,。！？\n]{1,70})/i)?.[1]
    ?.trim();
  const days = /(?:(?<!\d)30|三十)\s*(?:天|days?)/i.test(raw)
    ? 30
    : /(?:七|(?<!\d)7)\s*(?:天|days?)|一周|week/i.test(raw)
      ? 7
      : /今天|一天|\b1\s*(?:天|day)|today/.test(raw)
        ? 1
        : undefined;
  const mode: Policy["mode"] | undefined = /仅对话|只聊天|chat only/i.test(raw)
    ? "chat"
    : /只允许|仅允许|仅限|只开放|only allow/i.test(raw)
      ? "skills"
      : undefined;
  return {
    path: "/experts?tab=a2a&view=publish&expert=" + encodeURIComponent(agent),
    draft: { label, days, mode, instructions: raw },
  };
}
