import "./shell.css";
import "@nyte-ai/ui/styles/tokens.stylex";
import React, { Component, StrictMode, useEffect } from "react";
import type { ComponentType, ErrorInfo, ReactElement, ReactNode } from "react";
import jsxRuntime from "react/jsx-runtime";
import ReactDom from "react-dom";
import { createRoot } from "react-dom/client";
import { create, props } from "@stylexjs/stylex";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import {
  CANVAS_GLOBAL,
  CANVAS_RUNTIME,
  CANVAS_STARTUP_CONTEXT,
  actRequest,
  errorNotification,
  initializeRequest,
  initializedNotification,
  layoutNotification,
  libraryRequest,
  locateCanvasStack,
  openLinkRequest,
  readCanvasLibrary,
  readHostMessage,
  sizeChangedNotification,
  stateNotification,
} from "../protocol/canvas-protocol.ts";
import type {
  CanvasHostContext,
  CanvasLibrary,
  CanvasModule,
  Json,
} from "../protocol/canvas-protocol.ts";
import { kit } from "../kit/index.ts";
import { SchemeContext } from "../kit/scheme.ts";
import {
  canvasState,
  followCanvasState,
  reportCanvasState,
  seedCanvasState,
} from "../kit/state.ts";
import { checkLayout, traceElements, tracedRuntime } from "./layout-check.ts";

interface Failure {
  readonly phase: "load" | "render";
  readonly message: string;
}

interface ViewProps {
  readonly state?: Json;
  readonly act?: (action: string, input?: Json) => Promise<Json>;
}

interface Loaded {
  readonly id: number;
  readonly title: string;
  readonly Canvas: ComponentType<ViewProps>;
  readonly draft: boolean;
}

interface State {
  readonly scheme: "light" | "dark";
  readonly loaded: Loaded | null;
  readonly failure: Failure | null;
  readonly part: Json | undefined;
}

const styles = create({
  failure: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    paddingBlock: space.s2_5,
    paddingInline: space.s3,
    borderRadius: radius.card,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: role.strokeTertiary,
    backgroundColor: role.bgMuted,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  failureDetail: {
    margin: 0,
    color: role.contentTertiary,
    fontFamily: type.fontMono,
    fontSize: type.fontCode,
    lineHeight: type.leadingCode,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
});

const libraries = new Map<
  CanvasLibrary,
  { readonly module: Promise<unknown>; readonly receive: (source: string) => void }
>();

function library(specifier: string): Promise<unknown> {
  const name = readCanvasLibrary(specifier);

  if (name === undefined) {
    return Promise.reject(new Error(`"${specifier}" is not a canvas library.`));
  }
  const loaded = libraries.get(name);

  if (loaded !== undefined) return loaded.module;
  const url = URL.parse(`libraries/${name}.js`, document.baseURI);
  const source = Promise.withResolvers<string>();

  const module =
    url === null
      ? source.promise.then(
          (code) =>
            import(
              /* @vite-ignore */ URL.createObjectURL(new Blob([code], { type: "text/javascript" }))
            ),
        )
      : import(/* @vite-ignore */ url.href);

  libraries.set(name, { module, receive: source.resolve });

  if (url === null) post(libraryRequest(name));

  return module;
}

Object.defineProperty(globalThis, CANVAS_GLOBAL, {
  value: {
    runtime: CANVAS_RUNTIME,
    react: React,
    jsxRuntime: tracedRuntime(jsxRuntime),
    reactDom: ReactDom,
    kit,
    library,
  },
  writable: false,
  configurable: false,
});

const container =
  document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));

const root = createRoot(container);

let state: State = { scheme: "light", loaded: null, failure: null, part: undefined };

let reportedHeight = 0;

let links = 0;

let acts = 0;

const pending = new Map<string, (outcome: Json) => void>();

function act(action: string, input: Json = {}): Promise<Json> {
  acts += 1;
  const id = `act-${String(acts)}`;
  const answered = Promise.withResolvers<Json>();
  pending.set(id, answered.resolve);
  post(actRequest(id, action, input));

  return answered.promise;
}

