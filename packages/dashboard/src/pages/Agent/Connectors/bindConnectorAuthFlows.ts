import { message } from "@/utils/message";
import { apiErrorMessage } from "../../../utils/apiError";
import { clearFormDraft, saveFormDraft } from "../../../utils/formDraft";
import { connectorsApi, type FeishuUserAuthStartResult } from "../../../api/modules/connectors";
import { extractHttpUrl, isGuidedConnector } from "./guidedConnectorUtils";
import { isAuthPopupBlocked, navigateAuthWindow, tryOpenAuthPopup } from "./openAuthWindow";
import {
  BROWSER_LOGIN_KINDS,
  visibilityFields,
} from "./connectorConfigModel";
export function bindConnectorAuthFlows<M extends Record<string, any>>(ctx: M) {
  const {
    entry,
    form,
    instance,
    onClose,
    onSaved,
    t,
    authorizing,
    setAuthorizing,
    detectingLocalWeKnora,
    setDetectingLocalWeKnora,
    feishuUserAuth,
    setFeishuUserAuth,
    feishuUserAuthBusy,
    setFeishuUserAuthBusy,
    setFeishuUserReady,
    setFeishuAuthNeedsReauth,
    connectorVisibility,
    connectorGroupIds,
    browserLoginPhase,
    setBrowserLoginPhase,
    setBrowserLoginUrl,
    setBrowserLoginUserCode,
    setBrowserLoginError,
    browserLoginTokenRef,
    browserLoginExtraRef,
    hasStoredCredentials,
    draftScope,
    openUrl,
  } = ctx;
  const openAuthPopupPlaceholder = (): Window | null => {
    const popup = tryOpenAuthPopup(
      "about:blank",
      "octop-connector-auth",
      "width=720,height=800",
    );
    if (popup) {
      try {
        popup.document.title = "Feishu Auth";
        popup.document.body.innerHTML =
          '<p style="font:14px/1.5 system-ui;padding:24px;color:#666">Loading…</p>';
      } catch {
        // Cross-origin / closed — ignore.
      }
    }
    return popup;
  };
  const handleFeishuUserAuthStart = async () => {
    if (!entry || entry.kind !== "feishu-cli" || feishuUserAuthBusy) return;
    const popup = openAuthPopupPlaceholder();
    setFeishuUserAuthBusy(true);
    try {
      let started: FeishuUserAuthStartResult;
      if (instance?.instance_id && hasStoredCredentials) {
        started = await connectorsApi.feishuUserAuthStartInstance(
          instance.instance_id,
        );
      } else {
        try {
          await form.validateFields(["app_id", "app_secret"]);
        } catch {
          popup?.close();
          message.warning(
            t(
              "connectors.feishuUserAuthNeedApp",
              "请先填写 App ID 与 App Secret",
            ),
          );
          return;
        }
        const values = form.getFieldsValue();
        const app_id = String(values.app_id ?? "").trim();
        const app_secret = String(values.app_secret ?? "").trim();
        if (!app_id || !app_secret) {
          popup?.close();
          message.warning(
            t(
              "connectors.feishuUserAuthNeedApp",
              "请先填写 App ID 与 App Secret",
            ),
          );
          return;
        }
        started = await connectorsApi.feishuUserAuthStart({
          app_id,
          app_secret,
          cli_config_key:
            String(values.cli_config_key ?? "").trim() || undefined,
        });
      }
      form.setFieldsValue({ cli_config_key: started.cli_config_key });
      setFeishuUserAuth(started);
      setFeishuUserReady(false);
      navigateAuthWindow(popup, started.verification_url);
      message.success(
        t(
          "connectors.feishuUserAuthStarted",
          "已打开授权页，完成后点「我已授权」",
        ),
      );
    } catch (e) {
      popup?.close();
      console.error(e);
      message.error(
        apiErrorMessage(e, t("connectors.feishuUserAuthFailed", "授权失败"), t),
      );
    } finally {
      setFeishuUserAuthBusy(false);
    }
  };

  const handleFeishuUserAuthComplete = async () => {
    if (!entry || entry.kind !== "feishu-cli" || !feishuUserAuth) return;
    setFeishuUserAuthBusy(true);
    try {
      let done;
      if (instance?.instance_id && hasStoredCredentials) {
        done = await connectorsApi.feishuUserAuthCompleteInstance(
          instance.instance_id,
          {
            device_code: feishuUserAuth.device_code,
            cli_config_key: feishuUserAuth.cli_config_key,
          },
        );
      } else {
        const values = form.getFieldsValue();
        const app_id = String(values.app_id ?? "").trim();
        const app_secret = String(values.app_secret ?? "").trim();
        const cli_config_key = String(
          values.cli_config_key ?? feishuUserAuth.cli_config_key ?? "",
        ).trim();
        if (!app_id || !app_secret || !cli_config_key) {
          message.warning(
            t(
              "connectors.feishuUserAuthNeedApp",
              "请先填写 App ID 与 App Secret",
            ),
          );
          return;
        }
        done = await connectorsApi.feishuUserAuthComplete({
          app_id,
          app_secret,
          device_code: feishuUserAuth.device_code,
          cli_config_key,
        });
      }
      form.setFieldsValue({
        default_as: "user",
        cli_config_key: done.cli_config_key,
      });
      setFeishuUserReady(true);
      setFeishuAuthNeedsReauth(false);
      setFeishuUserAuth(null);
      const persisted = Boolean(instance?.instance_id) && hasStoredCredentials;
      if (done.warning || done.search_docs_scope === false) {
        message.warning(
          done.warning ||
            t(
              "connectors.feishuUserAuthWarning",
              "已登录，但文档搜索权限可能未开通，请检查开放平台权限后重新授权",
            ),
        );
      } else {
        message.success(
          persisted
            ? t("connectors.feishuUserAuthSuccessSaved", "授权完成")
            : t("connectors.feishuUserAuthSuccess", "授权完成，请保存连接器"),
        );
      }
    } catch (e) {
      console.error(e);
      message.error(
        apiErrorMessage(e, t("connectors.feishuUserAuthFailed", "授权失败"), t),
      );
    } finally {
      setFeishuUserAuthBusy(false);
    }
  };

  const extractPastedCredential = (text: string): string => {
    const trimmed = text.trim();
    try {
      const url = new URL(trimmed);
      const fromQuery =
        url.searchParams.get("code") ??
        url.searchParams.get("access_token") ??
        url.searchParams.get("token");
      if (fromQuery) return fromQuery;
    } catch {
      // not a full URL
    }
    const match = trimmed.match(/access_token=([^&\s#]+)/i);
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1]);
      } catch {
        return match[1];
      }
    }
    const mcpMatch = trimmed.match(/mcp_token=([^\s;,&"']+)/i);
    if (mcpMatch?.[1]) {
      return mcpMatch[1];
    }
    return trimmed;
  };

  const cancelBrowserLogin = () => {
    browserLoginTokenRef.current += 1;
    browserLoginExtraRef.current = null;
    setBrowserLoginPhase("idle");
    setBrowserLoginUrl(null);
    setBrowserLoginUserCode(null);
    setBrowserLoginError(null);
  };

  const handleStartBrowserLogin = async () => {
    if (!entry || !BROWSER_LOGIN_KINDS.has(entry.kind)) return;
    if (browserLoginPhase === "starting") return;
    const popup = tryOpenAuthPopup(
      "about:blank",
      "octop-connector-auth",
      "width=720,height=800",
    );
    if (popup) {
      try {
        popup.document.title = entry.name;
        popup.document.body.innerHTML =
          '<p style="font:14px/1.5 system-ui;padding:24px;color:#666">Loading…</p>';
      } catch {
        // Cross-origin / closed — ignore.
      }
    }

    const sessionToken = browserLoginTokenRef.current + 1;
    browserLoginTokenRef.current = sessionToken;
    browserLoginExtraRef.current = null;
    setBrowserLoginPhase("starting");
    setBrowserLoginUrl(null);
    setBrowserLoginUserCode(null);
    setBrowserLoginError(null);

    let baseUrl = "";
    if (entry.kind === "wps-knowledgebase" || entry.kind === "cnb") {
      const rawBaseUrl = String(form.getFieldValue("base_url") ?? "").trim();
      if (rawBaseUrl) {
        if (/^https?:\/\//i.test(rawBaseUrl)) {
          baseUrl = rawBaseUrl;
        } else if (!rawBaseUrl.includes(".") && !rawBaseUrl.includes(":")) {
          // Ignore browser-autofilled login usernames and fall back to default origin.
          form.setFieldValue("base_url", undefined);
        } else {
          try {
            popup?.close();
          } catch {
            // ignore
          }
          const errText = t(
            "connectors.baseUrlSchemeRequired",
            "API 地址需以 https:// 或 http:// 开头（留空将使用官方默认地址）",
          );
          setBrowserLoginPhase("error");
          setBrowserLoginError(errText);
          message.error(errText);
          return;
        }
      }
    }

    let started;
    try {
      started = await connectorsApi.startBrowserLogin(
        entry.kind,
        baseUrl || undefined,
      );
    } catch (e) {
      try {
        popup?.close();
      } catch {
        // ignore
      }
      if (browserLoginTokenRef.current !== sessionToken) return;
      const errText = apiErrorMessage(
        e,
        t("connectors.feishuUserAuthFailed", "授权失败"),
        t,
      );
      setBrowserLoginPhase("error");
      setBrowserLoginError(errText);
      message.error(errText);
      return;
    }

    if (browserLoginTokenRef.current !== sessionToken) {
      try {
        popup?.close();
      } catch {
        // ignore
      }
      return;
    }

    setBrowserLoginUrl(started.authorize_url);
    setBrowserLoginUserCode(started.user_code ?? null);
    setBrowserLoginPhase("pending");
    if (popup && !isAuthPopupBlocked(popup)) {
      navigateAuthWindow(popup, started.authorize_url);
    } else {
      openUrl(started.authorize_url);
    }

    const timeoutMs = Math.max((started.expires_in ?? 300) * 1000, 60_000);
    const deadline = Date.now() + timeoutMs;
    let pollDelayMs = Math.max((started.interval ?? 2) * 1000, 2000);
    let transientErrors = 0;

    while (
      browserLoginTokenRef.current === sessionToken &&
      Date.now() < deadline
    ) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, pollDelayMs);
      });
      if (browserLoginTokenRef.current !== sessionToken) return;
      try {
        const poll = await connectorsApi.pollBrowserLogin(
          entry.kind,
          started.code,
          baseUrl || undefined,
        );
        transientErrors = 0;
        if (browserLoginTokenRef.current !== sessionToken) return;
        if (poll.status === "authorized" && poll.token) {
          form.setFieldValue("token", poll.token);
          if (poll.refresh_token) {
            browserLoginExtraRef.current = {
              token: poll.token,
              refresh_token: poll.refresh_token,
              expires_in: poll.expires_in,
              oauth_client_id: poll.oauth_client_id,
            };
          }
          setBrowserLoginUserCode(null);
          setBrowserLoginPhase("authorized");
          setBrowserLoginError(null);
          try {
            popup?.close();
          } catch {
            // ignore
          }
          message.success(
            t("connectors.feishuUserAuthSuccess", "授权完成，请保存连接器"),
          );
          return;
        }
        if (poll.slow_down) {
          pollDelayMs = Math.min(pollDelayMs + 5000, 30_000);
        }
        if (poll.status === "cancelled" || poll.status === "error") {
          const errText =
            poll.error || t("connectors.feishuUserAuthFailed", "授权失败");
          setBrowserLoginUserCode(null);
          setBrowserLoginPhase("error");
          setBrowserLoginError(errText);
          message.error(errText);
          return;
        }
      } catch (pollErr) {
        transientErrors += 1;
        if (transientErrors >= 5) {
          if (browserLoginTokenRef.current !== sessionToken) return;
          const errText = apiErrorMessage(
            pollErr,
            t("connectors.feishuUserAuthFailed", "授权失败"),
            t,
          );
          setBrowserLoginUserCode(null);
          setBrowserLoginPhase("error");
          setBrowserLoginError(errText);
          message.error(errText);
          return;
        }
      }
    }

    if (browserLoginTokenRef.current === sessionToken) {
      const timedOut = t("connectors.oauthTimedOut", "授权超时，请重试");
      setBrowserLoginUserCode(null);
      setBrowserLoginPhase("error");
      setBrowserLoginError(timedOut);
    }
  };

  const handlePasteToken = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        message.warning(t("connectors.clipboardEmpty", "剪贴板为空"));
        return;
      }
      if (entry?.auth_kind === "personal_token") {
        form.setFieldValue("token", extractPastedCredential(text));
      } else if (entry?.kind === "wps-knowledgebase" || entry?.kind === "cnb") {
        if (entry?.kind === "cnb") {
          browserLoginExtraRef.current = null;
        }
        form.setFieldValue("token", text);
      } else if (entry?.auth_kind === "auth_code") {
        form.setFieldValue("auth_code", text);
      } else if (entry?.auth_kind === "api_key") {
        form.setFieldValue("api_key", text);
      }
      message.success(t("connectors.pasteSuccess", "已粘贴"));
    } catch {
      message.error(
        t("connectors.clipboardDenied", "无法读取剪贴板，请手动粘贴"),
      );
    }
  };

  const handleGuidedPaste = async () => {
    if (!entry || !isGuidedConnector(entry.kind)) return;
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        message.warning(t("connectors.clipboardEmpty", "剪贴板为空"));
        return;
      }
      const pastedUrl = extractHttpUrl(text);
      if (entry.kind === "dify") {
        if (!pastedUrl) {
          message.warning(
            t("connectors.difyPasteUrlRequired", "剪贴板中没有 MCP URL"),
          );
          return;
        }
        form.setFieldValue("mcp_url", pastedUrl);
        await form.validateFields(["mcp_url"]);
      } else if (pastedUrl) {
        form.setFieldValue("base_url", pastedUrl);
      } else {
        form.setFieldValue("api_key", text);
      }
      saveFormDraft(
        draftScope,
        form.getFieldsValue() as Record<string, unknown>,
      );
      message.success(t("connectors.pasteSuccess", "已粘贴"));
    } catch (error) {
      if (error && typeof error === "object" && "errorFields" in error) {
        message.warning(
          t(
            "connectors.difyMcpUrlInvalid",
            "请粘贴 Dify 访问点提供的完整 MCP Server URL",
          ),
        );
        return;
      }
      message.error(
        t("connectors.clipboardDenied", "无法读取剪贴板，请手动粘贴"),
      );
    }
  };

  const handleDetectLocalWeKnora = async () => {
    if (detectingLocalWeKnora) return;
    setDetectingLocalWeKnora(true);
    try {
      const result = await connectorsApi.detectLocalWeKnora();
      if (!result.found || !result.base_url) {
        message.warning(
          t(
            "connectors.weknoraNotFound",
            "未在 OCTOP 主机的 127.0.0.1:8080 检测到 WeKnora",
          ),
        );
        return;
      }
      form.setFieldValue("base_url", result.base_url);
      saveFormDraft(
        draftScope,
        form.getFieldsValue() as Record<string, unknown>,
      );
      message.success(
        t("connectors.weknoraFound", "已检测到本机 WeKnora 并填入地址"),
      );
    } catch (error) {
      console.error(error);
      message.error(
        apiErrorMessage(
          error,
          t("connectors.weknoraDetectFailed", "检测本机 WeKnora 失败"),
          t,
        ),
      );
    } finally {
      setDetectingLocalWeKnora(false);
    }
  };

  const handleOAuth = async () => {
    if (!entry || authorizing) return;
    const popup = tryOpenAuthPopup("", "octop-oauth", "width=520,height=720");
    if (isAuthPopupBlocked(popup)) {
      message.error(
        t(
          "connectors.oauthPopupBlocked",
          "授权窗口被浏览器拦截，请允许本站弹出窗口后重试",
        ),
      );
      return;
    }

    setAuthorizing(true);
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let stateId = "";

    const cleanup = () => {
      if (pollTimer !== undefined) clearInterval(pollTimer);
      if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
      window.removeEventListener("message", onMessage);
    };

    const finishWithTokens = async (tokens: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        popup?.close();
      } catch {
        // ignore
      }
      try {
        const values = form.getFieldsValue();
        const credentials: Record<string, unknown> = {};
        if (tokens.access_token) credentials.access_token = tokens.access_token;
        if (tokens.refresh_token)
          credentials.refresh_token = tokens.refresh_token;
        if (tokens.expires_at) credentials.expires_at = tokens.expires_at;
        if (tokens.oauth_client_id)
          credentials.oauth_client_id = tokens.oauth_client_id;
        if (tokens.oauth_client_secret)
          credentials.oauth_client_secret = tokens.oauth_client_secret;
        if (tokens.openid) credentials.openid = tokens.openid;

        if (!credentials.access_token) {
          message.error(t("connectors.oauthFailed", "获取授权结果失败"));
          return;
        }

        if (
          connectorVisibility === "groups" &&
          connectorGroupIds.length === 0
        ) {
          message.error(t("resourceVisibility.needGroup"));
          return;
        }
        const share = visibilityFields(connectorVisibility, connectorGroupIds);
        if (instance) {
          await connectorsApi.patchInstance(instance.instance_id, {
            display_name: String(values.display_name || entry.name),
            description: String(values.description || entry.description),
            credentials,
            default_open: values.default_open === true,
            ...share,
          });
        } else {
          await connectorsApi.createInstance({
            kind: entry.kind,
            display_name: String(values.display_name || entry.name),
            description: String(values.description || entry.description),
            credentials,
            default_open: values.default_open === true,
            ...share,
          });
        }
        clearFormDraft(draftScope);
        message.success(t("connectors.createSuccess", "连接器已创建"));
        onSaved();
        onClose();
      } catch (e) {
        console.error(e);
        form.setFieldsValue({
          display_name: entry.name,
          description: entry.description,
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token,
          expires_at: tokens.expires_at,
          oauth_client_id: tokens.oauth_client_id,
          oauth_client_secret: tokens.oauth_client_secret,
          openid: tokens.openid,
        });
        message.error(
          apiErrorMessage(e, t("connectors.createFailed", "创建失败"), t),
        );
      } finally {
        setAuthorizing(false);
      }
    };

    const claimPending = async () => {
      if (settled || !stateId) return;
      try {
        const pending = await connectorsApi.oauthPending(stateId);
        await finishWithTokens(pending.tokens ?? {});
      } catch {
        // Pending not ready yet (404) — keep polling.
      }
    };

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data?.type !== "octop:connector-oauth") return;
      if (ev.data.state_id !== stateId) return;
      void claimPending();
    };

    try {
      const { authorize_url, state_id } = await connectorsApi.oauthStart(
        { type: "catalog", kind: entry.kind },
        "/connectors",
      );
      stateId = state_id;
      window.addEventListener("message", onMessage);
      // Ardot (and some IdPs) set COOP so window.opener is null after redirect;
      // poll pending so the parent still claims tokens without postMessage.
      pollTimer = setInterval(() => {
        void claimPending();
      }, 1500);
      timeoutTimer = setTimeout(
        () => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            popup?.close();
          } catch {
            // ignore
          }
          setAuthorizing(false);
          message.error(
            t("connectors.oauthTimedOut", "授权超时，请重试一键授权"),
          );
        },
        5 * 60 * 1000,
      );
      navigateAuthWindow(popup, authorize_url);
    } catch (e) {
      cleanup();
      try {
        popup?.close();
      } catch {
        // ignore
      }
      console.error(e);
      message.error(
        apiErrorMessage(e, t("connectors.oauthStartFailed", "无法启动 OAuth")),
      );
      setAuthorizing(false);
    }
  };
  return {
    handleFeishuUserAuthStart,
    handleFeishuUserAuthComplete,
    cancelBrowserLogin,
    handleStartBrowserLogin,
    handlePasteToken,
    handleGuidedPaste,
    handleDetectLocalWeKnora,
    handleOAuth,
  };
}
