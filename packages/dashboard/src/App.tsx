import "./styles/theme-vars.css";
import "@octop/ui/styles.css";
import "./styles/components.css";
import "./styles/layout.css";
import "./styles/pages.css";

import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import { useEffect } from "react";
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
import SetupPage from "./pages/Setup";
import InvitePage from "./pages/Invite";
import SharePage from "./pages/Share";
import AuthGuard from "./components/AuthGuard";
import PwaUpdatePrompt from "./components/PwaUpdatePrompt";
import DesktopWindowDragBand from "./components/DesktopWindowDragBand";
import WindowsAppMenu from "./components/WindowsAppMenu";
import { UiAppProvider } from "./components/UiAppProvider";
import GlobalErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./context/ThemeContext";
import { useBranding } from "./context/branding";
import { AgentProvider } from "./context/AgentContext";
import { LayoutModeProvider } from "./context/LayoutModeContext";
import { VoiceOutputProvider } from "./context/VoiceOutputContext";
import { useUnauthorizedRedirect } from "./hooks/useUnauthorizedRedirect";

function ThemedApp() {
  const { t, i18n } = useTranslation();
  const desktopChrome = useDesktopChrome();
  // Native window buttons follow the app theme. Linux draws square ones.
  useNativeWindowChrome();
  // Date labels follow the active UI language; keep dayjs in sync.
  const isZh = i18n.language?.toLowerCase().startsWith("zh") ?? false;
  dayjs.locale(isZh ? "zh-cn" : "en");

  useUnauthorizedRedirect();

  const pageTitle = useBranding().page_title || t("app.pageTitle");
  useEffect(() => {
    document.title = pageTitle;
  }, [pageTitle]);

  return (
    <UiAppProvider>
      <DesktopChromeProvider value={desktopChrome}>
        <PwaUpdatePrompt />
        {/* Login, setup and invite sit outside MainLayout, so the drag
              strip has to live above the router, not only inside the shell. */}
        <DesktopWindowDragBand />
        <WindowsAppMenu />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/login/oidc/complete" element={<OidcComplete />} />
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
      </DesktopChromeProvider>
    </UiAppProvider>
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
