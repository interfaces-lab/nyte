import { CANVAS_LIBRARY_VERSIONS } from "./canvas-libraries.ts";

export const CANVAS_RUNTIME = 3;

export const CANVAS_GLOBAL = "__nyteCanvas";

export const CANVAS_STARTUP_CONTEXT = "__nyteCanvasContext";

export const CANVAS_MIN_HEIGHT = 48;

export const CANVAS_MAX_HEIGHT = 2000;

export const CANVAS_DEFAULT_HEIGHT = 80;

export type CanvasLibrary = keyof typeof CANVAS_LIBRARY_VERSIONS;

const CANVAS_LIBRARY_NAMES = Object.keys(CANVAS_LIBRARY_VERSIONS).filter(
  (name): name is CanvasLibrary => Object.hasOwn(CANVAS_LIBRARY_VERSIONS, name),
);

export function readCanvasLibrary(value: unknown): CanvasLibrary | undefined {
  return CANVAS_LIBRARY_NAMES.find((name) => name === value);
}

export const LIBRARY_VERSIONS: Readonly<Record<string, string>> = CANVAS_LIBRARY_VERSIONS;

const FILES_COMMENT = /^\/\*nyte-canvas-files:(\[[^\n]*?\])\*\//u;

export type CanvasFileSpan = readonly [file: string, start: number, lines: number];

export function locateCanvasStack(code: string, stack: string): string | undefined {
  const comment = FILES_COMMENT.exec(code);

  if (comment === null) return undefined;
  const spans = parseSpans(comment[1] ?? "");

  for (const frame of stack.matchAll(/blob:[^\s)]+:(\d+):\d+/gu)) {
    const line = Number(frame[1]);
    const span = spans.find(([, start, lines]) => line >= start && line < start + lines);

    if (span !== undefined) return `${span[0]}:${line - span[1] + 1}`;
  }

  return undefined;
}

