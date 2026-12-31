import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Textarea } from "@nyte-ai/ui/input";
import { Popover } from "@nyte-ai/ui/popover";
import { gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { ADD_TO_CHAT_LABEL } from "../shared/add-to-chat.ts";

const styles = create({
  popup: { display: "flex", width: 300, flexDirection: "column", gap: gap.stack },
  input: { width: "100%", minWidth: 0 },
  actions: { display: "flex", justifyContent: "flex-end", gap: space.s1 },
});

export function CommentPopover({
  at,
  onComment,
  onClose,
}: {
  readonly at: () => DOMRect;
  readonly onComment: (comment: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [words, setWords] = useState("");
  const comment = words.trim();

  return (
    <Popover.Root
      open
      onOpenChange={(open, { reason }) => {
        if (!open && (reason === "escape-key" || comment === "")) onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner anchor={{ getBoundingClientRect: at }} side="bottom" sideOffset={6}>
          <Popover.Popup aria-label="Comment on the page" xstyle={styles.popup}>
            <Textarea
              variant="bare"
              rows={2}
              autoFocus
              aria-label="Comment"
              placeholder="Comment for the agent"
              value={words}
              onChange={(event) => setWords(event.target.value)}
              xstyle={styles.input}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();

                if (comment !== "") onComment(comment);
              }}
            />
            <div {...props(styles.actions)}>
              <Button size="xs" onClick={onClose}>
                Cancel
              </Button>
              <Button
                size="xs"
                variant="solid"
                tone="primary"
                disabled={comment === ""}
                onClick={() => onComment(comment)}
              >
                {ADD_TO_CHAT_LABEL}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
