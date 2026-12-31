import { defineConfig } from "oxlint";
import type { OxlintOverride } from "oxlint";

import { moduleMockProperties, nyteRules } from "./scripts/oxlint/nyte-rules.ts";

const compilerMemoImport = {
  name: "react",
  importNames: ["useMemo", "useCallback", "memo"],
  message:
    "React Compiler memoizes this package. Write the plain value, function, or component; fix a compiler bailout (react/todo) instead of memoizing by hand.",
};

const uiLibraryImports = [
  {
    group: ["@base-ui/**"],
    message: "Import the styled component from @nyte-ai/ui. Base UI stays inside packages/ui.",
  },
  {
    group: ["@tanstack/react-table", "@tanstack/table-core"],
    message: "Import TanStack Table and the styled table parts from @nyte-ai/ui/table.",
  },
  {
    group: ["@pierre/**"],
    message:
      "Import Pierre through @nyte-ai/ui: @nyte-ai/ui/diffs, diffs/react, diffs/edit, diffs/worker, trees or trees/react. For another Pierre module, add its re-export to packages/ui first.",
  },
];

const desktopProcessImports = (...folders: readonly string[]) =>
  folders.map((folder) => ({
    regex: `^(\\.\\./)+${folder}/`,
    message: `Code in desktop/src/${folder}/ runs in another process. Import what both sides need from desktop/src/shared/, moving it there if it is not yet.`,
  }));

const desktopProcessFolders = [
  { folder: "main", forbidden: ["preload", "renderer"] },
  { folder: "preload", forbidden: ["main", "renderer"] },
  { folder: "shared", forbidden: ["main", "preload", "renderer"] },
];

const buttonLibraryMessage =
  "Buttons come styled from @nyte-ai/ui/button and @nyte-ai/ui/toggle; pass layout through their props, not a new look.";

const runtimeLoadMessage =
  "Import modules statically. The bundler cannot follow a runtime require, and the packaged app ships no node_modules for it to find.";

const runtimeLoadImports = ["node:module", "module"].map((name) => ({
  name,
  importNames: ["createRequire"],
  message: runtimeLoadMessage,
}));

const centralIndexImports = ["central-icons", "central-icons-filled"].map((name) => ({
  name,
  message: `Import each icon from its own path, ${name}/IconName. The package's index loads all 4,565 icons, 0.8 s in every Node process that imports it.`,
}));

const labShellImports = [
  {
    name: "dialkit",
    message:
      "Prototypes take dials from useDials in the lab's shell, which shows them in the inspector.",
  },
  {
    name: "@nyte-ai/ui/appearance",
    message:
      "The lab's shell owns the display mode through the app's preferences; read it with useScheme.",
  },
];

const labDocumentRoot = {
  object: "document",
  property: "documentElement",
  message:
    "The lab's shell owns the document root. Override tokens from the inspector, or style the prototype's own element.",
};

const reflectGlobal = {
  name: "Reflect",
  message:
    "Use typed property access or direct invocation. Suppress this rule only for genuine reflection.",
};

type Rule = ["error", ...unknown[]];

// WARNING: an override's options replace the repository-wide ones. Build every no-restricted-* option with these helpers so the repository-wide entries still apply.
const restrictedImports = (
  extra: { readonly paths?: readonly object[]; readonly patterns?: readonly object[] } = {},
): Rule => [
  "error",
  {
    paths: [...runtimeLoadImports, ...centralIndexImports, ...(extra.paths ?? [])],
    patterns: [...uiLibraryImports, ...(extra.patterns ?? [])],
  },
];

const restrictedGlobals = (...extra: readonly object[]): Rule => [
  "error",
  reflectGlobal,
  { name: "require", message: runtimeLoadMessage },
  ...extra,
];

const restrictedProperties = (...extra: readonly object[]): Rule => [
  "error",
  ...moduleMockProperties,
  ...extra,
];

const restrictedNames = (names: readonly string[], message: string) =>
  names.map((name) => ({ name, message }));

