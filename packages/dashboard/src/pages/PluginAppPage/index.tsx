import React, {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { getApiUrl } from "../../api/config";
import { getAuthToken, request } from "../../api/request";
import { pluginsApi, type PluginAppItem } from "../../api/modules/plugins";
import { PLUGINS_CHANGED_EVENT } from "../Admin/Plugins/pluginsEvents";
import { useTheme } from "../../context/ThemeContext";
import { useAgent } from "../../context/AgentContext";
import { useCurrentUser } from "../../hooks/useCurrentUser";
import PageLoading from "../../components/PageLoading";
import NotFoundPage from "../../components/NotFoundPage";
import { PLUGIN_IFRAME_SANDBOX } from "./sandbox";

export interface PluginAppContext {
  theme: "light" | "dark";
  palette: string;
  customColor: string | null;
  locale: string;
  agentId: string | null;
  user: { id: number; username: string; role: string } | null;
  pluginId: string;
  appId: string;
  subPath: string;
}

export interface PluginAppHost {
  pluginId: string;
  appId: string;
  getContext: () => PluginAppContext;
  subscribeContext: (listener: (ctx: PluginAppContext) => void) => () => void;
  request: <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
  navigate: (path: string, opts?: { replace?: boolean }) => void;
}

interface PluginAppEsmModule {
  default?: React.ComponentType<{ host: PluginAppHost }>;
  setup?: (
    host: PluginAppHost,
  ) => React.ComponentType<{ host: PluginAppHost }> | undefined;
}

const BLOCKED_PROXY_PREFIXES = [
  "/auth/login",
  "/auth/password",
  "/auth/mfa",
  "/auth/passkey",
  "/auth/device",
  "/setup",
];

function normalizeProxyApiPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("://")) return null;
  const stripped = trimmed.startsWith("/api/")
    ? trimmed.slice(4)
    : trimmed === "/api"
      ? "/"
      : trimmed;
  const lower = stripped.toLowerCase();
  for (const prefix of BLOCKED_PROXY_PREFIXES) {
    if (lower === prefix || lower.startsWith(`${prefix}/`)) return null;
  }
  return stripped;
}

function isStaticAvatarAssetPath(rawPath: unknown): rawPath is string {
  if (typeof rawPath !== "string") return false;
  const trimmed = rawPath.trim();
  return (
    trimmed.startsWith("/experts/avatars/") &&
    !trimmed.includes("..") &&
    !trimmed.includes("://")
  );
}

async function fetchAsDataUrl(url: string, withAuth: boolean): Promise<string> {
  const headers: Record<string, string> = {};
  if (withAuth) {
    const token = getAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Failed to read asset"));
    reader.onerror = () => reject(new Error("Failed to read asset"));
    reader.readAsDataURL(blob);
  });
}

class AppErrorBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[plugin-app] render error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 32,
            color: "var(--fn-text-secondary)",
            fontSize: 14,
          }}
        >
          Plugin app failed to render: {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

function IframePluginApp({
  app,
  context,
}: {
  app: PluginAppItem;
  context: PluginAppContext;
}) {
  const navigate = useNavigate();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [iframeSrc, setIframeSrc] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renewTimer: number | null = null;
    setIframeSrc(null);
    setSessionError(null);

    const openSession = async () => {
      try {
        const session = await pluginsApi.createAppSession(
          app.plugin_id,
          app.app_id,
        );
        if (cancelled) return;
        const apiPath = session.entry_url.startsWith("/api/")
          ? session.entry_url.slice(4)
          : session.entry_url;
        const baseUrl = getApiUrl(apiPath);
        const sep = baseUrl.includes("?") ? "&" : "?";
        setIframeSrc(`${baseUrl}${sep}_v=${Date.now()}`);
        const renewMs = Math.max(
          60_000,
          Math.floor(session.expires_in * 0.8 * 1000),
        );
        renewTimer = window.setTimeout(() => {
          if (!cancelled) void openSession();
        }, renewMs);
      } catch (err) {
        if (!cancelled) {
          setSessionError(
            err instanceof Error ? err.message : "Failed to start app session",
          );
        }
      }
    };

    void openSession();
    return () => {
      cancelled = true;
      if (renewTimer !== null) window.clearTimeout(renewTimer);
    };
  }, [app.plugin_id, app.app_id]);

  const postHostContext = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    // Sandboxed iframe without allow-same-origin has an opaque ("null") origin.
    win.postMessage({ type: "octop:host-context", ...context }, "*");
  }, [context]);

  useEffect(() => {
    postHostContext();
  }, [postHostContext]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== "object") return;

      if (data.type === "octop:ready") {
        postHostContext();
        return;
      }

      if (
        data.type === "octop:navigate" &&
        typeof data.path === "string" &&
        data.path.startsWith("/") &&
        !data.path.startsWith("//")
      ) {
        navigate(data.path, { replace: Boolean(data.replace) });
        return;
      }

      if (data.type === "octop:api-request") {
        const requestId =
          typeof data.requestId === "string" ? data.requestId : "";
        const win = iframeRef.current?.contentWindow;
        if (!requestId || !win) return;

        const respondOk = (resData: unknown) => {
          if (iframeRef.current?.contentWindow === win) {
            win.postMessage(
              {
                type: "octop:api-response",
                requestId,
                ok: true,
                status: 200,
                data: resData,
              },
              "*",
            );
          }
        };
        const respondErr = (err: unknown, fallbackStatus = 500) => {
          if (iframeRef.current?.contentWindow === win) {
            const status =
              typeof (err as { status?: unknown })?.status === "number"
                ? (err as { status: number }).status
                : fallbackStatus;
            win.postMessage(
              {
                type: "octop:api-response",
                requestId,
                ok: false,
                status,
                error: err instanceof Error ? err.message : String(err),
              },
              "*",
            );
          }
        };

        if (data.responseType === "dataUrl") {
          if (isStaticAvatarAssetPath(data.path)) {
            void fetchAsDataUrl(
              `${window.location.origin}${data.path.trim()}`,
              false,
            )
              .then(respondOk)
              .catch((err) => respondErr(err));
            return;
          }
          const assetApiPath = normalizeProxyApiPath(data.path);
          if (!assetApiPath) {
            respondErr(new Error("Blocked or invalid asset path"), 403);
            return;
          }
          void fetchAsDataUrl(getApiUrl(assetApiPath), true)
            .then(respondOk)
            .catch((err) => respondErr(err));
          return;
        }

        const apiPath = normalizeProxyApiPath(data.path);
        if (!apiPath) {
          respondErr(new Error("Blocked or invalid API path"), 403);
          return;
        }
        const method =
          typeof data.method === "string" &&
          /^(GET|POST|PUT|PATCH|DELETE)$/i.test(data.method)
            ? data.method.toUpperCase()
            : "GET";
        const init: RequestInit = { method };
        if (data.body !== undefined && method !== "GET") {
          init.body =
            typeof data.body === "string"
              ? data.body
              : JSON.stringify(data.body);
        }
        void request<unknown>(apiPath, init)
          .then(respondOk)
          .catch((err: unknown) => respondErr(err));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [navigate, postHostContext]);

  if (sessionError) {
    return (
      <div
        style={{
          padding: 32,
          color: "var(--fn-text-secondary)",
          fontSize: 14,
        }}
      >
        {sessionError}
      </div>
    );
  }
  if (!iframeSrc) {
    return <PageLoading />;
  }

  return (
    <iframe
      ref={iframeRef}
      key={iframeSrc}
      src={iframeSrc}
      title={app.name}
      sandbox={PLUGIN_IFRAME_SANDBOX}
      referrerPolicy="no-referrer"
      onLoad={postHostContext}
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        border: "none",
        display: "block",
        background: "transparent",
      }}
    />
  );
}