function parseSpans(text: string): readonly CanvasFileSpan[] {
  try {
    const parsed: unknown = JSON.parse(text);

    return Array.isArray(parsed)
      ? parsed.flatMap((entry: unknown): CanvasFileSpan[] =>
          Array.isArray(entry) &&
          typeof entry[0] === "string" &&
          typeof entry[1] === "number" &&
          typeof entry[2] === "number"
            ? [[entry[0], entry[1], entry[2]]]
            : [],
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * The CSS custom properties a host may set on a canvas through its context's styles.
 * {@link sanitizeCanvasVariables} drops every other name.
 */
export const CANVAS_VARIABLES = [
  "--nyte-font-family-sans",
  "--nyte-font-family-mono",
  "--nyte-font-size-base",
  "--nyte-font-size-code",
  "--nyte-letter-spacing-lg",
  "--nyte-font-smoothing",
  "--nyte-moz-font-smoothing",
  "--nyte-reduce-transparency",
] as const;

export const CANVAS_PROTOCOL_VERSION = "2026-01-26";

export interface CanvasHostContext {
  readonly theme: "light" | "dark";
  readonly styles: { readonly variables: Readonly<Record<string, string>> };
  readonly displayMode: "inline";
  readonly platform: "desktop" | "web" | "mobile";
  readonly deviceCapabilities: { readonly touch: boolean; readonly hover: boolean };
}

/** What the owner set in a canvas, by the key `useCanvasState` keeps each value under. */
export type CanvasState = Readonly<Record<string, Json>>;

export interface CanvasModule {
  readonly runtime: number;
  readonly code: string;
  readonly title: string;
  /**
   * The state the version was saved with. The shell seeds its state store from it, keeping a key
   * it already holds, so a module swapped into a running shell keeps what the owner set.
   */
  readonly state?: CanvasState;
  /**
   * The module is a draft compiled from a canvas still streaming in. The shell keeps showing the
   * last draft that rendered when one fails to load or render, and reports no error for it.
   */
  readonly draft?: boolean;
  /** The host will ask for a layout check, so the shell notes where each element is written. */
  readonly check?: boolean;
}

/** A problem the shell's layout check found, such as text that runs past the canvas. */
export interface CanvasLayoutFinding {
  readonly rule: string;
  readonly component: string;
  /** Where in the source the component is used, or null when that isn't known. */
  readonly at: string | null;
  readonly measured: number;
  readonly floor: number;
  readonly message: string;
  readonly fix: string;
}

// oxlint-disable-next-line typescript/consistent-type-definitions -- stored as Json, which needs the implicit index signature only a type alias has
export type CanvasHostInfo = {
  readonly name: "nyte-desktop" | "nyte-web" | "nyte-ios" | "nyte-preview";
  readonly version: string;
};

export type JsonRpcId = string | number;

export type ShellMessage =
  | { readonly kind: "initialize"; readonly id: JsonRpcId; readonly runtime: number }
  | { readonly kind: "initialized" }
  | { readonly kind: "size"; readonly height: number }
  | { readonly kind: "open-link"; readonly id: JsonRpcId; readonly url: string }
  | { readonly kind: "library"; readonly name: CanvasLibrary }
  | { readonly kind: "state"; readonly state: CanvasState }
  | { readonly kind: "layout"; readonly findings: readonly CanvasLayoutFinding[] }
  | {
      readonly kind: "act";
      readonly id: JsonRpcId;
      readonly action: string;
      readonly input: Json;
    }
  | {
      readonly kind: "error";
      readonly phase: "load" | "render";
      readonly message: string;
      readonly stack: string | null;
    };

export type HostMessage =
  | {
      readonly kind: "initialize-result";
      readonly id: JsonRpcId;
      readonly hostInfo: CanvasHostInfo;
      readonly hostContext: CanvasHostContext;
    }
  | { readonly kind: "render"; readonly module: CanvasModule }
  | { readonly kind: "check-layout" }
  | { readonly kind: "context-changed"; readonly context: Partial<CanvasHostContext> }
  | { readonly kind: "open-link-result"; readonly id: JsonRpcId; readonly isError: boolean }
  | { readonly kind: "library-result"; readonly name: CanvasLibrary; readonly source: string }
  | { readonly kind: "part-state"; readonly state: Json }
  | { readonly kind: "act-result"; readonly id: JsonRpcId; readonly outcome: Json };

const INITIALIZE = "ui/initialize";

const INITIALIZED = "ui/notifications/initialized";

const SIZE_CHANGED = "ui/notifications/size-changed";

const OPEN_LINK = "ui/open-link";

const LIBRARY = "nyte/library";

const LOG_MESSAGE = "notifications/message";

const HOST_CONTEXT_CHANGED = "ui/notifications/host-context-changed";

const RENDER = "nyte/notifications/render";

const PART_STATE = "nyte/notifications/part-state";

const STATE = "nyte/notifications/state";

const CHECK_LAYOUT = "nyte/notifications/check-layout";

const LAYOUT = "nyte/notifications/layout";

const ACT = "nyte/act";

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [key: string]: Json };

export function initializeRequest(id: JsonRpcId, runtime: number): Json {
  return {
    jsonrpc: "2.0",
    id,
    method: INITIALIZE,
    params: {
      protocolVersion: CANVAS_PROTOCOL_VERSION,
      appInfo: { name: "nyte-canvas", version: String(runtime) },
      appCapabilities: {},
    },
  };
}

export function initializedNotification(): Json {
  return { jsonrpc: "2.0", method: INITIALIZED, params: {} };
}

export function sizeChangedNotification(height: number): Json {
  return { jsonrpc: "2.0", method: SIZE_CHANGED, params: { height } };
}

export function openLinkRequest(id: JsonRpcId, url: string): Json {
  return { jsonrpc: "2.0", id, method: OPEN_LINK, params: { url } };
}

export function errorNotification(error: {
  readonly phase: "load" | "render";
  readonly message: string;
  readonly stack?: string;
}): Json {
  return {
    jsonrpc: "2.0",
    method: LOG_MESSAGE,
    params: {
      level: "error",
      logger: "nyte-canvas",
      data: {
        phase: error.phase,
        message: error.message,
        ...(error.stack === undefined ? {} : { stack: error.stack }),
      },
    },
  };
}

export function initializeResult(
  id: JsonRpcId,
  hostInfo: CanvasHostInfo,
  hostContext: CanvasHostContext,
): Json {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      protocolVersion: CANVAS_PROTOCOL_VERSION,
      hostInfo,
      hostCapabilities: {},
      hostContext: contextJson(hostContext),
    },
  };
}

