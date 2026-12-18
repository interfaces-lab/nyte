import { Divider } from "@nyte-ai/ui/divider";
import { Stack } from "@nyte-ai/ui/stack";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Stack gap={3} xstyle={styles.root}>
      <Stack gap={1}>
        <span {...props(text.base, styles.title)}>Pull request #482</span>
        <span {...props(text.sm, styles.detail)}>Ready to merge, 3 approvals</span>
      </Stack>
      <Divider />
      <span {...props(text.sm, styles.detail)}>12 files changed, 240 lines added</span>
    </Stack>
  );
}

const styles = create({
  root: { width: 320 },
  title: { color: role.contentPrimary, fontWeight: type.weightSemibold },
  detail: { color: role.contentSecondary },
});