let stateQueued = false;

reportCanvasState(() => {
  if (stateQueued) return;
  stateQueued = true;
  queueMicrotask(() => {
    stateQueued = false;
    post(stateNotification(canvasState()));
  });
});

let moduleUrl: string | null = null;

let moduleCode = "";

let drafting = false;

let requestedLoads = 0;

let lastRendered: Loaded | null = null;

function post(message: unknown): void {
  const bridge = "ReactNativeWebView" in window ? window.ReactNativeWebView : undefined;

  if (
    typeof bridge === "object" &&
    bridge !== null &&
    "postMessage" in bridge &&
    typeof bridge.postMessage === "function"
  ) {
    bridge.postMessage(JSON.stringify(message));

    return;
  }

  window.parent.postMessage(message, "*");
}

function fail(cause: Failure, stack?: string): void {
  const where = stack === undefined ? undefined : locateCanvasStack(moduleCode, stack);
  const failure =
    where === undefined ? cause : { ...cause, message: `${cause.message} (${where})` };
  state = { ...state, failure };
  paint();
  post(
    errorNotification({
      phase: failure.phase,
      message: failure.message,
      ...(stack === undefined ? {} : { stack }),
    }),
  );
}

function describe(error: unknown): { readonly message: string; readonly stack?: string } {
  if (error instanceof Error) {
    return {
      message: `${error.name}: ${error.message}`,
      ...(error.stack === undefined ? {} : { stack: error.stack }),
    };
  }

  return { message: String(error) };
}

class Boundary extends Component<
  { readonly children: ReactNode; readonly onError: (error: unknown, info: ErrorInfo) => void },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    this.props.onError(error, info);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function Rendered({ loaded }: { readonly loaded: Loaded }): null {
  // oxlint-disable-next-line nyte-code/no-direct-effect -- runs once the module's tree has committed without throwing, marking it as the one a failed draft falls back to
  useEffect(() => {
    lastRendered = loaded;
  }, [loaded]);

  return null;
}

function FailureNote({ failure }: { readonly failure: Failure }): ReactElement {
  return (
    <div role="alert" {...props(styles.failure)}>
      <span>
        {failure.phase === "load"
          ? "This canvas could not be loaded."
          : "This canvas failed while rendering."}
      </span>
      <pre {...props(styles.failureDetail)}>{failure.message}</pre>
    </div>
  );
}

function Shell({ scheme, loaded, failure, part }: State): ReactElement {
  return (
    <StrictMode>
      <SchemeContext.Provider value={scheme}>
        <TooltipProvider>
          <FileTypeIconSprite />
          {failure !== null ? <FailureNote failure={failure} /> : null}
          {loaded !== null && failure === null ? (
            <Boundary
              key={loaded.id}
              onError={(error, info) => {
                if (loaded.draft) {
                  state = { ...state, loaded: lastRendered === loaded ? null : lastRendered };
                  paint();

                  return;
                }
                const described = describe(error);
                fail(
                  { phase: "render", message: described.message },
                  described.stack ?? info.componentStack ?? undefined,
                );
              }}
            >
              {part === undefined ? <loaded.Canvas /> : <loaded.Canvas state={part} act={act} />}
              <Rendered loaded={loaded} />
            </Boundary>
          ) : null}
        </TooltipProvider>
      </SchemeContext.Provider>
    </StrictMode>
  );
}

function paint(): void {
  root.render(<Shell {...state} />);
}

function exportsComponent(value: unknown): value is ComponentType<ViewProps> {
  return typeof value === "function";
}

