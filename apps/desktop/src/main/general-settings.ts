import { readFileSync } from "node:fs";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { ShellGeneralSettings } from "../shared/bridge-contract.ts";
import { serial } from "../shared/serial.ts";
import { writeAtomically } from "./write-atomically.ts";

export const GENERAL_DEFAULTS = {
  openIn: "nyte",
  startWith: "nyte",
  installUpdates: true,
  dockIcon: "system",
  menuBarIcon: true,
} as const satisfies ShellGeneralSettings;

const DockIcon = Type.Enum(["system", "day", "night"]);

const App = Type.Union([Type.Literal("nyte"), Type.Literal("code")]);

export const GeneralChange = Type.Object(
  {
    openIn: Type.Optional(App),
    startWith: Type.Optional(App),
    installUpdates: Type.Optional(Type.Boolean()),
    dockIcon: Type.Optional(DockIcon),
    menuBarIcon: Type.Optional(Type.Boolean()),
    onboarded: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const Kept = Type.Object({
  openIn: App,
  startWith: App,
  installUpdates: Type.Optional(Type.Boolean()),
  dockIcon: Type.Optional(DockIcon),
  menuBarIcon: Type.Optional(Type.Boolean()),
  onboarded: Type.Optional(Type.Boolean()),
  codeFolder: Type.Optional(Type.String()),
});

type Kept = Static<typeof Kept>;

export interface GeneralSettingsStore {
  get(): ShellGeneralSettings;
  set(change: Partial<ShellGeneralSettings>): Promise<ShellGeneralSettings>;
  codeFolder(): string | undefined;
  keepCodeFolder(folder: string): void;
  subscribe(listener: (settings: ShellGeneralSettings) => void): () => void;
}

/**
 * `firstRun` is true when Nyte has never run on this Mac. Onboarding is then owed until it finishes,
 * even across a quit. Settings kept from before onboarding existed count as onboarded.
 */
export function generalSettingsStore(
  path: string,
  read: (path: string) => string = (file) => readFileSync(file, "utf8"),
  write: (path: string, text: string) => Promise<void> = writeAtomically,
  firstRun = false,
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
    dockIcon: kept.dockIcon ?? GENERAL_DEFAULTS.dockIcon,
    menuBarIcon: kept.menuBarIcon ?? GENERAL_DEFAULTS.menuBarIcon,
    onboarded: kept.onboarded ?? true,
  });

  const save = (): Promise<void> => {
    const contents = `${JSON.stringify(kept)}\n`;

    return writes.run(() => write(path, contents));
  };

  if (firstRun && kept.onboarded === undefined) {
    kept = { ...kept, onboarded: false };
    void save().catch(() => undefined);
  }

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

export type StartWindow =
  | { readonly kind: "nyte" }
  | { readonly kind: "code"; readonly folder: string };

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
