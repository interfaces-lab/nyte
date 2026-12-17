import type { OxlintOverride } from "oxlint";

import { moduleMockProperties } from "./nyte-rules.ts";

interface Restriction {
  readonly message: string;
}

/** The repository-wide restrictions an override has to repeat, since an override's options replace them. */
interface Base {
  readonly globals: readonly (Restriction & { readonly name: string })[];
  readonly paths: readonly (Restriction & { readonly name: string })[];
  readonly patterns: readonly Restriction[];
}

const keysMessage =
  "Bind keys in a layer in apps/tui/src/app/keys.ts. A key sends one Msg, and reduce decides what it does.";

const reportsMessage =
  "Write OSC 7501 and 7577 through createProgramReports in apps/tui/src/lib/program-reports.ts. It skips repeats, sends them again when the terminal comes back, and clears them on exit.";

const uiMessage =
  "The UI draws the screen and dispatches a Msg. Return an Effect from reduce and let the runner do the work through Ports.";

const modelMessage =
  "reduce and deriveScreen are pure. Put the time or an ID in the Msg (the runner makes IDs with Ports.ids), and leave timers and I/O to an Effect.";

const rowMessage =
  "A row waits for what a person would see: qa.sees, qa.seesLine, qa.lacks or qa.expect. Never wait for time.";

const modeProperties = ["isTTY", "CI", "NO_COLOR", "FORCE_COLOR"].map((property) => ({
  property,
  message:
    "resolveMode in apps/tui/src/cli/mode.ts decides interactivity and colour. Use the Mode it returns: mode.interactive, mode.tty, mode.stdout.color.",
}));

const restricted = (names: readonly string[], message: string) =>
  names.map((name) => ({ name, message }));

function imports(base: Base, ui: boolean) {
  return {
    paths: [
      ...base.paths,
      {
        name: "@opentui/solid",
        importNames: ["useKeyboard", "useKeyHandler"],
        message: keysMessage,
      },
    ],
    patterns: [
      ...base.patterns,
      { group: ["@opentui/keymap", "@opentui/keymap/*"], message: keysMessage },
      {
        regex: String.raw`(^|/)program-status\.ts$`,
        importNames: ["encode", "CLEARED"],
        message: reportsMessage,
      },
      {
        regex: String.raw`(^|/)program-resume\.ts$`,
        importNames: ["encodeResume"],
        message: reportsMessage,
      },
      ...(ui ? [{ group: ["node:*", "bun", "open"], message: uiMessage }] : []),
    ],
  };
}

/** The TUI's architecture: one owner for the terminal mode, keys and terminal reports, a pure model, and a UI that only dispatches. */
export function tuiOverrides(base: Base): OxlintOverride[] {
  return [
    {
      files: ["apps/tui/src/**", "apps/tui/dev/**"],
      excludeFiles: ["apps/tui/src/cli/mode.ts"],
      rules: {
        "eslint/no-restricted-properties": ["error", ...moduleMockProperties, ...modeProperties],
      },
    },
    {
      files: ["apps/tui/src/**"],
      excludeFiles: ["apps/tui/src/app/keys.ts", "apps/tui/src/lib/program-reports.ts"],
      rules: {
        "eslint/no-restricted-imports": ["error", imports(base, false)],
        "nyte-code/no-snake-case-fields": "error",
      },
    },
    {
      files: ["apps/tui/src/ui/**"],
      rules: {
        "eslint/no-restricted-imports": ["error", imports(base, true)],
        "eslint/no-restricted-globals": [
          "error",
          ...base.globals,
          ...restricted(["process", "Bun", "fetch"], uiMessage),
        ],
      },
    },
    {
      files: ["apps/tui/src/model/**"],
      rules: {
        "eslint/no-restricted-globals": [
          "error",
          ...base.globals,
          ...restricted(
            [
              "crypto",
              "process",
              "Bun",
              "fetch",
              "performance",
              "setTimeout",
              "setInterval",
              "queueMicrotask",
            ],
            modelMessage,
          ),
        ],
        "eslint/no-restricted-properties": [
          "error",
          ...moduleMockProperties,
          ...modeProperties,
          { object: "Date", property: "now", message: modelMessage },
          { object: "Math", property: "random", message: modelMessage },
        ],
      },
    },
    {
      files: ["apps/tui/e2e/interactions.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [
              ...base.paths,
              ...restricted(["node:timers/promises", "timers/promises"], rowMessage),
            ],
            patterns: base.patterns,
          },
        ],
        "eslint/no-restricted-globals": [
          "error",
          ...base.globals,
          ...restricted(["setTimeout", "setInterval"], rowMessage),
        ],
        "eslint/no-restricted-properties": [
          "error",
          ...moduleMockProperties,
          { object: "Bun", property: "sleep", message: rowMessage },
        ],
      },
    },
  ];
}
