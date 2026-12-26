import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import type { RefObject } from "react";
import { focusedElement, keyOwner } from "../lib/focus-owner.ts";
import type { ComposerFocus } from "./composer.tsx";

function focusOnPageOrPaneFrame(): boolean {
  const active = focusedElement();

  return active === null || active === document.body || active.hasAttribute("data-nyte-pane");
}

export function EscapeToStop({ onStop }: { readonly onStop: () => void }): null {
  const stop = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) {
      return;
    }

    if (!focusOnPageOrPaneFrame()) return;
    event.preventDefault();
    onStop();
  });

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => stop(event);
    window.addEventListener("keydown", listener);

    return () => window.removeEventListener("keydown", listener);
  });

  return null;
}

export function TypeToCompose({
  input,
  mac,
}: {
  readonly input: RefObject<ComposerFocus | null>;
  readonly mac: boolean;
}): null {
  useMountEffect(() => {
    const route = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;

      if (keyOwner() !== undefined) return;
      const command = mac ? event.metaKey : event.ctrlKey;
      const paste = command && !event.shiftKey && event.key.toLowerCase() === "v";
      const typed =
        !event.ctrlKey &&
        !event.metaKey &&
        event.key.length === 1 &&
        (event.key !== " " || focusOnPageOrPaneFrame());

      if (paste || typed) input.current?.focus({ preventScroll: true });
    };

    window.addEventListener("keydown", route);

    return () => window.removeEventListener("keydown", route);
  });

  return null;
}
