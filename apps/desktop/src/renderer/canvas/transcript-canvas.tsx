import type { CanvasDraftView, CanvasDrawn, CanvasView, IdChat } from "@nyte-ai/sdk/server";
import type { CanvasPart } from "@nyte-ai/sdk/view";
import { create, props } from "@stylexjs/stylex";
import { gap, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { Suspense, use, useDeferredValue, useState } from "react";
import type { ReactElement } from "react";
import { clampCanvasHeight, CANVAS_DEFAULT_HEIGHT, readState } from "@nyte-ai/canvas/protocol";
import type { CanvasState } from "@nyte-ai/canvas/protocol";
import { ChatCanvasesContext, newestShown, ShownCanvasesContext } from "./canvas-context.ts";
import type { ChatCanvases, CanvasSave } from "./canvas-context.ts";
import { useCanvasSettings } from "./canvas-states.ts";
import { CanvasFrame } from "./canvas-frame.tsx";
import type { DrawnCanvas as FrameState } from "./canvas-frame.tsx";
import { PaneAction } from "../chrome/pane-chrome.tsx";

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
    gap: gap.controls,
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

export function TranscriptCanvasView({ part }: { readonly part: CanvasPart }): ReactElement | null {
  const view = part.canvas;
  const below = newestShown(use(ShownCanvasesContext), view?.canvas);

  if (view !== undefined && below !== undefined && view.version < below) {
    return (
      <p {...props(text.sm, styles.superseded)}>
        {view.title}: updated to version {below} below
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

export function useKeptVersion(
  canvases: ChatCanvases | undefined,
  view: CanvasView | undefined,
): CanvasDrawn | null | undefined {
  const [reading, setReading] = useState<string>();
  const [final, setFinal] = useState<{
    readonly key: string;
    readonly drawn: CanvasDrawn | null;
  }>();
  const key = view === undefined ? undefined : `${view.canvas}@${String(view.version)}`;

  if (canvases !== undefined && view !== undefined && key !== undefined && reading !== key) {
    setReading(key);
    void canvases
      .read(view.canvas, view.version)
      .catch(() => null)
      .then((drawn) => setFinal({ key, drawn }));
  }

  return final !== undefined && final.key === key ? final.drawn : undefined;
}

function DraftedCanvas({
  view,
  draft,
}: {
  readonly view: CanvasView | undefined;
  readonly draft: CanvasDraftView | undefined;
}): ReactElement | null {
  const canvases = use(ChatCanvasesContext);
  const [shownDraft, setShownDraft] = useState(draft);
  const kept = useKeptVersion(canvases, view);
  const settings = useCanvasSettings(
    canvases === undefined || kept == null ? undefined : { ...kept, chat: canvases.chat },
  );

  if (draft !== undefined && draft !== shownDraft) setShownDraft(draft);

  if (canvases === undefined) return null;
  const { save, pin } = canvases;

  if (kept === null) {
    return <p {...props(text.sm, styles.missing)}>This canvas couldn’t be loaded.</p>;
  }

  const frame = kept === undefined ? draftFrame(shownDraft) : keptFrame(kept, settings);

  if (frame === undefined) return null;

  return (
    <div {...props(styles.live)}>
      {kept !== undefined && view !== undefined ? (
        <CanvasHeader view={view} pin={pin} />
      ) : (
        <div {...props(text.sm, styles.header)}>
          <span {...props(styles.title)}>{frame.title}</span>
          <span {...props(styles.drafting)}>Drafting</span>
        </div>
      )}
      <CanvasFrame
        state={frame}
        onSave={kept === undefined ? undefined : (state) => save(kept.canvas, kept.version, state)}
      />
    </div>
  );
}

export function keptFrame(kept: CanvasDrawn, settings: CanvasState | undefined): FrameState {
  const saved = settings ?? readState(kept.state);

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
  const seed = readState(draft.state);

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
  readonly pin: ((view: CanvasView) => void) | undefined;
}): ReactElement {
  return (
    <div {...props(text.sm, styles.header)}>
      <span {...props(styles.title)}>
        {view.version > 1 ? `${view.title}, version ${String(view.version)}` : view.title}
      </span>
      {pin !== undefined && (
        <PaneAction label="Pin in Workbench" icon="pin" onClick={() => pin(view)} />
      )}
    </div>
  );
}

function LiveCanvas({ view }: { readonly view: CanvasView }): ReactElement | null {
  const canvases = use(ChatCanvasesContext);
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
        <DrawnCanvas chat={canvases.chat} read={read} save={canvases.save} />
      </Suspense>
    </div>
  );
}

export function DrawnCanvas({
  chat,
  read,
  save,
}: {
  readonly chat: IdChat;
  readonly read: Promise<CanvasDrawn | undefined>;
  readonly save: CanvasSave;
}): ReactElement {
  const drawn = use(read);
  const settings = useCanvasSettings(drawn && { ...drawn, chat });

  if (drawn === undefined) {
    return <p {...props(text.sm, styles.missing)}>This canvas couldn’t be loaded.</p>;
  }

  return (
    <CanvasFrame
      state={keptFrame(drawn, settings)}
      onSave={(state) => save(drawn.canvas, drawn.version, state)}
    />
  );
}