function EsmPluginApp({
  app,
  context,
}: {
  app: PluginAppItem;
  context: PluginAppContext;
}) {
  const navigate = useNavigate();
  const contextRef = useRef(context);
  const listenersRef = useRef(new Set<(ctx: PluginAppContext) => void>());
  const [LoadedComp, setLoadedComp] = useState<React.ComponentType<{
    host: PluginAppHost;
  }> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    contextRef.current = context;
    for (const listener of listenersRef.current) {
      listener(context);
    }
  }, [context]);

  const host = useMemo<PluginAppHost>(
    () => ({
      pluginId: app.plugin_id,
      appId: app.app_id,
      getContext: () => contextRef.current,
      subscribeContext: (listener) => {
        listenersRef.current.add(listener);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
      request: <T = unknown>(path: string, init?: RequestInit) => {
        const apiPath = normalizeProxyApiPath(path);
        if (!apiPath) {
          return Promise.reject(new Error("Blocked or invalid API path"));
        }
        return request<T>(apiPath, init);
      },
      navigate: (path, opts) => {
        if (path.startsWith("/") && !path.startsWith("//")) {
          navigate(path, opts);
        }
      },
    }),
    [app.plugin_id, app.app_id, navigate],
  );

  useEffect(() => {
    let cancelled = false;
    let blobUrl: string | null = null;
    setLoadedComp(null);
    setLoadError(null);

    const load = async () => {
      try {
        const apiPath = app.entry_url.startsWith("/api/")
          ? app.entry_url.slice(4)
          : app.entry_url;
        const url = getApiUrl(apiPath);
        const token = getAuthToken();
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const res = await fetch(url, { headers });
        if (!res.ok) {
          throw new Error(`Failed to load app module (${res.status})`);
        }
        const source = await res.text();
        if (cancelled) return;
        blobUrl = URL.createObjectURL(
          new Blob([source], { type: "text/javascript" }),
        );
        const mod = (await import(
          /* @vite-ignore */ blobUrl
        )) as PluginAppEsmModule;
        if (cancelled) return;
        const Comp =
          typeof mod.setup === "function" ? mod.setup(host) : mod.default;
        if (!Comp) {
          throw new Error("ESM plugin app must export default or setup(host)");
        }
        setLoadedComp(() => Comp);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [app.entry_url, host]);

  if (loadError) {
    return (
      <div
        style={{
          padding: 32,
          color: "var(--fn-text-secondary)",
          fontSize: 14,
        }}
      >
        {loadError}
      </div>
    );
  }
  if (!LoadedComp) {
    return <PageLoading />;
  }

  return (
    <AppErrorBoundary resetKey={`${app.plugin_id}:${app.app_id}`}>
      <LoadedComp host={host} />
    </AppErrorBoundary>
  );
}

/**
 * Full-bleed container for plugin-contributed frontend apps (`/apps/:pluginId/:appId/*`).
 * Supports both sandboxed `iframe` (default) and native `esm` rendering modes.
 */
export default function PluginAppPage() {
  const {
    pluginId,
    appId,
    "*": splat,
  } = useParams<{
    pluginId: string;
    appId: string;
    "*": string;
  }>();
  const { isDark, palette, customColor } = useTheme();
  const { i18n } = useTranslation();
  const { activeAgentId } = useAgent();
  const user = useCurrentUser();
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const [apps, setApps] = useState<PluginAppItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void pluginsApi
        .listApps()
        .then((next) => {
          if (!cancelled) setApps(next);
        })
        .catch(() => {
          if (!cancelled) setApps([]);
        });
    };
    load();
    window.addEventListener(PLUGINS_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(PLUGINS_CHANGED_EVENT, load);
    };
  }, []);

  const app = useMemo(() => {
    if (!apps || !pluginId || !appId) return null;
    return (
      apps.find(
        (entry) => entry.plugin_id === pluginId && entry.app_id === appId,
      ) ?? null
    );
  }, [apps, pluginId, appId]);

  const context = useMemo<PluginAppContext>(
    () => ({
      theme: isDark ? "dark" : "light",
      palette,
      customColor,
      locale,
      agentId: activeAgentId ?? null,
      user: user
        ? { id: user.id, username: user.username, role: user.role }
        : null,
      pluginId: pluginId ?? "",
      appId: appId ?? "",
      subPath: splat ? `/${splat}` : "/",
    }),
    [
      isDark,
      palette,
      customColor,
      locale,
      activeAgentId,
      user,
      pluginId,
      appId,
      splat,
    ],
  );

  if (apps === null) {
    return <PageLoading />;
  }
  if (!app) {
    return <NotFoundPage />;
  }

  return (
    <div
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {app.mode === "esm" ? (
        <EsmPluginApp app={app} context={context} />
      ) : (
        <IframePluginApp app={app} context={context} />
      )}
    </div>
  );
}
