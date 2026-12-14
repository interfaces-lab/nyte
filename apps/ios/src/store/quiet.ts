import { useEffectEvent } from "react";
import { AppState } from "react-native";
import { useNavigation } from "expo-router";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const savers = new Set<() => void>();

AppState.addEventListener("change", (state) => {
  if (state === "active") return;

  for (const save of savers) save();
});

/** Runs `save` each time the app leaves the foreground, until the returned function stops it. */
export function saveWhenBackgrounded(save: () => void): () => void {
  const saver = () => save();
  savers.add(saver);

  return () => savers.delete(saver);
}

/**
 * Runs `save` at the screen's quiet moments: when it loses focus or unmounts, and when the app
 * leaves the foreground. MMKV writes synchronously, so a save made as the app goes to the
 * background is on disk before iOS suspends it. `save` sees the latest render's values.
 */
export function useSaveWhenQuiet(save: () => void): void {
  const navigation = useNavigation();
  const saveLatest = useEffectEvent(save);

  useMountEffect(() => {
    const saver = () => saveLatest();
    savers.add(saver);
    const stopBlur = navigation.addListener("blur", saver);

    return () => {
      savers.delete(saver);
      stopBlur();
      saveLatest();
    };
  });
}
