import { create, props } from "@stylexjs/stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { Suspense, use, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  CANVAS_RUNTIME,
  hostContextChangedNotification,
  libraryResult,
  openLinkResult,
  readShellMessage,
  renderNotification,
  stateNotification,
} from "@nyte-ai/canvas/protocol";
import type { CanvasMeasuredHeight, CanvasModule, CanvasState } from "@nyte-ai/canvas/protocol";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useFileOpener } from "../shared/open-file-context.ts";
import type { OpenFile } from "../shared/open-file-context.ts";
import { openExternal } from "../lib/open-external.ts";
import { canvasFrameEffects, canvasFrameHeight } from "./canvas-frame.ts";
import type { CanvasPost } from "./canvas-frame.ts";
import { loadCanvasShell } from "./canvas-shell.ts";
import { hostContext, hostInfo, useCanvasTheme } from "./canvas-theme.ts";

const styles = create({
  figure: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    width: "100%",
    marginBlock: space.s2_5,
    marginInline: 0,
  },
  bare: { marginBlock: 0 },
  box: {
    position: "relative",
    width: "100%",
    contain: "layout",
  },
  frame: {
    display: "block",
    width: "100%",
    height: "100%",
    borderWidth: 0,
    backgroundColor: "transparent",
  },
  message: {
    display: "flex",
    alignItems: "center",
    height: "100%",
    margin: 0,
    color: role.contentSecondary,
  },
  status: {
    display: "flex",
    alignItems: "baseline",
    gap: space.s2,
    margin: 0,
    color: role.contentSecondary,
    overflowWrap: "anywhere",
  },
  dot: {
    flexShrink: 0,
    width: 6,
    height: 6,
    borderRadius: "50%",
    backgroundColor: role.bgInteractiveStrong,
  },
});

function post(frame: HTMLIFrameElement | null, message: CanvasPost): void {
  frame?.contentWindow?.postMessage(message, "*");
}

const LOCATED = /^(?<path>.+?)(?::(?<line>\d+))?$/u;

function canvasLink(href: string, openFile: OpenFile | undefined): (() => void) | undefined {
  const url = URL.parse(href);

  if (url?.protocol === "http:" || url?.protocol === "https:") {
    return () => openExternal(url.href);
  }

  const namesLine = url !== null && url.protocol !== "tel:" && /^\d+$/u.test(url.pathname);

  if ((url !== null && !namesLine) || openFile === undefined) return undefined;
  const located = LOCATED.exec(href)?.groups;
  const path = located?.["path"];
  const line = Number(located?.["line"]);

  if (path === undefined) return undefined;

  return Number.isSafeInteger(line) && line > 0
    ? () => openFile(path, { start: line, end: line })
    : () => openFile(path);
}

interface CanvasError {
  readonly code: string;
  readonly message: string;
}

export interface DrawnCanvas {
  readonly runtime: number;
  readonly code: string;
  readonly title: string;
  readonly height: number | null;
  readonly heights?: readonly CanvasMeasuredHeight[];
  readonly saved?: CanvasState;
  readonly draft?: boolean;
}

const SAVE_DELAY = 300;

const NOTHING_SET: CanvasState = {};

function changesTo(before: CanvasState, after: CanvasState): CanvasState {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([key, value]) => JSON.stringify(before[key]) !== JSON.stringify(value),
    ),
  );
}

export function CanvasFrame({
  state,
  onSave,
  onError,
  onHeight,
  bare = false,
}: {
  readonly state: DrawnCanvas;
  readonly onSave?: (changes: CanvasState) => void;
  readonly onError?: (message: string) => void;
  readonly onHeight?: (height: number) => void;
  readonly bare?: boolean;
}): ReactElement {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  const [reported, setReported] = useState<{ readonly code: string; readonly height: number }>();
  const [tallestDraft, setTallestDraft] = useState(0);
  const [error, setError] = useState<CanvasError>();

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the box before paint to start the canvas at its height at that width
  useLayoutEffect(() => {
    setWidth(boxRef.current?.clientWidth);
  }, []);

  const drafted = tallestDraft > 0;
  const reportedHeight =
    reported?.code === state.code || drafted || state.draft === true ? reported?.height : undefined;
  const tooNew = state.runtime > CANVAS_RUNTIME;
  const drawnHeight = canvasFrameHeight(state, width, tooNew ? undefined : reportedHeight);
  const height = state.draft === true ? Math.max(drawnHeight, tallestDraft) : drawnHeight;
  const failure = error?.code === state.code ? error.message : undefined;

  return (
    <figure aria-label={state.title} {...props(styles.figure, bare && styles.bare)}>
      <div ref={boxRef} {...props(styles.box)} style={{ height }}>
        {tooNew ? (
          <p {...props(styles.message)}>Update Nyte to see this canvas.</p>
        ) : (
          <Suspense fallback={null}>
            <CanvasShell
              state={state}
              onResize={(next) => {
                setReported({ code: state.code, height: next });
                if (state.draft === true) setTallestDraft((tallest) => Math.max(tallest, next));
                onHeight?.(next);
              }}
              onError={(message) => {
                setError({ code: state.code, message });
                onError?.(message);
              }}
              onSave={onSave}
            />
          </Suspense>
        )}
      </div>
      {failure !== undefined && (
        <figcaption role="status" {...props(text.sm, styles.status)}>
          <span aria-hidden="true" {...props(surfaceTheme.red, styles.dot)} />
          {failure}
        </figcaption>
      )}
    </figure>
  );
}

