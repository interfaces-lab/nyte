import { useRef, useState } from "react";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const DEBOUNCE_MS = 250;

/** The Inbox's search: the text the list asks for, a moment after typing stops, and whether the field is in use. */
export interface InboxSearch {
  readonly query: string;
  readonly searching: boolean;
  readonly begin: () => void;
  readonly type: (text: string) => void;
  readonly cancel: () => void;
}

export function useInboxSearch(): InboxSearch {
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(pending.current));

  return {
    query,
    searching,
    begin: () => setSearching(true),
    type: (text) => {
      clearTimeout(pending.current);
      pending.current = setTimeout(() => setQuery(text.trim()), DEBOUNCE_MS);
    },
    cancel: () => {
      clearTimeout(pending.current);
      setQuery("");
      setSearching(false);
    },
  };
}
