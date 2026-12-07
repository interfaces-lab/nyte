import { Bubble, BubbleContent, BubbleGroup } from "@nyte-ai/ui/bubble";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <BubbleGroup {...props(styles.group)}>
      <Bubble align="end" {...props(styles.end)}>
        <BubbleContent {...props(styles.prompt)}>Inspect the latest change.</BubbleContent>
      </Bubble>
      <Bubble align="start" {...props(styles.start)}>
        <BubbleContent {...props(styles.reply)}>
          Found an unused import in server/router.go.
        </BubbleContent>
      </Bubble>
    </BubbleGroup>
  );
}

const styles = create({
  group: { display: "flex", flexDirection: "column", gap: 8, width: 320 },
  start: { alignSelf: "flex-start" },
  end: { alignSelf: "flex-end" },
  prompt: {
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: 12,
    backgroundColor: role.fillTertiary,
  },
  reply: {
    paddingBlock: 8,
    paddingInline: 12,
    borderRadius: 12,
    backgroundColor: role.bgBase,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
  },
});
