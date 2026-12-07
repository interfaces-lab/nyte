import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { create, props } from "@stylexjs/stylex";

const panels = [
  {
    value: "overview",
    label: "Overview",
    body: "Three agents active across main and feat/table-footer. Two runs completed without errors.",
  },
  {
    value: "sessions",
    label: "Sessions",
    body: "14 sessions ran in the last 24 hours, spending 1.6M tokens across Claude Sonnet and GPT-5.",
  },
  {
    value: "diffs",
    label: "Diffs",
    body: "12 files changed with 248 additions and 91 deletions waiting for review before merge.",
  },
] as const;

export function Component() {
  return (
    <Tabs.Root variant="segmented" defaultValue="overview" xstyle={styles.root}>
      <Tabs.List aria-label="Workspace" xstyle={styles.list}>
        {panels.map((panel) => (
          <Tabs.Tab key={panel.value} value={panel.value}>
            {panel.label}
          </Tabs.Tab>
        ))}
      </Tabs.List>
      {panels.map((panel) => (
        <Tabs.Panel key={panel.value} value={panel.value}>
          <div {...props(styles.card)}>{panel.body}</div>
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  );
}

const styles = create({
  root: { display: "flex", flexDirection: "column", gap: space.s3, width: "100%" },
  list: { alignSelf: "flex-start" },
  card: {
    paddingBlock: space.s3,
    paddingInline: space.s4,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: role.strokeTertiary,
    borderRadius: radius.control,
    backgroundColor: role.bgBase,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
});