export function renderNotification(module: CanvasModule): Json {
  return {
    jsonrpc: "2.0",
    method: RENDER,
    params: {
      runtime: module.runtime,
      code: module.code,
      title: module.title,
      ...(module.state === undefined ? {} : { state: module.state }),
      ...(module.draft === true ? { draft: true } : {}),
      ...(module.check === true ? { check: true } : {}),
    },
  };
}

/** Asks the shell to check the layout of the canvas it shows, at the width it has now. */
export function checkLayoutNotification(): Json {
  return { jsonrpc: "2.0", method: CHECK_LAYOUT, params: {} };
}

/** The shell's answer to {@link checkLayoutNotification}. */
export function layoutNotification(findings: readonly CanvasLayoutFinding[]): Json {
  return {
    jsonrpc: "2.0",
    method: LAYOUT,
    params: { findings: findings.map((finding) => ({ ...finding })) },
  };
}

/** The shell's whole state store, sent each time a value in it changes, for the host to save. */
export function stateNotification(state: CanvasState): Json {
  return { jsonrpc: "2.0", method: STATE, params: { state } };
}

export function partStateNotification(state: Json): Json {
  return { jsonrpc: "2.0", method: PART_STATE, params: { state } };
}

export function actRequest(id: JsonRpcId, action: string, input: Json): Json {
  return { jsonrpc: "2.0", id, method: ACT, params: { action, input } };
}

export function hostContextChangedNotification(context: Partial<CanvasHostContext>): Json {
  return { jsonrpc: "2.0", method: HOST_CONTEXT_CHANGED, params: contextJson(context) };
}

export function openLinkResult(id: JsonRpcId, isError = false): Json {
  return { jsonrpc: "2.0", id, result: isError ? { isError: true } : {} };
}

export function libraryRequest(name: CanvasLibrary): Json {
  return { jsonrpc: "2.0", id: name, method: LIBRARY, params: { name } };
}

export function libraryResult(name: CanvasLibrary, source: string): Json {
  return { jsonrpc: "2.0", id: name, result: { source } };
}

export function readShellMessage(data: unknown): ShellMessage | undefined {
  const message = envelope(data);

  if (message === undefined) return undefined;
  const { id, method, params } = message;

  if (method === INITIALIZE && id !== undefined) {
    const info = record(params?.["appInfo"]);
    const runtime = info === undefined ? Number.NaN : Number(info["version"]);

    return Number.isInteger(runtime) && runtime > 0
      ? { kind: "initialize", id, runtime }
      : undefined;
  }

  if (method === INITIALIZED) return { kind: "initialized" };

  if (method === SIZE_CHANGED) {
    const height = params?.["height"];

    return typeof height === "number" && Number.isFinite(height) && height > 0
      ? { kind: "size", height }
      : undefined;
  }

  if (method === OPEN_LINK && id !== undefined) {
    const url = linkHref(params?.["url"]);

    return url === undefined ? undefined : { kind: "open-link", id, url };
  }

  if (method === LIBRARY) {
    const name = readCanvasLibrary(params?.["name"]);

    return name !== undefined && id === name ? { kind: "library", name } : undefined;
  }

  if (method === STATE) {
    const state = readState(params?.["state"]);

    return state === undefined ? undefined : { kind: "state", state };
  }

  if (method === LAYOUT) {
    const findings = params?.["findings"];

    return Array.isArray(findings)
      ? { kind: "layout", findings: findings.flatMap((each) => readFinding(each) ?? []) }
      : undefined;
  }

  if (method === ACT && id !== undefined) {
    const action = params?.["action"];
    const input = readJson(params?.["input"]);

    return typeof action === "string" && action !== "" && input !== undefined
      ? { kind: "act", id, action, input }
      : undefined;
  }

  if (method === LOG_MESSAGE) {
    const payload = record(params?.["data"]);
    const phase = payload?.["phase"];
    const text = payload?.["message"];
    const stack = payload?.["stack"];

    if (
      params?.["level"] !== "error" ||
      (phase !== "load" && phase !== "render") ||
      typeof text !== "string"
    ) {
      return undefined;
    }

    return { kind: "error", phase, message: text, stack: typeof stack === "string" ? stack : null };
  }

  return undefined;
}

