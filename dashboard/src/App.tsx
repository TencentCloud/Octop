import { ConfigProvider, Empty, theme as antdTheme } from "antd";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  applyDayjsLocale,
  cachedAntdLocale,
  loadAntdLocale,
} from "./antdLocale";
import {
  DesktopChromeProvider,
  useDesktopChrome,
} from "./hooks/useDesktopChrome";
import { useNativeWindowChrome } from "./hooks/useNativeWindowChrome";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { routerBasename } from "./utils/publicUrl";
import { useTranslation } from "react-i18next";
import MainLayout from "./layouts/MainLayout";
import LoginPage from "./pages/Login";
import OidcComplete from "./pages/Login/OidcComplete";
import ExternalComplete from "./pages/Login/ExternalComplete";
import SetupPage from "./pages/Setup";
import InvitePage from "./pages/Invite";
import SharePage from "./pages/Share";
import AuthGuard from "./components/AuthGuard";
import BrandLoading from "./components/BrandLoading";
import PwaUpdatePrompt from "./components/PwaUpdatePrompt";
import DesktopWindowDragBand from "./components/DesktopWindowDragBand";
import WindowsAppMenu from "./components/WindowsAppMenu";
import OctopSpinner from "./components/OctopSpinner";
import { AntdAppProvider } from "./components/AntdAppProvider";
import { popupLayer } from "./utils/overlayLayers";
import GlobalErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider, useTheme } from "./context/ThemeContext";
import { useBranding } from "./context/branding";
import { AgentProvider } from "./context/AgentContext";
import { LayoutModeProvider } from "./context/LayoutModeContext";
import { VoiceOutputProvider } from "./context/VoiceOutputContext";
import { useIsMobile } from "./hooks/useIsMobile";
import { useUnauthorizedRedirect } from "./hooks/useUnauthorizedRedirect";
import { brandTokensFor } from "./styles/themePalettes";
import "./styles/theme-vars.css";
import "./styles/layout.css";
import "./styles/form-override.css";
import "./styles/spin-override.css";

const MainLayout = lazy(() => import("./layouts/MainLayout"));
const LoginPage = lazy(() => import("./pages/Login"));
const OidcComplete = lazy(() => import("./pages/Login/OidcComplete"));
const SetupPage = lazy(() => import("./pages/Setup"));
const InvitePage = lazy(() => import("./pages/Invite"));
const SharePage = lazy(() => import("./pages/Share"));

const EMPTY_CONFIG = { image: Empty.PRESENTED_IMAGE_SIMPLE };

