import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import type { RefObject } from "react";
import { focusedElement, keyOwner } from "../lib/focus-owner.ts";
import type { ComposerFocus } from "./composer.tsx";

function focusOnPageOrPaneFrame(): boolean {
  const active = focusedElement();

  return active === null || active === document.body || active.hasAttribute("data-nyte-pane");
}

/**
 * A key typed or pasted while nothing else takes keys goes to the composer: it takes focus on
 * keydown, so the character or the paste lands in it. Space does so only from the page or a pane's
 * own frame, as a focused button or transcript uses it.
 */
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