export function readHostMessage(data: unknown): HostMessage | undefined {
  const message = envelope(data);

  if (message === undefined) return undefined;
  const { id, method, params, result } = message;

  if (method === undefined && id !== undefined && result !== undefined) {
    if ("outcome" in result) {
      const outcome = readJson(result["outcome"]);

      return outcome === undefined ? undefined : { kind: "act-result", id, outcome };
    }

    if ("source" in result) {
      const source = result["source"];
      const name = readCanvasLibrary(id);

      return typeof source === "string" && name !== undefined
        ? { kind: "library-result", name, source }
        : undefined;
    }

    if (result["hostContext"] === undefined) {
      return { kind: "open-link-result", id, isError: result["isError"] === true };
    }
    const info = record(result["hostInfo"]);
    const context = readContext(result["hostContext"]);
    const name = info?.["name"];
    const version = info?.["version"];

    if (
      context === undefined ||
      typeof version !== "string" ||
      (name !== "nyte-desktop" &&
        name !== "nyte-web" &&
        name !== "nyte-ios" &&
        name !== "nyte-preview")
    ) {
      return undefined;
    }

    return { kind: "initialize-result", id, hostInfo: { name, version }, hostContext: context };
  }

  if (method === RENDER) {
    const runtime = params?.["runtime"];
    const code = params?.["code"];
    const title = params?.["title"];
    const state = readState(params?.["state"]);
    const draft = params?.["draft"] === true;
    const check = params?.["check"] === true;

    return Number.isInteger(runtime) &&
      typeof runtime === "number" &&
      runtime > 0 &&
      typeof code === "string" &&
      typeof title === "string"
      ? {
          kind: "render",
          module: {
            runtime,
            code,
            title,
            ...(state === undefined ? {} : { state }),
            ...(draft ? { draft } : {}),
            ...(check ? { check } : {}),
          },
        }
      : undefined;
  }

  if (method === CHECK_LAYOUT) return { kind: "check-layout" };

  if (method === HOST_CONTEXT_CHANGED) {
    const context = readPartialContext(params);

    return context === undefined ? undefined : { kind: "context-changed", context };
  }

  if (method === PART_STATE) {
    const state = readJson(params?.["state"]);

    return state === undefined ? undefined : { kind: "part-state", state };
  }

  return undefined;
}

export function clampCanvasHeight(height: number): number {
  return Math.min(CANVAS_MAX_HEIGHT, Math.max(CANVAS_MIN_HEIGHT, Math.round(height)));
}

export interface CanvasMeasuredHeight {
  readonly width: number;
  readonly height: number;
}

export function canvasStartHeight(
  canvas: {
    readonly height: number | null;
    readonly heights?: readonly CanvasMeasuredHeight[];
  },
  width: number | undefined,
): number {
  const fallback = clampCanvasHeight(canvas.height ?? CANVAS_DEFAULT_HEIGHT);

  if (width === undefined || canvas.heights === undefined) return fallback;
  const measured = canvas.heights.toSorted((left, right) => left.width - right.width);
  const narrower = measured.findLast((point) => point.width <= width);
  const wider = measured.find((point) => point.width >= width);

  const height = Math.max(narrower?.height ?? 0, wider?.height ?? 0);

  return height > 0 ? clampCanvasHeight(height) : fallback;
}

export function sanitizeCanvasVariables(
  variables: Readonly<Record<string, string>>,
): Record<string, string> {
  const allowed: readonly string[] = CANVAS_VARIABLES;

  return Object.fromEntries(
    Object.entries(variables)
      .filter(([name]) => allowed.includes(name))
      .map(([name, value]) => [name, value.replaceAll(/[;{}<>]/g, "")]),
  );
}

function contextJson(context: Partial<CanvasHostContext>): Json {
  return {
    ...(context.theme === undefined ? {} : { theme: context.theme }),
    ...(context.styles === undefined ? {} : { styles: { variables: context.styles.variables } }),
    ...(context.displayMode === undefined ? {} : { displayMode: context.displayMode }),
    ...(context.platform === undefined ? {} : { platform: context.platform }),
    ...(context.deviceCapabilities === undefined
      ? {}
      : {
          deviceCapabilities: {
            touch: context.deviceCapabilities.touch,
            hover: context.deviceCapabilities.hover,
          },
        }),
  };
}

