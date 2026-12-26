import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import ServiceRestartOverlay from "../components/ServiceRestartOverlay";
import { useServiceRestart } from "../hooks/useServiceRestart";
import {
  useServiceRestartStore,
  type RestartPhase,
} from "../stores/serviceRestartStore";

export interface ServiceRestartContextValue {
  restartPhase: RestartPhase;
  isRestarting: boolean;
  requestRestart: () => void;
  executeRestart: () => Promise<void>;
  resetRestart: () => void;
}

const selectAllServiceRestart = (
  s: ServiceRestartContextValue,
): ServiceRestartContextValue => ({
  restartPhase: s.restartPhase,
  isRestarting: s.isRestarting,
  requestRestart: s.requestRestart,
  executeRestart: s.executeRestart,
  resetRestart: s.resetRestart,
});

export function ServiceRestartProvider({ children }: { children: ReactNode }) {
  const restart = useServiceRestart();

  return (
    <>
      {children}
      <ServiceRestartOverlay
        phase={restart.restartPhase}
        onConfirm={() => void restart.executeRestart()}
        onCancel={restart.resetRestart}
        onDismiss={restart.resetRestart}
        onRetry={() => void restart.executeRestart()}
      />
    </>
  );
}

export function useServiceRestartContext<T = ServiceRestartContextValue>(
  selector: (
    state: ServiceRestartContextValue,
  ) => T = selectAllServiceRestart as (state: ServiceRestartContextValue) => T,
): T {
  return useServiceRestartStore(useShallow(selector));
}
