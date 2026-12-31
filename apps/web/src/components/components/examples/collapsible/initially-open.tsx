import { Collapsible } from "@nyte-ai/ui/collapsible";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Collapsible.Root defaultOpen xstyle={styles.root}>
      <Collapsible.Trigger xstyle={text.base}>
        <Collapsible.Chevron />
        Session environment
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <div {...props(text.base, styles.card)}>
          Branch feat/display-polish on node 22.14 with pnpm 12.26.0.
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