function readPartialContext(value: unknown): Partial<CanvasHostContext> | undefined {
  const params = record(value);

  if (params === undefined) return undefined;
  const theme = params["theme"];
  const styles = record(params["styles"]);
  const variables = styles === undefined ? undefined : record(styles["variables"]);
  const platform = params["platform"];
  const capabilities = record(params["deviceCapabilities"]);
  const touch = capabilities?.["touch"];
  const hover = capabilities?.["hover"];

  if (theme !== undefined && theme !== "light" && theme !== "dark") return undefined;

  if (styles !== undefined && variables === undefined) return undefined;

  if (params["displayMode"] !== undefined && params["displayMode"] !== "inline") return undefined;

  if (
    platform !== undefined &&
    platform !== "desktop" &&
    platform !== "web" &&
    platform !== "mobile"
  ) {
    return undefined;
  }

  if (capabilities !== undefined && (typeof touch !== "boolean" || typeof hover !== "boolean")) {
    return undefined;
  }

  return {
    ...(theme === undefined ? {} : { theme }),
    ...(variables === undefined
      ? {}
      : { styles: { variables: sanitizeCanvasVariables(stringEntries(variables)) } }),
    ...(params["displayMode"] === undefined ? {} : { displayMode: "inline" as const }),
    ...(platform === undefined ? {} : { platform }),
    ...(typeof touch !== "boolean" || typeof hover !== "boolean"
      ? {}
      : { deviceCapabilities: { touch, hover } }),
  };
}

function readContext(value: unknown): CanvasHostContext | undefined {
  const partial = readPartialContext(value);

  return partial?.theme !== undefined &&
    partial.styles !== undefined &&
    partial.displayMode !== undefined &&
    partial.platform !== undefined &&
    partial.deviceCapabilities !== undefined
    ? {
        theme: partial.theme,
        styles: partial.styles,
        displayMode: partial.displayMode,
        platform: partial.platform,
        deviceCapabilities: partial.deviceCapabilities,
      }
    : undefined;
}

function envelope(data: unknown):
  | {
      readonly id: JsonRpcId | undefined;
      readonly method: string | undefined;
      readonly params: Record<string, unknown> | undefined;
      readonly result: Record<string, unknown> | undefined;
    }
  | undefined {
  const message = record(data);

  if (message === undefined || message["jsonrpc"] !== "2.0") return undefined;
  const id = message["id"];
  const method = message["method"];

  if (method !== undefined && typeof method !== "string") return undefined;

  return {
    id: typeof id === "string" || typeof id === "number" ? id : undefined,
    method,
    params: record(message["params"]),
    result: record(message["result"]),
  };
}

function readJson(value: unknown): Json | undefined {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;

  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;

  if (Array.isArray(value)) {
    const items = value.map(readJson);
    const json = items.filter((item): item is Json => item !== undefined);

    return json.length === items.length ? json : undefined;
  }

  if (typeof value !== "object") return undefined;
  const entries = Object.entries(value).map(([key, item]) => [key, readJson(item)] as const);
  const json = entries.filter((entry): entry is readonly [string, Json] => entry[1] !== undefined);

  return json.length === entries.length ? Object.fromEntries(json) : undefined;
}

/** Reads a canvas state: a JSON object, which is what a host saved or a shell sent. */
export function readState(value: unknown): CanvasState | undefined {
  const json = readJson(value);

  return json !== undefined && keyed(json) ? json : undefined;
}

function readFinding(value: unknown): CanvasLayoutFinding | undefined {
  const finding = record(value);

  if (finding === undefined) return undefined;
  const { rule, component, at, measured, floor, message, fix } = finding;

  return typeof rule === "string" &&
    typeof component === "string" &&
    (typeof at === "string" || at === null) &&
    typeof measured === "number" &&
    typeof floor === "number" &&
    typeof message === "string" &&
    typeof fix === "string"
    ? { rule, component, at, measured, floor, message, fix }
    : undefined;
}

function keyed(json: Json): json is CanvasState {
  return typeof json === "object" && json !== null && !Array.isArray(json);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : undefined;
}

function stringEntries(value: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, text]) =>
      typeof text === "string" ? [[name, text]] : [],
    ),
  );
}

function linkHref(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  const scheme = /^([a-z][a-z\d+-]*):/iu.exec(value)?.[1]?.toLowerCase();

  if (scheme === undefined) return value;

  if (scheme !== "http" && scheme !== "https") return undefined;

  return URL.parse(value)?.href;
}