function ThemedApp() {
  const { isDark, palette, customColor } = useTheme();
  const { t, i18n } = useTranslation();
  const isMobile = useIsMobile();
  const desktopChrome = useDesktopChrome();
  // Native window buttons follow the app theme. Linux draws square ones.
  useNativeWindowChrome();
  const brandTokens = useMemo(
    () => brandTokensFor(palette, isDark, customColor),
    [palette, isDark, customColor],
  );
  // Make antd built-ins (Popconfirm OK/Cancel, Modal default footer, Empty,
  // Pagination, DatePicker, Table… ) follow the current UI language.
  // DatePicker month/weekday labels come from dayjs — keep it in sync too.
  const isZh = i18n.language?.toLowerCase().startsWith("zh") ?? false;
  const [antdLocale, setAntdLocale] = useState(() => cachedAntdLocale(isZh));

  useUnauthorizedRedirect();

  useEffect(() => {
    let cancelled = false;
    void loadAntdLocale(isZh).then((locale) => {
      if (cancelled) return;
      applyDayjsLocale(isZh);
      setAntdLocale(locale);
    });
    return () => {
      cancelled = true;
    };
  }, [isZh]);

  const pageTitle = useBranding().page_title || t("app.pageTitle");
  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);

  const themeConfig = useMemo(() => {
    // Black primary derives controlOutline ≈ rgba(0,0,0,0.75) at 2px, which reads as
    // a thick black rim on focused Inputs (login / expert edit). Keep a thin soft ring.
    const focusRing = isDark
      ? "0 0 0 1px rgba(255, 255, 255, 0.22)"
      : "0 0 0 1px rgba(0, 0, 0, 0.18)";

    return {
      algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      token: {
        borderRadius: 10,
        controlOutlineWidth: 1,
        controlOutline: isDark
          ? "rgba(255, 255, 255, 0.22)"
          : "rgba(0, 0, 0, 0.18)",
        ...(isMobile
          ? {
              fontSize: 15,
              fontSizeSM: 13,
              fontSizeLG: 17,
              fontSizeXL: 22,
              controlHeight: 36,
            }
          : {}),
        ...(isDark
          ? {
              colorBgBase: "#0f1117",
              colorTextBase: "#e7e7ed",
              colorBgContainer: "#0f1117",
              colorBgElevated: "#1a1c28",
              colorBgLayout: "#0b0d14",
              colorBgSpotlight: "rgba(0, 0, 0, 0.85)",
              colorBgMask: "rgba(5, 5, 8, 0.80)",
              colorBorder: "rgba(255,255,255,0.08)",
              colorBorderSecondary: "rgba(255,255,255,0.05)",
              colorText: "rgba(255, 255, 255, 0.92)",
              colorTextSecondary: "rgba(255, 255, 255, 0.64)",
              colorTextTertiary: "rgba(255, 255, 255, 0.38)",
              colorTextQuaternary: "rgba(255, 255, 255, 0.22)",
              colorFill: "rgba(255, 255, 255, 0.06)",
              colorFillSecondary: "rgba(255, 255, 255, 0.04)",
              colorFillTertiary: "rgba(255, 255, 255, 0.03)",
              colorFillQuaternary: "rgba(255, 255, 255, 0.02)",
              colorBgTextHover: "rgba(255, 255, 255, 0.06)",
              ...brandTokens,
              boxShadow: "0px 4px 6px 0px rgba(0, 0, 0, 0.3)",
              boxShadowSecondary:
                "0px 12px 24px -16px rgba(0, 0, 0, 0.2), 0px 8px 40px 0px rgba(0, 0, 0, 0.3)",
            }
          : {
              ...brandTokens,
            }),
      },
      components: isDark
        ? {
            Modal: {
              headerBg: "var(--fn-bg-modal)",
              contentBg: "var(--fn-bg-modal)",
            },
            Input: { colorBgBase: "#0f1117", activeShadow: focusRing },
            InputNumber: { colorBgBase: "#0f1117", activeShadow: focusRing },
            Select: {
              colorBgBase: "#0f1117",
              selectorBg: "#0f1117",
              activeOutlineColor: "rgba(255, 255, 255, 0.22)",
            },
            DatePicker: { colorBgBase: "#0f1117", activeShadow: focusRing },
            Segmented: { itemSelectedBg: "#1a1c28" },
            Card: { colorBgContainer: "#161822" },
            Tooltip: { colorBgSpotlight: "#424242" },
            Alert: {
              withDescriptionIconSize: 16,
              withDescriptionPadding: "12px 16px",
              defaultPadding: "9px 14px",
              borderRadiusLG: 10,
              fontSizeLG: 14,
              fontSize: 13,
              marginXS: 4,
              marginSM: 10,
              colorWarningBg: "rgba(245, 158, 11, 0.1)",
              colorWarningBorder: "rgba(245, 158, 11, 0.28)",
              colorInfoBg: "rgba(59, 130, 246, 0.1)",
              colorInfoBorder: "rgba(59, 130, 246, 0.28)",
              colorErrorBg: "rgba(239, 68, 68, 0.1)",
              colorErrorBorder: "rgba(239, 68, 68, 0.28)",
              colorSuccessBg: "rgba(34, 197, 94, 0.1)",
              colorSuccessBorder: "rgba(34, 197, 94, 0.28)",
            },
            Button: {
              /* Match --fn-btn-solid-* (soft off-white, not pure #fff glare). */
              colorPrimary: "#e8e8ed",
              colorPrimaryHover: "#f3f3f7",
              colorPrimaryActive: "#dedee6",
              primaryColor: "#0a0a0a",
              primaryShadow: "none",
            },
            ...(palette === "rose"
              ? {
                  Switch: {
                    colorPrimary: "#e8e8ed",
                    colorPrimaryHover: "#f3f3f7",
                    handleBg: "#0a0a0a",
                  },
                }
              : {}),
            Tabs: {
              itemColor: "rgba(255, 255, 255, 0.7)",
              itemSelectedColor: "rgba(255, 255, 255, 0.9)",
              itemHoverColor: "rgba(255, 255, 255, 0.9)",
              itemActiveColor: "rgba(255, 255, 255, 0.9)",
              inkBarColor: "#ffffff",
            },
          }
        : {
            Input: { activeShadow: focusRing },
            InputNumber: { activeShadow: focusRing },
            Select: { activeOutlineColor: "rgba(0, 0, 0, 0.18)" },
            DatePicker: { activeShadow: focusRing },
            Alert: {
              withDescriptionIconSize: 16,
              withDescriptionPadding: "12px 16px",
              defaultPadding: "9px 14px",
              borderRadiusLG: 10,
              fontSizeLG: 14,
              fontSize: 13,
              marginXS: 4,
              marginSM: 10,
              colorInfoBg: "#f5f8ff",
              colorInfoBorder: "rgba(59, 130, 246, 0.22)",
              colorWarningBg: "#fffbeb",
              colorWarningBorder: "rgba(245, 158, 11, 0.28)",
            },
            Button: {
              colorPrimary: "#000000",
              colorPrimaryHover: "rgba(0, 0, 0, 0.8)",
              colorPrimaryActive: "rgba(0, 0, 0, 0.9)",
              primaryShadow: "none",
            },
            Tabs: {
              itemColor: "rgba(0, 0, 0, 0.7)",
              itemSelectedColor: "rgba(0, 0, 0, 0.9)",
              itemHoverColor: "rgba(0, 0, 0, 0.9)",
              itemActiveColor: "rgba(0, 0, 0, 0.9)",
              inkBarColor: "#000000",
            },
          },
    };
  }, [brandTokens, isDark, isMobile, palette]);

  return (
    <ConfigProvider
      theme={themeConfig}
      prefixCls="octop"
      locale={antdLocale}
      empty={EMPTY_CONFIG}
      button={{ autoInsertSpace: false }}
      getPopupContainer={popupLayer}
      spin={{ indicator: <OctopSpinner /> }}
    >
      <AntdAppProvider>
        <DesktopChromeProvider value={desktopChrome}>
          <PwaUpdatePrompt />
          {/* Login, setup and invite sit outside MainLayout, so the drag
              strip has to live above the router, not only inside the shell. */}
          <DesktopWindowDragBand />
          <WindowsAppMenu />
          <Suspense fallback={<BrandLoading viewport />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/login/oidc/complete" element={<OidcComplete />} />              
              <Route path="/login/external" element={<ExternalComplete />} />
              <Route path="/setup" element={<SetupPage />} />
              <Route path="/invite" element={<InvitePage />} />
              <Route path="/share/:shareId" element={<SharePage />} />
              <Route
                path="/*"
                element={
                  <AuthGuard>
                    <AgentProvider>
                      <LayoutModeProvider>
                        <VoiceOutputProvider>
                          <MainLayout />
                        </VoiceOutputProvider>
                      </LayoutModeProvider>
                    </AgentProvider>
                  </AuthGuard>
                }
              />
            </Routes>
          </Suspense>
        </DesktopChromeProvider>
      </AntdAppProvider>
    </ConfigProvider>
  );
}

function App() {
  return (
    // `useTransitions` off: with router transitions on, React keeps the old
    // page mounted while a lazy route chunk downloads and never renders the
    // Suspense fallback, so a nav click looks like it did nothing.
    <BrowserRouter basename={routerBasename()} useTransitions={false}>
      <GlobalErrorBoundary>
        <ThemeProvider>
          <ThemedApp />
        </ThemeProvider>
      </GlobalErrorBoundary>
    </BrowserRouter>
  );
}

export default App;
