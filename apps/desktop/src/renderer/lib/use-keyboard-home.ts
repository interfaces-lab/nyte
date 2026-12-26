import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffect, useEffectEvent, useRef } from "react";
import { focusIfLost } from "./focus-owner.ts";

export function useKeyboardHome(focusHome: () => void, shown: string): void {
  const held = useRef<Element | undefined>(undefined);
  const goHome = useEffectEvent(() => {
    if (held.current?.isConnected !== true) focusHome();
  });

  useMountEffect(() => {
    const hold = (event: FocusEvent): void => {
      if (event.target instanceof Element) held.current = event.target;
    };

    window.addEventListener("focusin", hold);

    return () => window.removeEventListener("focusin", hold);
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the control that had the keyboard can go with what the window shows, on a change from the server too
  useEffect(() => focusIfLost(() => goHome()), [shown]);
}
