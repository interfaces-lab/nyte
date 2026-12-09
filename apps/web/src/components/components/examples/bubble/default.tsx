import { Bubble, BubbleContent, BubbleGroup } from "@nyte-ai/ui/bubble";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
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
  group: { display: "flex", flexDirection: "column", gap: space.s2, width: 320 },
  start: { alignSelf: "flex-start" },
  end: { alignSelf: "flex-end" },
  prompt: {
    paddingBlock: space.s2,
    paddingInline: space.s3,
    borderRadius: 12,
    backgroundColor: role.fillTertiary,
  },
  reply: {
    paddingBlock: space.s2,
    paddingInline: space.s3,
    borderRadius: 12,
    backgroundColor: role.bgBase,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
  },
});
