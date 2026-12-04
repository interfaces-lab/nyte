import { useEffect } from "react";

/** Runs `effect` once when the component mounts, and its cleanup when it unmounts. */
export function useMountEffect(effect: () => void | (() => void)): void {
  // oxlint-disable-next-line nyte-code/no-direct-effect, react-hooks/exhaustive-deps -- the hatch itself
  useEffect(effect, []);
}
