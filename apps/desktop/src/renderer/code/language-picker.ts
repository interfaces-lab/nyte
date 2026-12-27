import { useRef, useState } from "react";
import { focusedElement } from "../lib/focus-owner.ts";

/** Select Language Mode for the file in front: open for the file it was opened for only, and giving the focus back to where it was opened from. */
export function useLanguagePicker(
  path: string | null,
  focusBack: (held: Element | null) => HTMLElement | boolean,
) {
  const [shownFor, setShownFor] = useState<string | null>(null);
  const from = useRef<Element | null>(null);

  if (shownFor !== null && shownFor !== path) setShownFor(null);

  const show = (held: Element | null): void => {
    from.current = held;
    setShownFor(path);
  };

  return {
    show,
    props: {
      languageOpen: shownFor !== null && shownFor === path,
      onLanguageOpenChange: (open: boolean) => (open ? show(focusedElement()) : setShownFor(null)),
      languageReturnFocus: () => focusBack(from.current),
    },
  };
}
