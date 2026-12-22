import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import type { RefObject } from "react";
import { receiveChatExcerpts } from "../shared/add-to-chat.ts";
import type { ComposerEditorHandle } from "./editor.tsx";

export function ReceiveExcerpts({
  input,
}: {
  readonly input: RefObject<ComposerEditorHandle | null>;
}): null {
  useMountEffect(() =>
    receiveChatExcerpts((excerpt) => {
      const composer = input.current;
      const element = composer?.readElement();

      if (composer === null || element == null) return false;

      if ("reference" in excerpt) composer.insertReference(excerpt.reference);

      if (excerpt.image === undefined) return element;

      return composer
        .attachFiles([{ file: excerpt.image, kind: "file" }], excerpt.signal)
        .then(() => element);
    }),
  );

  return null;
}
