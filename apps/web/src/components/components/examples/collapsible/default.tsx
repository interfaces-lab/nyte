import { Collapsible } from "@nyte-ai/ui/collapsible";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Collapsible.Root xstyle={styles.root}>
      <Collapsible.Trigger xstyle={text.base}>
        <Collapsible.Chevron />
        Tool permissions
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <div {...props(text.base, styles.card)}>
          Tools run without a confirmation prompt while this workspace is trusted.
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

const styles = create({
  root: { display: "flex", flexDirection: "column", width: "100%" },
  card: {
    marginBlockStart: space.s2,
    paddingBlock: space.s3,
    paddingInline: space.s4,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: role.strokeTertiary,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
    color: role.contentSecondary,
  },
});
