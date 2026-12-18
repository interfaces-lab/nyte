import { readFileSync } from "node:fs";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { ShellGeneralSettings } from "../shared/bridge-contract.ts";
import { serial } from "../shared/serial.ts";
import { writeAtomically } from "./write-atomically.ts";

/** What a fresh install does: everything opens in Nyte, as it did before there was a choice. */
export const GENERAL_DEFAULTS: ShellGeneralSettings = { openIn: "nyte", startWith: "nyte" };

const App = Type.Union([Type.Literal("nyte"), Type.Literal("code")]);

/** A change a window may ask for. */
export const GeneralChange = Type.Object(
  { openIn: Type.Optional(App), startWith: Type.Optional(App) },
  { additionalProperties: false },
);

const Kept = Type.Object({
  openIn: App,
  startWith: App,
  codeFolder: Type.Optional(Type.String()),
});

type Kept = Static<typeof Kept>;

export interface GeneralSettingsStore {
  get(): ShellGeneralSettings;
  /** Applies `change`, tells every listener, and writes it; a write that fails keeps the change for this run. */
  set(change: Partial<ShellGeneralSettings>): Promise<ShellGeneralSettings>;
  codeFolder(): string | undefined;
  keepCodeFolder(folder: string): void;
  subscribe(listener: (settings: ShellGeneralSettings) => void): () => void;
}

/**
 * The General page's settings in `path`, a JSON file in userData. Read once, synchronously, so the
 * launch window and the first file opened from Finder go where the owner chose; every change is
 * written whole and atomically, one write at a time.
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

/** The window a launch or a Dock click with nothing to open shows. */
export type StartWindow =
  | { readonly kind: "nyte" }
  | { readonly kind: "code"; readonly folder: string };

/**
 * Nyte Code needs a folder: the one its window last in front had, while it is still a folder.
 * Without one, Nyte opens instead.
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
