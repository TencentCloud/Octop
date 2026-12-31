import { useEffect, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  useVoiceOutputStore,
  type VoiceOutputStoreState,
} from "../stores/voiceOutputStore";

type VoiceOutputValue = VoiceOutputStoreState;

const selectAllVoiceOutput = (s: VoiceOutputValue): VoiceOutputValue => ({
  speakingId: s.speakingId,
  speak: s.speak,
  stop: s.stop,
});

export function VoiceOutputProvider({ children }: { children: ReactNode }) {
  useEffect(
    () => () => {
      useVoiceOutputStore.getState().stop();
    },
    [],
  );
  return <>{children}</>;
}

export function useVoiceOutputContext<T = VoiceOutputValue>(
  selector: (state: VoiceOutputValue) => T = selectAllVoiceOutput as (
    state: VoiceOutputValue,
  ) => T,
): T {
  return useVoiceOutputStore(useShallow(selector));
}