function CanvasShell({
  state,
  onResize,
  onError,
  onSave,
}: {
  readonly state: DrawnCanvas;
  readonly onResize: (height: number) => void;
  readonly onError: (message: string) => void;
  readonly onSave: ((changes: CanvasState) => void) | undefined;
}): ReactElement {
  const shell = use(loadCanvasShell());
  const frameRef = useRef<HTMLIFrameElement>(null);
  const theme = useCanvasTheme();
  const [initialized, setInitialized] = useState(false);
  const started = useRef(false);
  const openFile = useFileOpener();
  const runtime = state.runtime;
  const code = state.code;
  const title = state.title;
  const saved = state.saved;
  const draft = state.draft === true;
  const resized = useEffectEvent(onResize);
  const failed = useEffectEvent(onError);
  const pending = useRef<{ state: CanvasState; timer: ReturnType<typeof setTimeout> }>(undefined);
  const settled = useRef<CanvasState>(NOTHING_SET);
  const flush = useEffectEvent(() => {
    const held = pending.current;

    if (held === undefined) return;
    clearTimeout(held.timer);
    pending.current = undefined;

    if (onSave === undefined) return;
    const changes = changesTo(settled.current, held.state);

    settled.current = { ...settled.current, ...changes };
    if (Object.keys(changes).length > 0) onSave(changes);
  });
  const hold = useEffectEvent((next: CanvasState) => {
    if (pending.current !== undefined) clearTimeout(pending.current.timer);
    pending.current = { state: next, timer: setTimeout(flush, SAVE_DELAY) };
  });
  const module = useEffectEvent((): CanvasModule => ({
    runtime,
    code,
    title,
    ...(saved === undefined ? {} : { state: saved }),
    ...(draft ? { draft } : {}),
  }));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- saves the owner's last change when the canvas goes away before it settled
  useEffect(() => () => flush(), []);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- iframe shell messages, answered with the current module, theme and libraries
  useLayoutEffect(() => {
    const receive = (event: MessageEvent<unknown>): void => {
      const frame = frameRef.current;
      const message = readShellMessage(event.data);

      if (frame === null || event.source !== frame.contentWindow || message === undefined) return;

      for (const effect of canvasFrameEffects(message, {
        hostInfo: hostInfo(),
        hostContext: hostContext(theme),
        module: module(),
      })) {
        switch (effect.kind) {
          case "post":
            post(frame, effect.message);
            break;
          case "rendered":
            started.current = true;
            setInitialized(true);
            break;
          case "height":
            resized(effect.height);
            break;
          case "open-link": {
            const allowed = document.activeElement === frame && navigator.userActivation.isActive;
            const open = allowed ? canvasLink(effect.url, openFile) : undefined;
            open?.();
            post(frame, openLinkResult(effect.id, open === undefined));
            break;
          }
          case "library":
            post(frame, libraryResult(effect.name, shell.libraries[effect.name]));
            break;
          case "state":
            hold(effect.state);
            break;
          case "act":
          case "layout":
            break;
          case "error":
            failed(effect.message);
            break;
        }
      }
    };

    window.addEventListener("message", receive);

    return () => window.removeEventListener("message", receive);
  }, [shell, theme, openFile]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- tells the running iframe shell what another place that draws this canvas set, but not what this one is setting now
  useLayoutEffect(() => {
    if (saved === undefined) return;
    const elsewhere = changesTo(settled.current, saved);
    const here = pending.current && changesTo(settled.current, pending.current.state);

    settled.current = { ...settled.current, ...elsewhere };
    const news = Object.fromEntries(
      Object.entries(elsewhere).filter(([key]) => here === undefined || !(key in here)),
    );
    if (started.current && Object.keys(news).length > 0) {
      post(frameRef.current, stateNotification(news));
    }
  }, [saved]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- posts the theme to the running iframe shell
  useLayoutEffect(() => {
    if (started.current) post(frameRef.current, hostContextChangedNotification(theme));
  }, [theme]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- posts changed code to the running iframe shell
  useLayoutEffect(() => {
    if (started.current) post(frameRef.current, renderNotification(module()));
  }, [runtime, code, title, draft]);

  return (
    <iframe
      ref={frameRef}
      src={shell.url}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      loading="lazy"
      {...props(styles.frame)}
      style={{ colorScheme: initialized && theme.theme === "dark" ? "dark" : "light" }}
    />
  );
}
