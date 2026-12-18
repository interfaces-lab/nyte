import { Button } from "@nyte-ai/ui/button";
import { Stack } from "@nyte-ai/ui/stack";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Stack gap={3} xstyle={styles.root}>
      <Stack gap={1}>
        <span {...props(text.base, styles.title)}>Delete branch</span>
        <span {...props(text.sm, styles.description)}>
          This removes the branch and its 4 commits from this machine.
        </span>
      </Stack>
      <Stack direction="row" gap={2} justify="end">
        <Button variant="outline">Cancel</Button>
        <Button variant="solid" tone="danger">
          Delete Branch
        </Button>
      </Stack>
    </Stack>
  );
}

const styles = create({
  root: { width: 320 },
  title: { color: role.contentPrimary, fontWeight: type.weightSemibold },
  description: { color: role.contentSecondary },
});
