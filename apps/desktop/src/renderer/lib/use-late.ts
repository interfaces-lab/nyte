import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";

/** Whether a wait has gone on for `ms`: since the component is up, unless it began at `since`. */
export function useLate(ms = 1000, since?: number): boolean {
  const [end] = useState(() => (since ?? Date.now()) + ms);
  const [late, setLate] = useState(() => Date.now() >= end);

  useMountEffect(() => {
    const timer = setTimeout(() => setLate(true), end - Date.now());

    return () => clearTimeout(timer);
  });

  return late;
}
