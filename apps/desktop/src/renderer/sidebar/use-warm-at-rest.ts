import type { IdChat } from "@nyte-ai/sdk/server";
import { useRef } from "react";

const WARM_AFTER_MS = 150;

export interface WarmAtRest {
  readonly rest: (chat: IdChat) => void;
  readonly leave: () => void;
}

export function useWarmAtRest(warm: ((chat: IdChat) => void) | undefined): WarmAtRest {
  const resting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const leave = (): void => {
    clearTimeout(resting.current);
    resting.current = undefined;
  };

  return {
    leave,
    rest: (chat) => {
      leave();
      if (warm !== undefined) resting.current = setTimeout(() => warm(chat), WARM_AFTER_MS);
    },
  };
}
