import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Suspense, use, useDeferredValue, useState } from "react";
import type { ReactElement } from "react";
import { clampCanvasHeight, CANVAS_DEFAULT_HEIGHT } from "@nyte-ai/canvas/protocol";
import { CanvasFrame } from "./canvas-frame.tsx";
import { useTranscriptScope } from "../chat/transcript-context.ts";

interface Held {
  readonly key: string;
  readonly read: Promise<CanvasDrawn | undefined>;
}

const styles = create({
  standIn: { marginBlock: space.s2_5 },
  missing: { marginBlock: space.s2_5, color: role.contentSecondary },
  superseded: {
    marginBlock: space.s1_5,
    color: role.contentSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

/**
 * NEW GLUE: a version of a canvas the agent drew, shown in the transcript at the tool call that
 * drew it. Only the latest version is live; one the agent has since updated is a line that points
 * to the newer one, with no frame mounted.
 */
export function TranscriptCanvasView({ view }: { readonly view: CanvasView }): ReactElement | null {
  if (view.version < view.latest) {
    return (
      <p {...props(text.sm, styles.superseded)}>
        {view.title}: updated to version {view.latest} below
      </p>
    );
  }

  return <LiveCanvas view={view} />;
}

function LiveCanvas({ view }: { readonly view: CanvasView }): ReactElement | null {
  const canvases = useTranscriptScope()?.canvases;
  const shown = useDeferredValue(view);
  const key = `${shown.canvas}@${String(shown.version)}`;
  const [held, setHeld] = useState<Held | undefined>();
  let read = held?.key === key ? held.read : undefined;

  if (canvases === undefined) return null;

  if (read === undefined) {
    read = canvases.read(shown.canvas, shown.version).catch(() => undefined);
    setHeld({ key, read });
  }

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
      <DrawnCanvas read={read} />
    </Suspense>
  );
}

function DrawnCanvas({ read }: { readonly read: Promise<CanvasDrawn | undefined> }): ReactElement {
  const drawn = use(read);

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
