import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Suspense, use, useDeferredValue } from "react";
import type { ReactElement } from "react";
import { clampCanvasHeight, CANVAS_DEFAULT_HEIGHT } from "@nyte-ai/canvas/protocol";
import { CanvasFrame } from "./canvas-frame.tsx";
import { useTranscriptScope } from "../chat/transcript-context.ts";
import type { ChatCanvases } from "./canvas-context.ts";

const styles = create({
  standIn: { marginBlock: space.s2_5 },
  missing: { marginBlock: space.s2_5, color: role.contentSecondary },
});

const reads = new Map<string, Promise<CanvasDrawn | undefined>>();

function readDrawn(canvases: ChatCanvases, view: CanvasView): Promise<CanvasDrawn | undefined> {
  const canvas = `${canvases.chat}/${view.canvas}@`;
  const key = `${canvas}${String(view.revision)}`;
  const known = reads.get(key);

  if (known !== undefined) return known;

  for (const older of reads.keys()) if (older.startsWith(canvas)) reads.delete(older);
  const read = canvases.read(view.canvas).catch(() => undefined);
  reads.set(key, read);

  return read;
}

/**
 * NEW GLUE: a canvas the agent drew, shown in the transcript at the tool call that first drew
 * it. A canvas drawn again by its ID keeps showing the last revision until the next one is read.
 */
export function TranscriptCanvasView({ view }: { readonly view: CanvasView }): ReactElement | null {
  const canvases = useTranscriptScope()?.canvases;
  const shown = useDeferredValue(view);

  if (canvases === undefined) return null;

  return (
    <Suspense
      fallback={
        <div
          aria-hidden="true"
          {...props(styles.standIn)}
          style={{ height: clampCanvasHeight(view.height ?? CANVAS_DEFAULT_HEIGHT) }}
        />
      }
    >
      <DrawnCanvas canvases={canvases} view={shown} />
    </Suspense>
  );
}

function DrawnCanvas({
  canvases,
  view,
}: {
  readonly canvases: ChatCanvases;
  readonly view: CanvasView;
}): ReactElement {
  const drawn = use(readDrawn(canvases, view));

  if (drawn === undefined) {
    return <p {...props(text.sm, styles.missing)}>This canvas couldn’t be loaded.</p>;
  }

  return (
    <CanvasFrame
      state={{
        runtime: drawn.runtime,
        code: drawn.code,
        title: drawn.title,
        height: drawn.height ?? null,
      }}
    />
  );
}
