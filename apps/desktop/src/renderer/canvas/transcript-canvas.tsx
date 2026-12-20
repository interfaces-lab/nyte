import type { CanvasDraftView, CanvasDrawn, CanvasView } from "@nyte-ai/sdk/server";
import type { CanvasPart } from "@nyte-ai/sdk/view";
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
import type { DrawnCanvas as FrameState } from "./canvas-frame.tsx";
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
  drafting: { flexShrink: 0, color: role.contentTertiary },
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
 * NEW GLUE: a canvas the agent drew, shown in the transcript at the tool call that drew it. Only
 * the latest version is live; one the agent has since updated is a line that points to the newer
 * one, with no frame mounted. While the call runs, its draft streams into one frame, which then
 * loads the version the call kept.
 */
export function TranscriptCanvasView({ part }: { readonly part: CanvasPart }): ReactElement | null {
  const view = part.canvas;

  if (view !== undefined && view.version < view.latest) {
    return (
      <p {...props(text.sm, styles.superseded)}>
        {view.title}: updated to version {view.latest} below
      </p>
    );
  }

  return <CallCanvas view={view} draft={part.draft} />;
}

function CallCanvas({
  view,
  draft,
}: {
  readonly view: CanvasView | undefined;
  readonly draft: CanvasDraftView | undefined;
}): ReactElement | null {
  const [drafted] = useState(draft !== undefined);

  if (drafted) return <DraftedCanvas view={view} draft={draft} />;

  return view === undefined ? null : <LiveCanvas view={view} />;
}

interface Final {
  readonly key: string;
  readonly drawn: CanvasDrawn | undefined;
}

function DraftedCanvas({
  view,
  draft,
}: {
  readonly view: CanvasView | undefined;
  readonly draft: CanvasDraftView | undefined;
}): ReactElement | null {
  const canvases = useTranscriptScope()?.canvases;
  const [shownDraft, setShownDraft] = useState(draft);
  const [reading, setReading] = useState<string>();
  const [final, setFinal] = useState<Final>();

  if (draft !== undefined && draft !== shownDraft) setShownDraft(draft);

  if (canvases === undefined) return null;

  const key = view === undefined ? undefined : `${view.canvas}@${String(view.version)}`;

  if (view !== undefined && key !== undefined && reading !== key) {
    setReading(key);
    void canvases
      .read(view.canvas, view.version)
      .catch(() => undefined)
      .then((drawn) => setFinal({ key, drawn }));
  }

  const drawn = final !== undefined && final.key === key ? final : undefined;

  if (drawn !== undefined && drawn.drawn === undefined) {
    return <p {...props(text.sm, styles.missing)}>This canvas couldn’t be loaded.</p>;
  }

  const kept = drawn?.drawn;
  const frame = kept === undefined ? draftFrame(shownDraft) : keptFrame(kept);

  if (frame === undefined) return null;

  return (
    <div {...props(styles.live)}>
      {kept !== undefined && view !== undefined ? (
        <CanvasHeader view={view} pin={canvases.pin} />
      ) : (
        <div {...props(text.sm, styles.header)}>
          <span {...props(styles.title)}>{frame.title}</span>
          <span {...props(styles.drafting)}>Drafting</span>
        </div>
      )}
      <CanvasFrame
        state={frame}
        onSave={
          kept === undefined
            ? undefined
            : (state) => canvases.save(kept.canvas, kept.version, state)
        }
      />
    </div>
  );
}

function keptFrame(kept: CanvasDrawn): FrameState {
  const saved = savedState(kept);

  return {
    runtime: kept.runtime,
    code: kept.code,
    title: kept.title,
    height: kept.height ?? null,
    ...(saved === undefined ? {} : { saved }),
  };
}

function draftFrame(draft: CanvasDraftView | undefined): FrameState | undefined {
  if (draft === undefined) return undefined;
  const seed = draftState(draft);

  return {
    runtime: draft.runtime,
    code: draft.code,
    title: draft.title ?? "",
    height: draft.height ?? null,
    ...(seed === undefined ? {} : { saved: seed }),
    draft: true,
  };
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

const draftStates = new WeakMap<CanvasDraftView, CanvasState | undefined>();

function draftState(draft: CanvasDraftView): CanvasState | undefined {
  if (!draftStates.has(draft)) draftStates.set(draft, readState(draft.state));

  return draftStates.get(draft);
}

const savedStates = new WeakMap<CanvasDrawn, CanvasState | undefined>();

function savedState(drawn: CanvasDrawn): CanvasState | undefined {
  if (!savedStates.has(drawn)) savedStates.set(drawn, readState(drawn.state));

  return savedStates.get(drawn);
}
