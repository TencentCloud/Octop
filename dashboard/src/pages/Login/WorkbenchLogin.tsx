/** 飞书和钉钉工作台入口。仅在对应内置浏览器中加载固定版本的官方 SDK。 */
import { useEffect } from "react";
import { authApi } from "../../api/modules/auth";
import BrandLoading from "../../components/BrandLoading";

/** 路由指定平台，不接受外部传入的脚本地址。 */
type Kind = "feishu" | "dingtalk";
/** 两个平台都只需要一次性授权码。 */
type Callbacks = {
  success: (result: { code?: string }) => void;
  fail: () => void;
};
/** 工作台授权所需的最小客户端接口。 */
type Client = Window & {
  h5sdk?: { ready: (callback: () => void) => void };
  tt?: {
    requestAccess?: (
      options: Callbacks & { appID: string; scopeList: string[] },
    ) => void;
    requestAuthCode?: (options: Callbacks & { appId: string }) => void;
  };
  dd?: {
    ready: (callback: () => void) => void;
    requestAuthCode: (
      options: Callbacks & { clientId: string; corpId: string },
    ) => void;
  };
};

/** 校验 CDN 内容完整性，加载失败时回到正常登录。 */
const SDK = {
  feishu: {
    url: "https://lf1-cdn-tos.bytegoofy.com/goofy/lark/op/h5-js-sdk-1.5.38.js",
    integrity:
      "sha384-fD//Zs5P3M20g64QVE5YNBlSfml8FlYFP/ldACpta4EPuY4jnQ7GrDnaayaey2A0",
  },
  dingtalk: {
    url: "https://g.alicdn.com/dingding/dingtalk-jsapi/3.2.9/dingtalk.open.js",
    integrity:
      "sha384-XjiH2Ot8CzSAVT4P5YPH4aM+aewyLaotRABETRFZRd2KafiF+6Jmuf+y6L+Y/EcH",
  },
};

/** 仅加载当前平台的 SDK。 */
function loadSdk(kind: Kind): Promise<void> {
  const client = window as Client;
  if (kind === "feishu" ? client.h5sdk : client.dd?.requestAuthCode)
    return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SDK[kind].url;
    script.integrity = SDK[kind].integrity;
    script.crossOrigin = "anonymous";
    script.referrerPolicy = "no-referrer";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("SDK unavailable"));
    document.head.appendChild(script);
  });
}

/** 仅请求基础身份。钉钉的企业标识由工作台替换，最终身份以服务端换码结果为准。 */
export async function requestWorkbenchCode(
  kind: Kind,
  clientId: string,
  corpId: string,
): Promise<string> {
  if (kind === "dingtalk" && !/^[a-zA-Z0-9_-]{1,128}$/.test(corpId))
    throw new Error("Missing CorpId");
  await loadSdk(kind);
  const client = window as Client;
  return new Promise((resolve, reject) => {
    const callbacks: Callbacks = {
      success: ({ code }) =>
        code ? resolve(code) : reject(new Error("Missing code")),
      fail: () => reject(new Error("Authorization failed")),
    };
    if (kind === "dingtalk") {
      const dd = client.dd;
      if (!dd?.requestAuthCode) return callbacks.fail();
      dd.ready(() => dd.requestAuthCode({ clientId, corpId, ...callbacks }));
    } else {
      if (!client.h5sdk) return callbacks.fail();
      client.h5sdk.ready(() => {
        const tt = client.tt;
        if (tt?.requestAccess)
          tt.requestAccess({ appID: clientId, scopeList: [], ...callbacks });
        else if (tt?.requestAuthCode)
          tt.requestAuthCode({ appId: clientId, ...callbacks });
        else callbacks.fail();
      });
    }
  });
}

/** 自动授权失败或超时只返回登录页一次，防止反复跳转。 */
export default function WorkbenchLogin({ kind }: { kind: Kind }) {
  useEffect(() => {
    let active = true;
    /** 只允许当前仍挂载的页面跳转。 */
    const finish = (path: string) => {
      if (!active) return;
      active = false;
      window.location.replace(path);
    };
    const fail = () => finish("/login?oidc_error=generic");
    const timer = window.setTimeout(fail, 30000);
    /** 延迟到下一轮事件循环，避免开发模式重复挂载时发起两次授权。 */
    const start = window.setTimeout(async () => {
      if (
        !(kind === "feishu" ? /Lark|Feishu/i : /DingTalk/i).test(
          navigator.userAgent,
        )
      )
        return finish("/login");
      try {
        const { client_id, state } = await authApi.startWorkbench(kind);
        if (!active) return;
        const corpId =
          new URLSearchParams(window.location.search).get("corpid") ?? "";
        const code = await requestWorkbenchCode(kind, client_id, corpId);
        if (!active) return;
        const { redirect } = await authApi.completeWorkbench(state, code);
        const url = new URL(redirect, window.location.origin);
        if (
          url.origin !== window.location.origin ||
          !["/login", "/login/oidc/complete"].includes(url.pathname)
        )
          return fail();
        finish(url.href);
      } catch {
        fail();
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(start);
      window.clearTimeout(timer);
    };
  }, [kind]);
  return <BrandLoading viewport />;
}
