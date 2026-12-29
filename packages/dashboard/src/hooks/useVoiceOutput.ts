import { useShallow } from "zustand/react/shallow";
import {
  useVoiceOutputStore,
  type VoiceOutputStoreState,
} from "../stores/voiceOutputStore";

const selectVoiceOutput = (
  s: VoiceOutputStoreState,
): VoiceOutputStoreState => ({
  speakingId: s.speakingId,
  speak: s.speak,
  stop: s.stop,
});

export function useVoiceOutput(): VoiceOutputStoreState {
  return useVoiceOutputStore(useShallow(selectVoiceOutput));
}
