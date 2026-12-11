// oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-parameters -- Minimal parity shim for deleted @nyte-ai/schema package.

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };

export type JsonObject = Readonly<Record<string, Json>>;

export type Id<K extends string = string> = string & { readonly __idKind?: K };

export type ModelMode = "fast";

export const MODEL_MODES = ["fast"] as const;

export type ModelThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export const MODEL_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export interface ModelRef {
  readonly provider: string;
  readonly id: string;
}

export interface ModelInfo {
  readonly ref: ModelRef;
  readonly name: string;
  readonly reasoning: boolean;
  readonly thinking: readonly ModelThinkingLevel[];
  readonly defaultThinking: ModelThinkingLevel;
  readonly variants: readonly { readonly modes: readonly ModelMode[]; readonly ref: ModelRef }[];
  readonly contextWindow: number;
  readonly compactAt: number;
  readonly maxOutput: number;
  readonly input: readonly ("text" | "image")[];
  readonly capabilities: { readonly steer: boolean };
  readonly cost: {
    readonly input: number;
    readonly output: number;
    readonly cacheRead: number;
    readonly cacheWrite: number;
  };
}

export interface ModelCatalogView {
  readonly providers: readonly {
    readonly id: string;
    readonly name: string;
    readonly agent: boolean;
    readonly configured: boolean;
    readonly auth?: { readonly methods: readonly { readonly id: string; readonly label: string }[] };
    readonly models: readonly ModelInfo[];
    readonly listings: Readonly<Record<string, "shown" | "hidden" | "pinned">>;
  }[];
  readonly default: ModelRef | null;
}

export const MEDIA_PATH = "/api/media";
export const ORIGIN_PATTERN = /^https?:\/\/[^/\s]+$/u;

export function asId<K extends string = string>(value: string): Id<K> {
  return value;
}

export function asSeq(value: number): number {
  return value;
}

// oxlint-disable-next-line nyte-code/no-is-helper-names -- Matches legacy @nyte-ai/schema export name used by apps/app.
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// oxlint-disable-next-line nyte-code/no-is-helper-names -- Matches legacy @nyte-ai/schema export name used by apps/app.
export function isJson(value: unknown): value is Json {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }

  if (Array.isArray(value)) return value.every(isJson);
  if (typeof value === "object") return Object.values(value).every(isJson);

  return false;
}

export class SdkError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SdkError";
    this.code = code;
  }
}

export function availableModes(info: ModelInfo): readonly ModelMode[] {
  return MODEL_MODES.filter((mode) =>
    info.variants.some((variant) => variant.modes.includes(mode)),
  );
}

export function modelWithModes(info: ModelInfo, modes: readonly ModelMode[]): ModelRef {
  const wanted = availableModes(info).filter((mode) => modes.includes(mode));

  return (
    info.variants.find(
      (variant) =>
        variant.modes.length === wanted.length &&
        wanted.every((mode) => variant.modes.includes(mode)),
    )?.ref ?? info.ref
  );
}

export function selectedModes(info: ModelInfo, ref: ModelRef): readonly ModelMode[] {
  if (ref.provider === info.ref.provider && ref.id === info.ref.id) return [];

  return (
    info.variants.find(
      (variant) => variant.ref.provider === ref.provider && variant.ref.id === ref.id,
    )?.modes ?? []
  );
}

export function enabledModels(view: ModelCatalogView): readonly ModelInfo[] {
  return view.providers.flatMap((provider) =>
    provider.configured
      ? provider.models.filter((model) => (provider.listings[model.ref.id] ?? "shown") !== "hidden")
      : [],
  );
}

export interface StandardSchema<T = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: "nyte-parity";
    readonly validate: (value: unknown) => { readonly value: T; readonly issues?: undefined };
  };
}

export function standard<T = unknown>(_schema?: unknown): StandardSchema<T> {
  return {
    "~standard": {
      version: 1,
      vendor: "nyte-parity",
      validate: (value: unknown) => ({ value: value as T }),
    },
  };
}

export function compile<T = unknown>(
  _schema?: unknown,
): {
  Check: (value: unknown) => boolean;
  Decode: (value: unknown) => T;
} {
  return {
    Check: (value: unknown) => value !== undefined,
    Decode: (value: unknown) => value as T,
  };
}

export function withJson<T>(value: T): T {
  return value;
}

export function idSchema<K extends string = string>(): StandardSchema<Id<K>> {
  return standard<Id<K>>();
}

export const ModelRefType = {};
export const ThinkingType = {};
export const ExcerptSourceType = {};
export const GitHubRepositoryType = {};
export const PatchEntryType = {};
export const ConfigurationPatchType = {};
export const ToolPartStateType = {};

export const LANGUAGES = [
  { id: "typescript", name: "TypeScript", extensions: [".ts", ".tsx", ".mts"] },
  { id: "javascript", name: "JavaScript", extensions: [".js", ".jsx", ".mjs"] },
  { id: "go", name: "Go", extensions: [".go"] },
  { id: "css", name: "CSS", extensions: [".css"] },
  { id: "json", name: "JSON", extensions: [".json"] },
  { id: "markdown", name: "Markdown", extensions: [".md"] },
  { id: "shell", name: "Shell", extensions: [".sh", ".zsh"] },
] as const;

export function findLanguage(path: string): (typeof LANGUAGES)[number] | undefined {
  const lower = path.toLowerCase();

  return LANGUAGES.find((lang) => lang.extensions.some((ext) => lower.endsWith(ext)));
}

export function encodeTextFile(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function jobTaskState(status: string): "working" | "waiting" | "failed" | "done" {
  if (status === "running") return "working";
  if (status === "waiting") return "waiting";
  if (status === "failed") return "failed";

  return "done";
}

export function serial(): <T>(work: () => Promise<T>) => Promise<T> {
  let chain: Promise<unknown> = Promise.resolve();

  return <T>(work: () => Promise<T>): Promise<T> => {
    const next = chain.then(work, work);
    chain = next.then(
      () => undefined,
      () => undefined,
    );

    return next;
  };
}

export function keyedSerial<K = string>(): (key: K, work: () => Promise<unknown>) => Promise<unknown> {
  const queues = new Map<K, ReturnType<typeof serial>>();

  return (key: K, work: () => Promise<unknown>) => {
    let run = queues.get(key);

    if (run === undefined) {
      run = serial();
      queues.set(key, run);
    }

    return run(work);
  };
}
