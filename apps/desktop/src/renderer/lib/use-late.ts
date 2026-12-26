import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useState } from "react";

const LATE_MS = 1000;

/** Whether the component has been up for a second, which is when a wait is worth showing. */
export function useLate(): boolean {
  const [late, setLate] = useState(false);

  useMountEffect(() => {
    const timer = setTimeout(() => setLate(true), LATE_MS);

    return () => clearTimeout(timer);
  });

  return late;
}
