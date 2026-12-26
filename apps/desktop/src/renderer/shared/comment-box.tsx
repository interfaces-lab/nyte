import { Button } from "@nyte-ai/ui/button";
import { Textarea } from "@nyte-ai/ui/input";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { ADD_TO_CHAT_LABEL, addToChat, NO_CHAT, onceChatOpens } from "./add-to-chat.ts";

export interface CommentLines {
  readonly side: "new" | "old";
  readonly start: number;
  readonly end: number;
}

export function addCommentToChat({
  path,
  lines,
  code,
  words,
}: {
  readonly path: string;
  readonly lines: CommentLines;
  readonly code: string;
  readonly words: string;
}): boolean {
  if (words.trim() === "") return false;
  const added = addToChat({
    reference: {
      kind: "excerpt",
      source: { kind: "diff", path, ...lines, comment: words.trim() },
      text: code.replace(/\r?\n$/u, ""),
    },
  });

  if (!added) {
    const said = toast.add({
      type: "error",
      title: "Couldn’t add the comment",
      description: NO_CHAT,
    });

    onceChatOpens(() => toast.close(said));
  }

  return added;
}

export function CommentBox({
  lines,
  initialWords,
  onWords,
  onCancel,
  onSend,
}: {
  readonly lines: CommentLines;
  readonly initialWords: string;
  readonly onWords: (words: string) => void;
  readonly onCancel: () => void;
  readonly onSend: (words: string) => void;
}): ReactElement {
  const [words, setWords] = useState(initialWords);
  const { start, end, side } = lines;
  const where =
    start === end ? `on line ${String(start)}` : `on lines ${String(start)}–${String(end)}`;

  return (
    <div {...props(styles.row)}>
      <div {...props(styles.box, hairline.controlRing)}>
        <div {...props(styles.head)}>
          <span {...props(text.sm, styles.author)}>You</span>
          <span {...props(text.sm, styles.place)}>
            {side === "old" ? `${where}, before the change` : where}
          </span>
        </div>
        <Textarea
          variant="bare"
          rows={2}
          autoFocus
          aria-label="Comment"
          placeholder="Comment for the agent"
          value={words}
          onChange={(event) => {
            onWords(event.target.value);
            setWords(event.target.value);
          }}
          xstyle={styles.input}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onCancel();
            } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onSend(words);
            }
          }}
        />
        <div {...props(styles.actions)}>
          <Button size="xs" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="xs"
            variant="solid"
            tone="primary"
            disabled={words.trim() === ""}
            onClick={() => onSend(words)}
          >
            {ADD_TO_CHAT_LABEL}
          </Button>
        </div>
      </div>
    </div>
  );
}

const styles = create({
  row: {
    paddingBlockStart: space.s1_5,
    paddingBlockEnd: space.s2,
    paddingInlineStart: space.s2,
    paddingInlineEnd: space.s4,
    fontFamily: type.fontSans,
    whiteSpace: "normal",
  },
  box: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    maxWidth: 480,
    paddingBlock: space.s2,
    paddingInline: space.s3,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
  },
  head: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    columnGap: space.s1_5,
  },
  author: {
    flexShrink: 0,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  input: {
    width: "100%",
    minWidth: 0,
  },
  place: {
    color: role.contentTertiary,
  },
  actions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: space.s1,
  },
});