const tuiKeys =
  "Bind keys in a layer in apps/tui/src/app/keys.ts. A key sends one Msg, and reduce decides what it does.";

const tuiImports = {
  paths: [
    { name: "@opentui/solid", importNames: ["useKeyboard", "useKeyHandler"], message: tuiKeys },
  ],
  patterns: [
    { group: ["@opentui/keymap", "@opentui/keymap/*"], message: tuiKeys },
    {
      regex: String.raw`(^|/)program-resume\.ts$`,
      importNames: ["encodeResume"],
      message:
        "Report a resume through createProgramReports in apps/tui/src/lib/program-reports.ts, the one place that holds the resume token.",
    },
  ],
};

const tuiMode = ["isTTY", "CI", "NO_COLOR", "FORCE_COLOR"].map((property) => ({
  property,
  message:
    "resolveMode in apps/tui/src/cli/mode.ts decides interactivity and colour. Use the Mode it returns.",
}));

const tuiUi =
  "The UI draws the screen and dispatches a Msg. Return an Effect from reduce and let the runner do the work through Ports.";

const tuiModel =
  "reduce and deriveScreen are pure. Put the time or an ID in the Msg (the runner makes IDs with Ports.ids), and leave timers and I/O to an Effect.";

const tuiRow =
  "A row waits for what a person would see: qa.sees, qa.seesLine, qa.lacks or qa.expect. Never wait for time.";

const uiSource = [
  "apps/desktop/src/renderer/**",
  "packages/ui/src/**",
  "packages/canvas/src/**",
  "packages/lab/src/**",
];

const testFiles = ["**/*.test.{ts,tsx}", "**/*.browser-test.tsx", "**/test/**", "**/e2e/**"];

const fixedPageWait = {
  object: "page",
  property: "waitForTimeout",
  message: "Wait for an observable state with a web-first matcher, never a fixed time.",
};

