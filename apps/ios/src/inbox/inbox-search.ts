import { useRef, useState } from "react";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const DEBOUNCE_MS = 250;

/** The Search tab's field: the text the list asks for, a moment after typing stops. */
export interface InboxSearch {
  readonly query: string;
  readonly type: (text: string) => void;
  readonly cancel: () => void;
}

export function useInboxSearch(): InboxSearch {
  const [query, setQuery] = useState("");
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(pending.current));

  return {
    query,
    type: (text) => {
      clearTimeout(pending.current);
      pending.current = setTimeout(() => setQuery(text.trim()), DEBOUNCE_MS);
    },
    cancel: () => {
      clearTimeout(pending.current);
      setQuery("");
    },
  };
}
