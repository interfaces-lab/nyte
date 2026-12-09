import { Meter } from "@nyte-ai/ui/meter";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Meter.Root value={64} xstyle={styles.root}>
      <div {...props(styles.head)}>
        <Meter.Label>Context window</Meter.Label>
        <Meter.Value />
      </div>
      <Meter.Track>
        <Meter.Indicator />
      </Meter.Track>
    </Meter.Root>
  );
}

const styles = create({
  root: { width: 240 },
  head: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: space.s3 },
});
