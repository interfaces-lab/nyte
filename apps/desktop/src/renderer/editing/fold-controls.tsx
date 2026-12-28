import { Button } from "@nyte-ai/ui/button";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import type { CodeFolding } from "./code-folding.ts";
import { gutterSlot } from "./gutter-slots.ts";

/** The fold control in the gutter of each line a range starts on, for the lines drawn now. */
export function FoldControls({
  folding,
  mac,
}: {
  readonly folding: CodeFolding;
  readonly mac: boolean;
}): ReactElement | null {
  const { host, ranges, folded, drawn } = useSyncExternalStore(folding.subscribe, folding.get);

  if (host === undefined) return null;

  return createPortal(
    ranges
      .filter((range) => drawn.has(range.start + 1))
      .map((range) => {
        const shut = folded.has(range.start);
        const label = shut ? "Unfold" : "Fold";

        return (
          <div key={range.start} slot={gutterSlot("fold", range.start + 1)}>
            <Button
              size="2xs"
              variant="ghost"
              iconOnly
              tabIndex={-1}
              icon={shut ? "chevron-right" : "chevron-down"}
              aria-label={label}
              aria-expanded={!shut}
              title={`${label} (${mac ? "⌥⌘" : "Ctrl+Alt+"}${shut ? "]" : "["})`}
              onClick={() => folding.toggle(range.start)}
            />
          </div>
        );
      }),
    host,
  );
}
