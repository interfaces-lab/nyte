import type { CanvasDrawn, CanvasIslandView } from "@nyte-ai/sdk/server";
import type { IslandSegment } from "@nyte-ai/sdk/view";
import { CodeBlock } from "@nyte-ai/ui/markdown";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { CANVAS_DEFAULT_HEIGHT, readState } from "@nyte-ai/canvas/protocol";
import type { CanvasState } from "@nyte-ai/canvas/protocol";
import { useTranscriptScope } from "../chat/transcript-context.ts";
import type { ChatCanvases } from "./canvas-context.ts";
import { CanvasFrame } from "./canvas-frame.tsx";
import type { DrawnCanvas } from "./canvas-frame.tsx";

const styles = create({
  root: { display: "flow-root", minWidth: 0 },
  fallback: { display: "flex", flexDirection: "column", gap: space.s1_5, minWidth: 0 },
  note: {
    margin: 0,
    color: role.contentSecondary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const NEAR_PX = 1200;

interface Final {
  readonly key: string;
  readonly drawn: CanvasDrawn | undefined;
}

/**
 * NEW GLUE: a `ui` island in a reply, drawn in place with no chrome, at the reply's width. While
 * its text streams it shows the drafts canvas.watch lists for it, and once its message is saved the
 * same frame loads the canvas the island was kept as, so what the owner set carries over. Its frame
 * mounts only near the transcript's viewport. An island that fails to compile or render shows its
 * source with a line saying why, and a render failure is reported to the server.
 */
export function ReplyIsland({ island }: { readonly island: IslandSegment }): ReactElement | null {
  const canvases = useTranscriptScope()?.canvases;

  if (canvases === undefined) return <IslandSource island={island} failure={undefined} />;

  return <LiveIsland island={island} canvases={canvases} />;
}

function LiveIsland({
  island,
  canvases,
}: {
  readonly island: IslandSegment;
  readonly canvases: ChatCanvases;
}): ReactElement | null {
  const draft = island.draft === undefined ? undefined : canvases.islands?.get(island.draft);
  const view = island.call === undefined ? undefined : canvases.byCall.get(island.call);
  const [shownDraft, setShownDraft] = useState<CanvasIslandView>();
  const [reading, setReading] = useState<string>();
  const [final, setFinal] = useState<Final>();
  const [failed, setFailed] = useState<{ readonly key: string; readonly message: string }>();
  const [latestState, setLatestState] = useState<CanvasState>();
  const reportedHeight = useRef(false);
  const near = useNearViewport();

  if (draft?.code !== undefined && draft !== shownDraft) setShownDraft(draft);

  const key = view === undefined ? undefined : `${view.canvas}@${String(view.version)}`;

  if (view !== undefined && key !== undefined && reading !== key && view.error === undefined) {
    setReading(key);
    void canvases
      .read(view.canvas, view.version)
      .catch(() => undefined)
      .then((drawn) => setFinal({ key, drawn }));
  }

  const kept = final !== undefined && final.key === key ? final.drawn : undefined;
  const compileFailure =
    view?.error ?? (draft?.complete === true ? draft.errors?.join("\n") : undefined);
  const renderFailure = failed !== undefined && failed.key === key ? failed.message : undefined;
  const failure = compileFailure ?? renderFailure;

  if (failure !== undefined) return <IslandSource island={island} failure={failure} />;

  const frame = kept === undefined ? draftFrame(shownDraft) : keptFrame(kept, latestState);

  if (final !== undefined && final.key === key && final.drawn === undefined) {
    return <IslandSource island={island} failure="its canvas couldn’t be loaded" />;
  }

  if (frame === undefined) {
    return island.call !== undefined && view === undefined && shownDraft === undefined ? (
      <IslandSource island={island} failure={undefined} />
    ) : null;
  }

  return (
    <div ref={near.ref} {...props(styles.root)}>
      {near.shown ? (
        <CanvasFrame
          bare
          state={frame}
          onSave={
            kept === undefined
              ? undefined
              : (state) => {
                  setLatestState(state);
                  canvases.save(kept.canvas, kept.version, state);
                }
          }
          onError={(message) => {
            if (kept === undefined || key === undefined) return;
            setFailed({ key, message });
            canvases.report?.(kept.canvas, kept.version, { error: message });
          }}
          onHeight={(height) => {
            if (kept === undefined || reportedHeight.current || view?.height !== undefined) return;
            reportedHeight.current = true;
            canvases.report?.(kept.canvas, kept.version, { height });
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          style={{ height: near.height ?? frame.height ?? CANVAS_DEFAULT_HEIGHT }}
        />
      )}
    </div>
  );
}

function IslandSource({
  island,
  failure,
}: {
  readonly island: IslandSegment;
  readonly failure: string | undefined;
}): ReactElement {
  const code = island.source.endsWith("\n") ? island.source.slice(0, -1) : island.source;

  return (
    <div {...props(styles.fallback)}>
      {failure !== undefined && (
        <p title={failure} {...props(text.sm, styles.note)}>
          This view couldn’t be drawn: {failure.split("\n")[0]}
        </p>
      )}
      <CodeBlock code={code} language="tsx" streaming={!island.complete} />
    </div>
  );
}

function draftFrame(draft: CanvasIslandView | undefined): DrawnCanvas | undefined {
  if (draft?.code === undefined) return undefined;

  return {
    runtime: draft.runtime ?? 1,
    code: draft.code,
    title: "",
    height: null,
    draft: true,
  };
}

const savedStates = new WeakMap<CanvasDrawn, CanvasState | undefined>();

function keptFrame(kept: CanvasDrawn, latest: CanvasState | undefined): DrawnCanvas {
  if (!savedStates.has(kept)) savedStates.set(kept, readState(kept.state));
  const saved = latest ?? savedStates.get(kept);

  return {
    runtime: kept.runtime,
    code: kept.code,
    title: "",
    height: kept.height ?? null,
    ...(saved === undefined ? {} : { saved }),
  };
}

function useNearViewport(): {
  readonly ref: (element: HTMLDivElement | null) => (() => void) | undefined;
  readonly shown: boolean;
  readonly height: number | undefined;
} {
  const [shown, setShown] = useState(false);
  const [height, setHeight] = useState<number>();
  const [ref] = useState(() => (element: HTMLDivElement | null) => {
    if (element === null) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);

        if (entry === undefined) return;
        if (!entry.isIntersecting) setHeight(entry.boundingClientRect.height);
        setShown(entry.isIntersecting);
      },
      { root: scrollParent(element), rootMargin: `${String(NEAR_PX)}px 0px` },
    );

    observer.observe(element);

    return () => observer.disconnect();
  });

  return { ref, shown, height };
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (/auto|scroll/u.test(getComputedStyle(node).overflowY)) return node;
  }

  return null;
}
