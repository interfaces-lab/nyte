import type { CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";
import { create, props } from "@stylexjs/stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Suspense, use, useDeferredValue, useState } from "react";
import type { ReactElement } from "react";
import { clampCanvasHeight, CANVAS_DEFAULT_HEIGHT, readState } from "@nyte-ai/canvas/protocol";
import type { CanvasState } from "@nyte-ai/canvas/protocol";
import type { CanvasSave } from "./canvas-context.ts";
import { CanvasFrame } from "./canvas-frame.tsx";
import { PaneAction } from "../shell/pane-chrome.tsx";
import { useTranscriptScope } from "../chat/transcript-context.ts";

interface Held {
  readonly key: string;
  readonly read: Promise<CanvasDrawn | undefined>;
}

const styles = create({
  standIn: { marginBlock: space.s2_5 },
  live: { display: "flex", flexDirection: "column", marginBlockStart: space.s2_5 },
  header: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    minWidth: 0,
    color: role.contentSecondary,
  },
  title: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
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

function CanvasHeader({
  view,
  pin,
}: {
  readonly view: CanvasView;
  readonly pin: ((canvas: string, version: number) => void) | undefined;
}): ReactElement {
  return (
    <div {...props(text.sm, styles.header)}>
      <span {...props(styles.title)}>
        {view.version > 1 ? `${view.title}, version ${String(view.version)}` : view.title}
      </span>
      {pin !== undefined && (
        <PaneAction
          label="Pin in Workbench"
          icon="pin"
          onClick={() => pin(view.canvas, view.version)}
        />
      )}
    </div>
  );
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
    <div {...props(styles.live)}>
      <CanvasHeader view={view} pin={canvases.pin} />
      <Suspense
        fallback={
          <div
            aria-hidden="true"
            {...props(styles.standIn)}
            style={{ height: clampCanvasHeight(view.height ?? CANVAS_DEFAULT_HEIGHT) }}
          />
        }
      >
        <DrawnCanvas read={read} save={canvases.save} />
      </Suspense>
    </div>
  );
}

/** The canvas a read answers with, in a frame, or a line saying it couldn't be loaded. */
export function DrawnCanvas({
  read,
  save,
}: {
  readonly read: Promise<CanvasDrawn | undefined>;
  readonly save: CanvasSave;
}): ReactElement {
  const drawn = use(read);

  if (drawn === undefined) {
    return <p {...props(text.sm, styles.missing)}>This canvas couldn’t be loaded.</p>;
  }

  const saved = savedState(drawn);

  return (
    <CanvasFrame
      state={{
        runtime: drawn.runtime,
        code: drawn.code,
        title: drawn.title,
        height: drawn.height ?? null,
        ...(saved === undefined ? {} : { saved }),
      }}
      onSave={(state) => save(drawn.canvas, drawn.version, state)}
    />
  );
}

const savedStates = new WeakMap<CanvasDrawn, CanvasState | undefined>();

function savedState(drawn: CanvasDrawn): CanvasState | undefined {
  if (!savedStates.has(drawn)) savedStates.set(drawn, readState(drawn.state));

  return savedStates.get(drawn);
}
