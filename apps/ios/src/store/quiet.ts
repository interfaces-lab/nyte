import { useEffectEvent } from "react";
import { AppState } from "react-native";
import { useNavigation } from "expo-router";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const savers = new Set<() => void>();

AppState.addEventListener("change", (state) => {
  if (state === "active") return;

  for (const save of savers) save();
});

export function saveWhenBackgrounded(save: () => void): () => void {
  const saver = () => save();
  savers.add(saver);

  return () => savers.delete(saver);
}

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
