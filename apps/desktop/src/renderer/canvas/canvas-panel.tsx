import type { Connection } from "@nyte-ai/sdk/connect";
import type { CanvasDrawn, IdChat } from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Suspense, useState } from "react";
import type { ReactElement } from "react";
import { readCanvas, saveCanvas } from "./canvas-states.ts";
import { DrawnCanvas } from "./transcript-canvas.tsx";

interface Held {
  readonly key: string;
  readonly read: Promise<CanvasDrawn | undefined>;
}

const styles = create({
  panel: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingInline: space.s4,
  },
  hidden: { display: "none" },
});

export function CanvasPanel({
  connection,
  chat,
  canvas,
  version,
  visible,
}: {
  readonly connection: Connection;
  readonly chat: IdChat;
  readonly canvas: string;
  readonly version: number;
  readonly visible: boolean;
}): ReactElement {
  const key = `${chat}/${canvas}@${String(version)}`;
  const [held, setHeld] = useState<Held | undefined>();
  let read = held?.key === key ? held.read : undefined;

  if (read === undefined) {
    read = readCanvas(connection, { chat, canvas, version }).catch(() => undefined);
    setHeld({ key, read });
  }

  return (
    <div {...props(styles.panel, !visible && styles.hidden)}>
      <Suspense fallback={null}>
        <DrawnCanvas
          read={read}
          chat={chat}
          save={(drawnCanvas, drawnVersion, changes) =>
            saveCanvas(connection, { chat, canvas: drawnCanvas, version: drawnVersion }, changes)
          }
        />
      </Suspense>
    </div>
  );
}
