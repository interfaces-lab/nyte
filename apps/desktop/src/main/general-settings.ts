import { readFileSync } from "node:fs";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { ShellGeneralSettings } from "../shared/bridge-contract.ts";
import { serial } from "../shared/serial.ts";
import { writeAtomically } from "./write-atomically.ts";

/**
 * The General settings of a fresh install: files open in Nyte, the app starts on Nyte, and updates
 * install on their own.
 */
export const GENERAL_DEFAULTS = {
  openIn: "nyte",
  startWith: "nyte",
  installUpdates: true,
} as const satisfies ShellGeneralSettings;

const App = Type.Union([Type.Literal("nyte"), Type.Literal("code")]);

/**
 * The schema of a change a window may send to the General settings. Every field is optional, and
 * a change with any other field is refused.
 */
export const GeneralChange = Type.Object(
  {
    openIn: Type.Optional(App),
    startWith: Type.Optional(App),
    installUpdates: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const Kept = Type.Object({
  openIn: App,
  startWith: App,
  installUpdates: Type.Optional(Type.Boolean()),
  codeFolder: Type.Optional(Type.String()),
});

type Kept = Static<typeof Kept>;

/** The General settings, kept in a JSON file. */
export interface GeneralSettingsStore {
  /** Returns the current settings. */
  get(): ShellGeneralSettings;
  /**
   * Applies `change`, tells every listener, writes the file, and resolves to the new settings.
   * When the write fails the promise rejects, but the change still holds until the app quits.
   */
  set(change: Partial<ShellGeneralSettings>): Promise<ShellGeneralSettings>;
  /** Returns the folder of the Code window last in front, for starting on Nyte Code. */
  codeFolder(): string | undefined;
  /** Remembers `folder` as the Code window's folder. A failed write is ignored. */
  keepCodeFolder(folder: string): void;
  /** Calls `listener` with the settings after every change. Returns a function that unsubscribes. */
  subscribe(listener: (settings: ShellGeneralSettings) => void): () => void;
}

/**
 * Opens the General settings stored in `path`, a JSON file in userData. The file is read once,
 * synchronously, so the launch window and the first file opened from Finder already follow the
 * person's choice. A missing, unreadable or invalid file gives {@link GENERAL_DEFAULTS}. Each change
 * rewrites the whole file atomically, one write at a time. Tests pass their own `read` and
 * `write`.
 */
export function generalSettingsStore(
  path: string,
  read: (path: string) => string = (file) => readFileSync(file, "utf8"),
  write: (path: string, text: string) => Promise<void> = writeAtomically,
): GeneralSettingsStore {
  let kept: Kept;

  try {
    const parsed: unknown = JSON.parse(read(path));

    kept = Value.Check(Kept, parsed) ? parsed : GENERAL_DEFAULTS;
  } catch {
    kept = GENERAL_DEFAULTS;
  }

  const writes = serial();
  const listeners = new Set<(settings: ShellGeneralSettings) => void>();

  const settings = (): ShellGeneralSettings => ({
    openIn: kept.openIn,
    startWith: kept.startWith,
    installUpdates: kept.installUpdates ?? GENERAL_DEFAULTS.installUpdates,
  });

  const save = (): Promise<void> => {
    const contents = `${JSON.stringify(kept)}\n`;

    return writes.run(() => write(path, contents));
  };

  return {
    get: settings,
    async set(change) {
      kept = { ...kept, ...change };
      const next = settings();

      for (const listener of listeners) listener(next);
      await save();

      return next;
    },
    codeFolder: () => kept.codeFolder,
    keepCodeFolder(folder) {
      if (folder === kept.codeFolder) return;
      kept = { ...kept, codeFolder: folder };
      void save().catch(() => undefined);
    },
    subscribe(listener) {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };
}

/** The window that a launch, or a Dock click with nothing open, shows. */
export type StartWindow =
  | { readonly kind: "nyte" }
  | { readonly kind: "code"; readonly folder: string };

/**
 * Picks the window to start on. Nyte Code needs a folder, the one its window last in front had,
 * and `isFolder` must confirm it still exists. Without one, the app starts on Nyte instead.
 */
export function startWindow(
  settings: ShellGeneralSettings,
  codeFolder: string | undefined,
  isFolder: (path: string) => boolean,
): StartWindow {
  if (settings.startWith === "code" && codeFolder !== undefined && isFolder(codeFolder)) {
    return { kind: "code", folder: codeFolder };
  }

  return { kind: "nyte" };
}
