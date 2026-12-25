import { create } from "zustand";
import i18n from "../i18n";
import { voiceApi } from "../api/modules/voice";
import { cachedActiveVoice, fetchActiveVoice } from "../hooks/useVoiceConfig";
import {
  ensureAudioUnlocked,
  isAutoplayBlockedError,
  primeAudioElement,
} from "../hooks/useAudioUnlock";
import { prepareSpeechText } from "../utils/plainTextForSpeech";
import { speakBrowserText, stopBrowserSpeech } from "../utils/browserSpeech";
import { isMobileUserAgent } from "../utils/mobileDevice";
import { WavStreamPlayer } from "../utils/wavStreamPlayer";
import { message as antMessage } from "@/utils/message";

export interface VoiceOutputStoreState {
  speakingId: string | null;
  speak: (messageId: string, text: string) => void;
  stop: () => void;
}

let audioEl: HTMLAudioElement | null = null;
let streamPlayer: WavStreamPlayer | null = null;
let playGeneration = 0;

export const useVoiceOutputStore = create<VoiceOutputStoreState>()((
  set,
  get,
) => {
  const finishSpeaking = () => {
    set({ speakingId: null });
  };

  const abortPlayback = () => {
    playGeneration += 1;
    stopBrowserSpeech();
    streamPlayer?.stop();
    streamPlayer = null;
    if (audioEl) {
      audioEl.pause();
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl.removeAttribute("src");
      audioEl.load();
      audioEl = null;
    }
    finishSpeaking();
  };

  const primeMobileAudio = () => {
    if (!isMobileUserAgent()) return;
    const audio = new Audio();
    audioEl = audio;
    primeAudioElement(audio);
  };

  const speakMimoStream = async (plain: string, gen: number) => {
    const player = new WavStreamPlayer();
    streamPlayer = player;
    try {
      if (!player.ensureContext()) return false;
      const { contentType, body } = await voiceApi.synthesizeStream(plain);
      if (
        !contentType.includes("audio/wav") &&
        !contentType.includes("audio/wave")
      ) {
        try {
          await body.cancel();
        } catch {
          /* ignore */
        }
        return false;
      }
      const reader = body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (!player.push(value)) {
          player.stop();
          return false;
        }
        if (player.hasAudio) break;
      }
      void (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) player.push(value);
          }
        } catch {
          /* network hiccup — keep whatever was scheduled */
        } finally {
          const wait = Math.max(player.msRemaining(), 0);
          window.setTimeout(() => {
            player.stop();
            if (playGeneration === gen) finishSpeaking();
          }, wait);
        }
      })();
      if (playGeneration !== gen) {
        player.stop();
      }
      return true;
    } catch {
      return false;
    }
  };

  const speakWithServer = async (
    plain: string,
    gen: number,
    provider?: string,
  ) => {
    const active = cachedActiveVoice();
    const ttsProvider = provider ?? active?.tts;
    if (ttsProvider === "mimo-tts" || ttsProvider === "mimo") {
      if (await speakMimoStream(plain, gen)) return;
    }

    try {
      const blob = await voiceApi.synthesize(plain, provider);
      if (playGeneration !== gen) return;

      const url = URL.createObjectURL(blob);
      const audio = audioEl ?? new Audio();
      audioEl = audio;

      audio.onended = () => {
        URL.revokeObjectURL(url);
        if (playGeneration === gen) finishSpeaking();
      };
      audio.onerror = () => {
        URL.revokeObjectURL(url);
        if (playGeneration === gen) {
          antMessage.error(i18n.t("voice.ttsFailed"));
          finishSpeaking();
        }
      };

      audio.src = url;
      audio.load();

      if (!isMobileUserAgent()) {
        ensureAudioUnlocked();
      }

      await audio.play();
    } catch (err) {
      if (playGeneration !== gen) return;
      if (isAutoplayBlockedError(err)) {
        antMessage.warning(i18n.t("voice.ttsAutoplayBlocked"));
      } else {
        antMessage.error(i18n.t("voice.ttsFailed"));
      }
      finishSpeaking();
    }
  };

  const speakWithBrowser = (plain: string, gen: number) => {
    speakBrowserText(plain, {
      onDone: () => {
        if (playGeneration !== gen) return;
        finishSpeaking();
      },
      onNoVoice: () => {
        if (playGeneration !== gen) return;
        if (!isMobileUserAgent()) {
          antMessage.info(i18n.t("voice.browserNoChineseVoice"));
        }
        stopBrowserSpeech();
        void speakWithServer(plain, gen, "edge");
      },
    });
  };

  const beginPlayback = (
    messageId: string,
    plain: string,
    gen: number,
    tts: string,
  ) => {
    if (playGeneration !== gen) return;

    set({ speakingId: messageId });

    // Mobile: browser speechSynthesis + async Edge fallback break the tap
    // gesture chain on iOS/Android — use Edge TTS directly.
    if (isMobileUserAgent()) {
      stopBrowserSpeech();
      void speakWithServer(plain, gen, "edge");
      return;
    }

    if (tts === "browser") {
      speakWithBrowser(plain, gen);
      return;
    }

    stopBrowserSpeech();
    void speakWithServer(plain, gen);
  };

  return {
    speakingId: null,

    speak: (messageId, text) => {
      if (get().speakingId === messageId) {
        abortPlayback();
        return;
      }

      const plain = prepareSpeechText(text);
      abortPlayback();
      const gen = playGeneration;

      if (!plain) {
        antMessage.info(i18n.t("voice.nothingToRead", "没有可朗读的正文"));
        return;
      }

      // Must run in the same synchronous turn as the tap (before any await).
      primeMobileAudio();

      const cached = cachedActiveVoice();
      if (cached || isMobileUserAgent()) {
        beginPlayback(messageId, plain, gen, cached?.tts ?? "browser");
        return;
      }

      void fetchActiveVoice()
        .then((active) => {
          beginPlayback(messageId, plain, gen, active.tts);
        })
        .catch(() => {
          if (playGeneration !== gen) return;
          antMessage.error(i18n.t("voice.ttsFailed"));
        });
    },

    stop: abortPlayback,
  };
});
