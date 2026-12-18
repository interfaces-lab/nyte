import { Button } from "@nyte-ai/ui/button";
import { Card } from "@nyte-ai/ui/card";
import { Meter } from "@nyte-ai/ui/meter";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <Card
      title="Storage"
      description="Snapshots kept on this machine"
      actions={<Button size="sm">Clean Up</Button>}
      xstyle={styles.root}
    >
      <Meter.Root value={62}>
        <div {...props(styles.head)}>
          <Meter.Label>6.2 GB of 10 GB</Meter.Label>
          <Meter.Value />
        </div>
        <Meter.Track>
          <Meter.Indicator />
        </Meter.Track>
      </Meter.Root>
    </Card>
  );
}

const styles = create({
  root: { width: "100%", maxWidth: 360 },
  head: { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: space.s3 },
});
