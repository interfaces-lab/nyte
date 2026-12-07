import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { create, props } from "@stylexjs/stylex";

const panels = [
  {
    value: "models",
    label: "Models",
    body: "Claude Sonnet handled 62% of turns this week, followed by GPT-5 at 28% and Gemini Pro at 10%.",
  },
  {
    value: "tools",
    label: "Tools",
    body: "418 file reads, 94 edits, and 63 test runs completed with zero denied permission prompts.",
  },
  {
    value: "folders",
    label: "Folders",
    body: "Most edits landed in packages/ui and apps/web across four active feature branches.",
  },
] as const;

export function Component() {
  return (
    <Tabs.Root variant="underline" defaultValue="models" xstyle={styles.root}>
      <Tabs.List aria-label="Breakdown">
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