async function load(module: CanvasModule): Promise<void> {
  requestedLoads += 1;
  const id = requestedLoads;
  const draft = module.draft === true;

  if (module.runtime > CANVAS_RUNTIME) {
    if (draft) return;
    fail({
      phase: "load",
      message: `This canvas needs a newer Nyte: it was built for runtime ${String(module.runtime)}, and this one is ${String(CANVAS_RUNTIME)}.`,
    });

    return;
  }

  const url = URL.createObjectURL(new Blob([module.code], { type: "text/javascript" }));
  if (!draft) moduleCode = module.code;

  try {
    const imported: unknown = await import(/* @vite-ignore */ url);

    if (id !== requestedLoads) {
      URL.revokeObjectURL(url);

      return;
    }
    const Canvas =
      typeof imported === "object" && imported !== null && "default" in imported
        ? imported.default
        : undefined;

    if (!exportsComponent(Canvas)) {
      URL.revokeObjectURL(url);
      if (draft) return;
      fail({ phase: "load", message: "The module's default export is not a component." });

      return;
    }

    if (moduleUrl !== null) URL.revokeObjectURL(moduleUrl);
    moduleUrl = url;
    moduleCode = module.code;
    state = { ...state, loaded: { id, title: module.title, Canvas, draft }, failure: null };
    paint();
  } catch (error) {
    URL.revokeObjectURL(url);
    if (id !== requestedLoads || draft) return;
    const described = describe(error);
    fail({ phase: "load", message: described.message }, described.stack);
  }
}

function apply(context: Partial<CanvasHostContext>): void {
  if (context.theme !== undefined) {
    applyDisplayMode(context.theme);
    state = { ...state, scheme: context.theme };
    paint();
  }

  if (context.styles === undefined) return;

  for (const [name, value] of Object.entries(context.styles.variables)) {
    document.documentElement.style.setProperty(name, value);
  }
}

function receive(data: unknown): void {
  const message = readHostMessage(typeof data === "string" ? parse(data) : data);

  if (message === undefined) return;

  switch (message.kind) {
    case "open-link-result":
      return;
    case "initialize-result":
      apply(message.hostContext);
      post(initializedNotification());

      return;
    case "render":
      drafting = message.module.draft === true;
      if (message.module.check === true) traceElements();
      if (message.module.state !== undefined) seedCanvasState(message.module.state);
      void load(message.module);

      return;
    case "check-layout":
      post(layoutNotification(checkLayout(moduleCode)));

      return;
    case "context-changed":
      apply(message.context);

      return;
    case "library-result":
      libraries.get(message.name)?.receive(message.source);

      return;
    case "part-state":
      state = { ...state, part: message.state };
      paint();

      return;
    case "state":
      followCanvasState(message.state);

      return;
    case "act-result":
      pending.get(String(message.id))?.(message.outcome);
      pending.delete(String(message.id));
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function measure(): void {
  const height = Math.ceil(container.getBoundingClientRect().height);

  if (height === reportedHeight || height <= 0) return;
  reportedHeight = height;
  post(sizeChangedNotification(height));
}

window.addEventListener("message", (event) => receive(event.data));

window.addEventListener("error", (event) => {
  event.preventDefault();
  if (drafting) return;
  const described = describe(event.error ?? event.message);
  fail({ phase: "render", message: described.message }, described.stack);
});

window.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  if (drafting) return;
  const described = describe(event.reason);
  fail({ phase: "render", message: described.message }, described.stack);
});

document.addEventListener(
  "click",
  (event) => {
    const anchor = event.composedPath().find((target) => target instanceof HTMLAnchorElement);

    if (!(anchor instanceof HTMLAnchorElement)) return;
    const href = anchor.getAttribute("href");

    if (href === null || href.startsWith("#")) return;
    event.preventDefault();

    if (!event.isTrusted) return;
    links += 1;
    post(openLinkRequest(`link-${String(links)}`, href));
  },
  true,
);

new ResizeObserver(measure).observe(container, { box: "border-box" });

const startup = readHostMessage(
  CANVAS_STARTUP_CONTEXT in window ? window[CANVAS_STARTUP_CONTEXT] : undefined,
);

if (startup?.kind === "context-changed") apply(startup.context);

paint();
post(initializeRequest(1, CANVAS_RUNTIME));
