import "./styles/theme-vars.css";
import "@octop/ui/styles.css";
import "./styles/components.css";
import "./styles/layout.css";
import "./styles/pages.css";

import { useTitle } from "ahooks";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./query/queryClient";
import dayjs from "dayjs";
import "dayjs/locale/zh-cn";
import {
  DesktopChromeProvider,
  useDesktopChrome,
} from "./hooks/useDesktopChrome";
import { useNativeWindowChrome } from "./hooks/useNativeWindowChrome";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { routerBasename } from "./utils/publicUrl";
import { useTranslation } from "react-i18next";
import MainLayout from "./layouts/MainLayout";
import LoginPage from "./pages/Login";
import OidcComplete from "./pages/Login/OidcComplete";
import SetupPage from "./pages/Setup";
import InvitePage from "./pages/Invite";
import InviteLanding from "./pages/Experts/A2A/InviteLanding";
import SharePage from "./pages/Share";
import AuthGuard from "./components/AuthGuard";
import LiveControlPage from "./components/LiveControl/LiveControlPage";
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
import { LIVE_CONTROL_PATH } from "./utils/liveControl";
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
  // The floating capsule is a bare window: no title bar, no update prompt.
  const bare = useLocation().pathname === LIVE_CONTROL_PATH;

  const pageTitle = useBranding().page_title || t("app.pageTitle");
  useTitle(pageTitle);

  return (
    <UiAppProvider>
      <DesktopChromeProvider value={desktopChrome}>
        {bare ? null : <PwaUpdatePrompt />}
        {/* Login, setup and invite sit outside MainLayout, so the drag
              strip has to live above the router, not only inside the shell. */}
        {bare ? null : <DesktopWindowDragBand />}
        {bare ? null : <WindowsAppMenu />}
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/login/oidc/complete" element={<OidcComplete />} />
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/join-expert" element={<InviteLanding />} />
          <Route path="/invite" element={<InvitePage />} />
          <Route path="/share/:shareId" element={<SharePage />} />
          <Route
            path={LIVE_CONTROL_PATH}
            element={
              <AuthGuard>
                <AgentProvider>
                  <LiveControlPage />
                </AgentProvider>
              </AuthGuard>
            }
          />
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
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={routerBasename()} useTransitions={false}>
        <GlobalErrorBoundary>
          <ThemeProvider>
            <ThemedApp />
          </ThemeProvider>
        </GlobalErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