export default defineConfig({
  ignorePatterns: [
    ".agents/**",
    "scripts/oxlint/*/fixtures/**",
    "**/*.gen.*",
    "**/.local/**",
    "apps/web/public/**",
    "design/**",
  ],
  plugins: [
    "react",
    "eslint",
    "typescript",
    "unicorn",
    "import",
    "oxc",
    "jsx-a11y",
    "promise",
    "vitest",
  ],
  jsPlugins: [
    "./scripts/oxlint/code/index.ts",
    "./scripts/oxlint/copy/index.js",
    "./scripts/oxlint/design/index.js",
    "./scripts/oxlint/ios/index.ts",
    "./scripts/oxlint/primitives/index.js",
    "./scripts/oxlint/testing/index.ts",
  ],
  categories: {
    correctness: "off",
  },
  rules: {
    ...nyteRules,
    "eslint/no-restricted-globals": restrictedGlobals(),
    "eslint/no-restricted-imports": restrictedImports(),
    "react/todo": "error",
  },
  options: {
    typeAware: true,
    reportUnusedDisableDirectives: "error",
  },
  settings: {
    "react-hooks": { additionalEffectHooks: "(useMountEffect)" },
    shadcn: { ui: "@nyte-ai/ui" },
  },
  overrides: [
    {
      files: ["apps/web/**"],
      jsPlugins: ["@shadcn/lint"],
      rules: {
        "shadcn/no-unknown-classes": [
          "error",
          { allow: ["doc", "doc-*", "docs-*", "design", "design-*"] },
        ],
        "shadcn/no-arbitrary-values": ["error", { allow: ["layout"] }],
        "shadcn/no-raw-colors": "error",
        "nyte-primitives/complete-composition": "error",
        "shadcn/no-inline-styles": "error",
        "shadcn/require-static-classes": "error",
        "shadcn/no-restyle": [
          "error",
          {
            allow: ["layout"],
            contracts: [
              { pattern: "^Input$", allow: ["layout", "typography"] },
              {
                pattern: "^(MenuTrigger|popoverPartsTrigger)$",
                allow: ["layout", "color", "typography", "spacing", "shape", "effects", "motion"],
              },
            ],
          },
        ],
      },
    },
    {
      files: ["apps/web/src/routes/opengraph-image*", "apps/web/src/routes/og/**"],
      rules: { "shadcn/no-inline-styles": "off" },
    },
    {
      files: ["**/*.cjs", "**/*.test.{ts,tsx}", "scripts/**"],
      rules: {
        "eslint/no-restricted-globals": ["error", reflectGlobal],
        "eslint/no-restricted-imports": ["error", { patterns: uiLibraryImports }],
      },
    },
    {
      files: testFiles,
      rules: { "typescript/no-non-null-assertion": "off", "nyte-code/no-direct-effect": "off" },
    },
    {
      files: ["**/*.{js,mjs,cjs,jsx}"],
      rules: { "typescript/use-unknown-in-catch-callback-variable": "off" },
    },
    {
      files: [
        "**/*.config.{ts,mts,js,mjs}",
        "**/fixtures/**",
        "scripts/oxlint/**",
        "packages/canvas/test/probes/**",
        "apps/ios/src/app/**",
        "packages/ai/worker/index.ts",
        "packages/agent/extensions/**",
      ],
      rules: { "import/no-default-export": "off" },
    },
    {
      files: ["apps/tui/src/**/*.tsx"],
      rules: { "react/immutability": "off" },
    },
    {
      files: ["apps/desktop/e2e/**"],
      rules: {
        "eslint/no-restricted-properties": restrictedProperties(
          fixedPageWait,
          {
            object: "page",
            property: "emulateMedia",
            message:
              "Emulating media on the user's live window changes its theme until the connection closes. Use an isolated test context.",
          },
          ...["screenshot", "screencast"].map((property) => ({
            object: "page",
            property,
            message: "A page capture leaves the window's vibrancy black. Capture the window.",
          })),
        ),
      },
    },
    {
      files: ["apps/tui/**"],
      rules: {
        "eslint/no-console": "error",
        "eslint/no-shadow": "error",
        "eslint/no-underscore-dangle": ["error", { allow: ["_exhaustive"] }],
        "eslint/no-unmodified-loop-condition": "error",
        "eslint/no-unexpected-multiline": "error",
        "eslint/no-useless-call": "error",
        "typescript/consistent-return": "error",
        "unicorn/consistent-function-scoping": "error",
        "unicorn/no-array-reverse": "error",
        "unicorn/no-array-sort": "error",
        "import/no-unassigned-import": "error",
      },
    },
    {
      files: ["apps/tui/src/**", "apps/tui/dev/**"],
      excludeFiles: ["apps/tui/src/cli/mode.ts"],
      rules: { "eslint/no-restricted-properties": restrictedProperties(...tuiMode) },
    },
    {
      files: ["apps/tui/src/**"],
      excludeFiles: ["apps/tui/src/app/keys.ts", "apps/tui/src/lib/program-reports.ts"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports(tuiImports),
        "nyte-code/no-snake-case-fields": "error",
      },
    },
    {
      files: ["apps/tui/src/ui/**"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          paths: tuiImports.paths,
          patterns: [...tuiImports.patterns, { group: ["node:*", "bun", "open"], message: tuiUi }],
        }),
        "eslint/no-restricted-globals": restrictedGlobals(
          ...restrictedNames(["process", "Bun", "fetch"], tuiUi),
        ),
      },
    },
    {
      files: ["apps/tui/src/model/**"],
      rules: {
        "eslint/no-restricted-globals": restrictedGlobals(
          ...restrictedNames(
            ["crypto", "process", "Bun", "fetch", "performance", "setTimeout", "setInterval"],
            tuiModel,
          ),
        ),
        "eslint/no-restricted-properties": restrictedProperties(
          ...tuiMode,
          { object: "Date", property: "now", message: tuiModel },
          { object: "Math", property: "random", message: tuiModel },
        ),
      },
    },
    {
      files: ["apps/tui/e2e/interactions.ts"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          paths: restrictedNames(["node:timers/promises", "timers/promises"], tuiRow),
        }),
        "eslint/no-restricted-globals": restrictedGlobals(
          ...restrictedNames(["setTimeout", "setInterval"], tuiRow),
        ),
        "eslint/no-restricted-properties": restrictedProperties({
          object: "Bun",
          property: "sleep",
          message: tuiRow,
        }),
      },
    },
    {
      files: ["apps/desktop/src/renderer/**/*.{ts,tsx}"],
      excludeFiles: ["**/*test.{ts,tsx}"],
      rules: {
        "nyte-code/folder-order": "error",
      },
    },
    {
      files: ["apps/desktop/src/renderer/**/*.{ts,tsx}"],
      rules: {
        "react/forbid-elements": [
          "error",
          { forbid: [{ element: "button", message: buttonLibraryMessage }] },
        ],
        "eslint/no-restricted-imports": restrictedImports({
          paths: [compilerMemoImport],
          patterns: [...desktopProcessImports("main", "preload")],
        }),
      },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({ paths: [compilerMemoImport] }),
      },
    },
    {
      files: ["apps/ios/src/composer/**/*.{ts,tsx}"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          paths: [
            compilerMemoImport,
            {
              name: "../ui/glass.tsx",
              importNames: ["GlassDisc"],
              message:
                "iOS can fail to draw a glass disc on the composer's glass, which leaves its ink on the capsule. Fill the disc with a solid colour, as ActionDisc does.",
            },
          ],
        }),
      },
    },
    {
      files: [...uiSource, "apps/web/src/**"],
      excludeFiles: [
        "packages/ui/src/styles/**",
        "apps/web/src/routes/opengraph-image*",
        "apps/web/src/routes/og/**",
      ],
      rules: {
        "nyte-design/control-size": "error",
        "nyte-design/touch-in-tokens": "error",
        "nyte-design/spacing-scale": "error",
        "nyte-design/size-grid": "error",
        "nyte-design/no-raw-colors": "error",
        "nyte-design/no-raw-font-weight": "error",
        "nyte-design/guarded-hover": "error",
        "nyte-design/logical-properties": "error",
        "nyte-design/no-light-dark-outside-tokens": "error",
        "nyte-design/no-faded-ink": "error",
        "nyte-design/disabled-ink": "error",
        "nyte-design/inset-holds-gap": "error",
        "nyte-design/stylex-import-handles": "error",
        "nyte-primitives/no-clickable-non-control": "error",
        "nyte-primitives/drag-only-touch-action": "error",
        "nyte-primitives/popup-pointer-over": "error",
        "nyte-primitives/restore-popup-focus": "error",
        "nyte-copy/specific-confirm-label": "error",
        "nyte-copy/no-disabled-caption": "error",
        "nyte-copy/title-case-control-label": "error",
        "nyte-primitives/complete-composition": "error",
        "nyte-primitives/no-boolean-variants": "error",
      },
    },
    {
      files: uiSource,
      excludeFiles: testFiles,
      rules: { "nyte-design/no-inline-style": "error" },
    },
    {
      files: [...uiSource, "apps/web/src/**"],
      excludeFiles: [
        "packages/ui/**",
        "apps/web/src/routes/opengraph-image*",
        "apps/web/src/routes/og/**",
      ],
      rules: { "nyte-design/text-preset": "error" },
    },
    {
      files: ["apps/web/src/**/*.{ts,tsx}"],
      excludeFiles: ["apps/web/src/components/landing/hero-5/core-mosaic.tsx"],
      rules: {
        "react/forbid-elements": [
          "error",
          { forbid: [{ element: "button", message: buttonLibraryMessage }] },
        ],
      },
    },
    {
      files: uiSource,
      excludeFiles: ["packages/ui/**"],
      rules: { "nyte-primitives/no-restyle": "error" },
    },
    {
      files: [...uiSource, "apps/web/src/**"],
      excludeFiles: [
        "packages/ui/**",
        "apps/web/src/routes/opengraph-image*",
        "apps/web/src/routes/og/**",
      ],
      rules: {
        "nyte-design/radius-scale": "error",
        "nyte-design/color-role-property": "error",
      },
    },
    {
      files: ["apps/desktop/src/renderer/**"],
      excludeFiles: testFiles,
      rules: { "nyte-design/spacing-decision": "warn" },
    },
    {
      files: [
        "apps/desktop/src/renderer/editing/markdown.stylex.ts",
        "apps/desktop/src/renderer/editing/markdown-document.tsx",
        "apps/desktop/src/renderer/language/hover-doc.tsx",
      ],
      rules: { "nyte-design/spacing-decision": ["warn", { prose: true }] },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      rules: {
        "nyte-primitives/accessible-pressable": "error",
        "nyte-copy/specific-confirm-label": "error",
      },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      rules: {
        "nyte-ios/flat-source": "error",
        "nyte-ios/css-line-height": "error",
        "react/forbid-component-props": [
          "error",
          {
            forbid: [
              {
                propName: "scheme",
                message:
                  "Kit components take no scheme prop. Wrap a camera or photo surface in DarkScheme instead.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      excludeFiles: ["apps/ios/src/ui/theme.ts", "apps/ios/src/ui/icon-tints.ts"],
      rules: { "nyte-ios/theme-values": "error" },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}", "packages/sdk/src/**/*.{ts,tsx}"],
      excludeFiles: ["packages/sdk/src/server/node.ts", "packages/sdk/src/server/testing.ts"],
      rules: { "nyte-ios/hermes-apis": "error" },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      excludeFiles: [
        "apps/ios/src/computers/host-http.ts",
        "apps/ios/src/computers/tailnet.ts",
        "apps/ios/src/media/photo-export.ts",
      ],
      rules: {
        "eslint/no-restricted-globals": restrictedGlobals(
          ...restrictedNames(
            ["fetch", "WebSocket"],
            "React Native's network calls skip Nyte's own Tailscale node, so they fail on the built-in route. Reach a server through hostDownload, hostUpload or hostHead (computers/host-http.ts), or a socket from hostSocket or controlSocket (computers/tailnet.ts).",
          ),
        ),
      },
    },
    {
      files: ["apps/ios/src/widget/**/*.{ts,tsx}"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          patterns: [
            {
              group: ["**", "!./*", "!@use-voltra/ios"],
              message:
                "The widget extension runs the Live Activity from src/widget/ alone, without React Native or the app. Import only @use-voltra/ios and files in src/widget/; code that needs more belongs in the app, which may import from src/widget/.",
            },
          ],
        }),
      },
    },
    {
      files: ["apps/ios/src/app/**/*.{ts,tsx}"],
      excludeFiles: ["apps/ios/src/app/_layout.tsx"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          paths: [compilerMemoImport],
          patterns: [
            {
              group: [
                "react-native",
                "react-native-*",
                "react-strict-dom",
                "@expo/ui",
                "@expo/ui/*",
                "expo-glass-effect",
                "expo-image",
                "@legendapp/list",
              ],
              message:
                "A route file holds no view code. Draw it in the owning feature's screen and render that screen here.",
            },
          ],
        }),
      },
    },
    {
      files: ["packages/ui/**"],
      excludeFiles: ["packages/ui/src/**"],
      rules: { "eslint/no-restricted-imports": "off" },
    },
    {
      files: ["packages/ui/src/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          { paths: [...runtimeLoadImports, ...centralIndexImports] },
        ],
      },
    },
    {
      files: ["packages/ui/src/**/*.doc.ts"],
      rules: {
        "typescript/consistent-type-imports": ["error", { disallowTypeAnnotations: false }],
      },
    },
    {
      files: ["packages/sdk/src/view/**", "packages/sdk/src/react/**"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          patterns: [
            {
              group: [
                "react-dom",
                "react-dom/*",
                "react-native",
                "@stylexjs/*",
                "@nyte-ai/ui",
                "@nyte-ai/ui/*",
              ],
              message:
                "The SDK's view and react layers run on the desktop and the phone: no DOM, no React Native, no styles. Keep platform code in the app.",
            },
          ],
        }),
      },
    },
    {
      files: ["packages/sdk/src/view/**"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          paths: [
            {
              name: "react",
              message:
                "@nyte-ai/sdk/view is plain data to view models. Put a hook in @nyte-ai/sdk/react.",
            },
          ],
          patterns: [
            {
              group: [
                "react-dom",
                "react-dom/*",
                "react-native",
                "@stylexjs/*",
                "@nyte-ai/ui",
                "@nyte-ai/ui/*",
                "../react/*",
              ],
              message:
                "@nyte-ai/sdk/view is plain data to view models: no React, DOM, React Native or styles.",
            },
          ],
        }),
        "eslint/no-restricted-globals": restrictedGlobals(
          ...restrictedNames(
            ["window", "document", "localStorage", "navigator", "location"],
            "@nyte-ai/sdk/view runs on the phone too; take what it needs as a parameter.",
          ),
        ),
      },
    },
    {
      files: ["packages/lab/src/**/*.{ts,tsx}"],
      excludeFiles: ["packages/lab/src/shell/**"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({ paths: labShellImports }),
        "eslint/no-restricted-properties": restrictedProperties(labDocumentRoot),
      },
    },
    {
      files: ["packages/lab/src/studio/**/*.{ts,tsx}"],
      rules: {
        "eslint/no-restricted-properties": restrictedProperties(labDocumentRoot, {
          object: "Math",
          property: "random",
          message:
            "A film renders the same frames every time. Draw from rng(seed) in studio/sound/render.ts, seeded from the film's own values.",
        }),
      },
    },
    {
      files: ["packages/lab/src/studio/films/**"],
      rules: { "nyte-design/no-raw-colors": "off" },
    },
    {
      files: [
        "packages/lab/src/studio/films/*/**/*.{ts,tsx}",
        "packages/lab/src/studio/actors/**/*.{ts,tsx}",
      ],
      rules: { "nyte-code/no-film-stills": "error" },
    },
    ...desktopProcessFolders.map(({ folder, forbidden }): OxlintOverride => ({
      files: [`apps/desktop/src/${folder}/**`],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          patterns: desktopProcessImports(...forbidden),
        }),
      },
    })),
    {
      files: [...uiSource, "apps/web/src/**"],
      excludeFiles: [
        "packages/ui/src/styles/**",
        "apps/web/src/routes/opengraph-image*",
        "apps/web/src/routes/og/**",
      ],
      rules: {
        "nyte-design/no-important": "error",
        "nyte-design/composited-loops": "error",
        "nyte-design/no-all-caps": "error",
        "nyte-design/material-blur": "error",
        "nyte-copy/plain-punctuation": "error",
      },
    },
    {
      files: ["apps/desktop/src/renderer/code/**"],
      excludeFiles: testFiles,
      rules: { "nyte-copy/curly-apostrophes": "error" },
    },
    {
      files: ["apps/desktop/src/main/**", "apps/desktop/src/renderer/**"],
      rules: {
        "eslint/no-restricted-properties": restrictedProperties(
          {
            property: "sendInputEvent",
            message:
              "Send agent input through CDP (cdpClick, cdpKey in main/browser/browser-runtime.ts) inside keepingKeyboard, so the page gets trusted events and keyboard focus comes back.",
          },
          {
            property: "setMarkers",
            message:
              "Pierre's setMarkers throws while the editor has no text document. Call showMarkers from editing/pierre-editor.ts, and apply markers again when the editor attaches.",
          },
        ),
      },
    },
    {
      files: ["apps/desktop/src/main/browser/browser-policy.ts"],
      rules: {
        "eslint/no-restricted-imports": restrictedImports({
          paths: [
            {
              name: "electron",
              message:
                "browser-policy.ts holds the browser's pure rules and is tested without Electron. Call Electron from browser.ts or browser-surface-events.ts and pass plain values here.",
            },
          ],
          patterns: desktopProcessImports("preload", "renderer"),
        }),
      },
    },
  ],
});
