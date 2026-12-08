import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  EXTENSION_NAV_UPDATED_EVENT,
  extensionsApi,
  type ExtensionNavItem,
} from "../../api/modules/extensions";
import { useTheme } from "../../context/ThemeContext";
import PageLoading from "../../components/PageLoading";
import NotFoundPage from "../../components/NotFoundPage";

function buildEmbedSrc(rawPath: string): string | null {
  const path = rawPath.trim();
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  try {
    const url = new URL(path, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    url.searchParams.set("embed", "1");
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/**
 * Renders a same-origin server extension page inside Dashboard's content container,
 * keeping Octop's native sidebar active and syncing theme/palette/locale/SPA nav.
 */
export default function ExtensionPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { isDark, palette, customColor } = useTheme();
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [items, setItems] = useState<ExtensionNavItem[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void extensionsApi
        .getNavItems()
        .then((next) => {
          if (!cancelled) setItems(next);
        })
        .catch(() => {
          if (!cancelled) setItems([]);
        });
    };
    load();
    window.addEventListener(EXTENSION_NAV_UPDATED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(EXTENSION_NAV_UPDATED_EVENT, load);
    };
  }, []);

  const item = useMemo(() => {
    if (!items || !slug) return null;
    return items.find((entry) => entry.key === `ext:${slug}`) ?? null;
  }, [items, slug]);

  const embedSrc = useMemo(
    () => (item ? buildEmbedSrc(item.path) : null),
    [item],
  );

  const postHostContext = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      {
        type: "octop:host-context",
        theme: isDark ? "dark" : "light",
        palette,
        customColor,
        locale,
      },
      window.location.origin,
    );
  }, [isDark, palette, customColor, locale]);

  useEffect(() => {
    postHostContext();
  }, [postHostContext]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data as { type?: unknown; path?: unknown } | null;
      if (!data || typeof data !== "object") return;
      if (
        data.type === "octop:navigate" &&
        typeof data.path === "string" &&
        data.path.startsWith("/") &&
        !data.path.startsWith("//")
      ) {
        navigate(data.path);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [navigate]);

  if (items === null) {
    return <PageLoading />;
  }
  if (!item || !embedSrc) {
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
      <iframe
        ref={iframeRef}
        key={embedSrc}
        src={embedSrc}
        title={item.label}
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
    </div>
  );
}
