import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Tabs.Root defaultValue="overview" xstyle={styles.root}>
      <Tabs.List aria-label="Session">
        <Tabs.Tab value="overview">Overview</Tabs.Tab>
        <Tabs.Tab value="activity">Activity</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="overview">
        <div {...props(text.base, styles.card)}>
          Three heads active across the workspace, two running.
        </div>
      </Tabs.Panel>
      <Tabs.Panel value="activity">
        <div {...props(text.base, styles.card)}>
          Last build finished 2 minutes ago on feat/display-polish.
        </div>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

const styles = create({
  root: { display: "flex", flexDirection: "column", gap: space.s3, width: "100%" },
  card: {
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
