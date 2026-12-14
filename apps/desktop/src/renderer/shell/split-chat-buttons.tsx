import { Button } from "@nyte-ai/ui/button";
import { SplitPreviewIcon } from "@nyte-ai/ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { titlebarStyles as styles } from "./titlebar.stylex.ts";

const SPLITS = [
  { side: "right", edge: "end", label: "Split Right", shift: false },
  { side: "down", edge: "bottom", label: "Split Down", shift: true },
] as const;

/**
 * The titlebar's Split Right and Split Down, the old `SplitChatButton`s: each opens a New Chat on
 * that edge of the chat pane, as ⌘D and ⇧⌘D do. They show while the tab has one pane; from two on,
 * each pane's header has them in its menu.
 */
export function SplitChatButtons({
  mac,
  onSplit,
}: {
  readonly mac: boolean;
  readonly onSplit: (edge: (typeof SPLITS)[number]["edge"]) => void;
}): ReactElement {
  return (
    <span role="group" aria-label="Split Chat" {...props(styles.splitGroup)}>
      {SPLITS.map((split) => (
        <span key={split.side} {...props(styles.actionTrack)}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  iconOnly
                  aria-label={split.label}
                  aria-keyshortcuts={`${mac ? "Meta" : "Control"}${split.shift ? "+Shift" : ""}+D`}
                  title={undefined}
                  onClick={() => onSplit(split.edge)}
                >
                  <SplitPreviewIcon side={split.side} />
                </Button>
              }
            />
            <TooltipContent
              shortcut={
                mac
                  ? [...(split.shift ? ["⇧"] : []), "⌘", "D"]
                  : ["Ctrl", ...(split.shift ? ["Shift"] : []), "D"]
              }
            >
              {split.label}
            </TooltipContent>
          </Tooltip>
        </span>
      ))}
    </span>
  );
}
