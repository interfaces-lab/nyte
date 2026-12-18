import { Banner } from "@nyte-ai/ui/banner";
import { Stack } from "@nyte-ai/ui/stack";
import { create } from "@stylexjs/stylex";
import { useState } from "react";

export function Component() {
  const [shown, setShown] = useState(true);

  return (
    <Stack gap={3} xstyle={styles.pane}>
      <Banner tone="info" icon="circle-info">
        TypeScript code intelligence needs a language server.
      </Banner>
      <Banner tone="warning" icon="warning">
        This folder isn't trusted, so its skills are off.
      </Banner>
      {shown && (
        <Banner
          tone="danger"
          icon="circle-x"
          onDismiss={() => setShown(false)}
          dismissLabel="Dismiss page error"
        >
          The page couldn't load: the server refused the connection.
        </Banner>
      )}
    </Stack>
  );
}

const styles = create({ pane: { width: 420 } });
