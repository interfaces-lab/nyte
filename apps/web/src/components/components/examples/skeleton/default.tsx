import { Skeleton } from "@nyte-ai/ui/skeleton";
import { Stack } from "@nyte-ai/ui/stack";
import { create } from "@stylexjs/stylex";

export function Component() {
  return (
    <Skeleton.Group label="Loading message">
      <Stack gap={3} xstyle={styles.root}>
        <Skeleton variant="block" height={56} />
        <Stack gap={2}>
          <Skeleton width="92%" />
          <Skeleton width="84%" />
          <Skeleton width="61%" />
        </Stack>
      </Stack>
    </Skeleton.Group>
  );
}

const styles = create({ root: { width: 320 } });
