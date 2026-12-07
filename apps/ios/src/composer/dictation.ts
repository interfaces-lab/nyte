import { useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import type { ExpoSpeechRecognitionErrorCode } from "expo-speech-recognition";

const WAVEFORM_LEVELS = 8;

const PERMISSION_OFF = "Microphone or speech recognition permission is off. Enable it in Settings.";

/** How a start went: listening, not tried because the screen left or it already listens, or refused. */
export type DictationStart =
  | { readonly kind: "started" }
  | { readonly kind: "skipped" }
  | { readonly kind: "refused"; readonly reason: string };

const SKIPPED: DictationStart = { kind: "skipped" };

/**
 * Speech to text into the composer. Only the composer that started the recognizer listens to it,
 * and leaving the screen stops it. `onTranscript` gets the whole transcript so far; `onEnd` gets
 * why it ended, or undefined when it ended normally.
 */
export function useDictation({
  onTranscript,
  onEnd,
}: {
  onTranscript: (transcript: string) => void;
  onEnd: (failure: string | undefined) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<readonly number[]>([]);
  const focused = useRef(false);
  const listening = useRef(false);

  const finish = (failure: string | undefined) => {
    if (!listening.current) return;
    listening.current = false;
    setRecording(false);
    onEnd(failure);
  };

  useSpeechRecognitionEvent("result", (event) => {
    if (listening.current) onTranscript(event.results[0]?.transcript ?? "");
  });
  useSpeechRecognitionEvent("volumechange", (event) => {
    if (!listening.current) return;
    setLevels((current) => [...current.slice(1 - WAVEFORM_LEVELS), event.value]);
  });
  useSpeechRecognitionEvent("end", () => finish(undefined));
  useSpeechRecognitionEvent("error", (event) => finish(dictationFailure(event.error)));

  useFocusEffect(() => {
    focused.current = true;

    return () => {
      focused.current = false;

      if (!listening.current) return;
      ExpoSpeechRecognitionModule.abort();
      finish(undefined);
    };
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- elapsed-time interval while recording; recognizer events stop it
  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);

    return () => clearInterval(timer);
  }, [recording]);

  const start = async (): Promise<DictationStart> => {
    if (!focused.current || listening.current) return SKIPPED;

    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      return { kind: "refused", reason: "Speech recognition isn't available on this device." };
    }

    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();

    if (!permission.granted) return { kind: "refused", reason: PERMISSION_OFF };

    if (!focused.current) return SKIPPED;
    listening.current = true;
    setLevels([]);
    setElapsed(0);
    setRecording(true);

    try {
      ExpoSpeechRecognitionModule.start({
        interimResults: true,
        continuous: true,
        addsPunctuation: true,
        volumeChangeEventOptions: { enabled: true, intervalMillis: 120 },
      });
    } catch (cause) {
      listening.current = false;
      setRecording(false);

      throw cause;
    }

    return { kind: "started" };
  };

  const stop = () => {
    if (listening.current) ExpoSpeechRecognitionModule.stop();
  };

  const abort = () => {
    if (!listening.current) return;
    ExpoSpeechRecognitionModule.abort();
    finish(undefined);
  };

  return { recording, elapsed, levels, start, stop, abort };
}

function dictationFailure(code: ExpoSpeechRecognitionErrorCode): string | undefined {
  switch (code) {
    case "aborted":
      return undefined;
    case "not-allowed":
    case "service-not-allowed":
      return PERMISSION_OFF;
    case "no-speech":
    case "speech-timeout":
      return "Didn't catch that. Try again.";
    case "network":
      return "Dictation needs a connection right now.";
    case "audio-capture":
    case "interrupted":
      return "The microphone wasn't available. Try again.";
    case "busy":
      return "Dictation is already running.";
    case "too-many-requests":
      return "Too many dictation requests. Wait a moment, then try again.";
    case "language-not-supported":
      return "Dictation doesn't support this language.";
    case "bad-grammar":
    case "client":
    case "unknown":
      return "Dictation isn't available here.";
    default: {
      const exhaustive: never = code;

      return exhaustive;
    }
  }
}

export function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);

  return `${String(minutes)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A waveform bar's height in points for a recognizer volume level, which runs from -2 to 10. */
export function waveHeight(level: number): number {
  return 2 + Math.min(1, Math.max(0, (level + 2) / 12)) * 12;
}
