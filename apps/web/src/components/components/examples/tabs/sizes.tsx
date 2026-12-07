import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Tabs } from "@nyte-ai/ui/tabs";
import { create, props } from "@stylexjs/stylex";

const sizes = [
  { label: "Small", value: "sm" },
  { label: "Medium", value: "md" },
  { label: "Large", value: "lg" },
] as const;

export function Component() {
  return (
    <div {...props(styles.stack)}>
      {sizes.map((size) => (
        <Tabs.Root key={size.value} variant="segmented" size={size.value} defaultValue="overview">
          <Tabs.List aria-label={size.label}>
            <Tabs.Tab value="overview">{size.label}</Tabs.Tab>
            <Tabs.Tab value="sessions">Sessions</Tabs.Tab>
          </Tabs.List>
        </Tabs.Root>
      ))}
    </div>
  );
}

const styles = create({
  stack: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: space.s3,
  },
});
