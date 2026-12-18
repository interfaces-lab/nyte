import { Banner } from "@nyte-ai/ui/banner";
import { Button } from "@nyte-ai/ui/button";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.pane)}>
      <Banner
        action={
          <Button size="sm" variant="outline" icon="refresh">
            Restart
          </Button>
        }
      >
        Shell exited with code 1
      </Banner>
    </div>
  );
}

const styles = create({ pane: { width: 420 } });
