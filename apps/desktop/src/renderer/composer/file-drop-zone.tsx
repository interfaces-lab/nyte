import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import { bindComposerFileDrop } from "./file-drop.ts";
import type { ComposerFile } from "./file-drop.ts";

export function FileDrop({
  element,
  onFiles,
}: {
  readonly element: HTMLElement;
  readonly onFiles: (files: readonly ComposerFile[]) => void;
}): null {
  const drop = useEffectEvent(onFiles);

  useMountEffect(() => bindComposerFileDrop({ element, onFiles: drop }));

  return null;
}
