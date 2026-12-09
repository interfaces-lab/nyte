import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@nyte-ai/ui/message-scroller";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

const messages = [
  { id: "m1", text: "Check the failing parser test in packages/core." },
  { id: "m2", text: "Running vitest on parser.test.ts." },
  { id: "m3", text: "Found a regression in fenced code block tokenization." },
  { id: "m4", text: "Updated the closing fence matcher to ignore trailing spaces." },
  { id: "m5", text: "All 42 parser tests pass." },
  { id: "m6", text: "Check the markdown renderer snapshots too." },
  { id: "m7", text: "Snapshots match with no diff." },
];

export function Component() {
  return (
    <MessageScrollerProvider autoScroll>
      <MessageScroller {...props(styles.root)}>
        <MessageScrollerViewport {...props(styles.viewport)}>
          <MessageScrollerContent {...props(styles.content)}>
            {messages.map((message) => (
              <MessageScrollerItem key={message.id} messageId={message.id} {...props(styles.item)}>
                {message.text}
              </MessageScrollerItem>
            ))}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton {...props(styles.button)} />
      </MessageScroller>
    </MessageScrollerProvider>
  );
}

const styles = create({
  root: { position: "relative", width: 340 },
  viewport: {
    height: 180,
    overflowY: "auto",
    padding: space.s3,
    borderRadius: 10,
    backgroundColor: role.bgBase,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
  },
  content: { display: "flex", flexDirection: "column", gap: space.s2 },
  item: {
    paddingBlock: space.s1_5,
    paddingInline: space.s2_5,
    borderRadius: 8,
    backgroundColor: role.fillTertiary,
  },
  button: { position: "absolute", insetInlineEnd: 12, insetBlockEnd: 12 },
});
