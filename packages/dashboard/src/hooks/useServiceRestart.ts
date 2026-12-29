import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  hasProcessRestarted,
  shouldPollAfterRestartError,
  useServiceRestartStore,
  type RestartPhase,
  type ServiceRestartStoreState,
} from "../stores/serviceRestartStore";

export { hasProcessRestarted, shouldPollAfterRestartError };
export type { RestartPhase };

const selectServiceRestart = (
  s: ServiceRestartStoreState,
): ServiceRestartStoreState => ({
  restartPhase: s.restartPhase,
  isRestarting: s.isRestarting,
  requestRestart: s.requestRestart,
  executeRestart: s.executeRestart,
  resetRestart: s.resetRestart,
});

export function useServiceRestart(): ServiceRestartStoreState {
  useEffect(
    () => () => {
      useServiceRestartStore.getState().resetRestart();
    },
    [],
  );

  return useServiceRestartStore(useShallow(selectServiceRestart));
}
