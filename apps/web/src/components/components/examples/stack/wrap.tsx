import { Stack } from "@nyte-ai/ui/stack";
import { Toggle } from "@nyte-ai/ui/toggle";
import { create } from "@stylexjs/stylex";

const labels = ["bug", "design", "desktop", "good first issue", "needs review", "web"];

export function Component() {
  return (
    <Stack
      direction="row"
      gap={1}
      wrap
      aria-label="Filter by label"
      role="group"
      xstyle={styles.root}
    >
      {labels.map((label) => (
        <Toggle key={label} size="sm" pill defaultPressed={label === "design"}>
          {label}
        </Toggle>
      ))}
    </Stack>
  );
}

const styles = create({
  root: { width: 240 },
});
