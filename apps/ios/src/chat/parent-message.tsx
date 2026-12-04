import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { cards, radii, space, textStyles, tokens } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { Markdown } from "./markdown.tsx";
import { transcript } from "./transcript-sizes.ts";

/** In a subagent's chat, a message its parent agent wrote: a pale block on the left, never the person's bubble. */
export function ParentMessage({ text }: { text: string }) {
  const parent = useActiveChat().parent;

  return (
    <Inset end="text">
      <html.div style={styles.block}>
        <html.span style={textStyles.meta}>{`${parent?.name ?? "Parent agent"} asks`}</html.span>
        {/\S/u.test(text) ? <Markdown text={text} copyMessage /> : null}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  block: {
    display: "flex",
    flexDirection: "column",
    gap: cards.headerGap,
    paddingTop: transcript.bubbleBlock,
    paddingBottom: space.slot,
    paddingInline: space.gutter,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
});
