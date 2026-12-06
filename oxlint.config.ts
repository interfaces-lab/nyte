import { defineConfig } from "oxlint";
import type { OxlintOverride } from "oxlint";

import { moduleMockProperties, nyteRules } from "./scripts/oxlint/nyte-rules.ts";

const rendererCoreImports = [
  {
    name: "@nyte-ai/core",
    allowTypeImports: true,
    message:
      "The renderer takes only types from @nyte-ai/core. Runtime values come from @nyte-ai/sdk and @nyte-ai/schema.",
  },
];

const clientHostImports = {
  group: ["@nyte-ai/host", "@nyte-ai/host/**"],
  message: "Client code never imports @nyte-ai/host. Reach the host through @nyte-ai/sdk/client.",
};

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
      "Import Pierre through @nyte-ai/ui/<same subpath without @pierre/>, e.g. @nyte-ai/ui/diffs/react.",
  },
];

const conceptFolderImports = ["chats", "window"].map((folder) => ({
  group: [`**/${folder}/*`, `!**/${folder}/index.ts`],
  message: `Import ${folder}/ through ${folder}/index.ts. Its other files are internal; export what you need from the index.`,
}));

const desktopProcessImports = (...folders: readonly string[]) =>
  folders.map((folder) => ({
    regex: `^(\\.\\./)+${folder}/`,
    message: `Code in desktop/src/${folder}/ runs in another process. Import what both sides need from desktop/src/shared/, moving it there if it is not yet.`,
  }));

const desktopProcessFolders = [
  { folder: "main", forbidden: ["workers", "preload"] },
  { folder: "host", forbidden: ["main", "preload"] },
  { folder: "workers", forbidden: ["main", "host", "preload"] },
  { folder: "preload", forbidden: ["main", "host", "workers"] },
  { folder: "shared", forbidden: ["main", "host", "workers", "preload"] },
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

const reflectGlobal = {
  name: "Reflect",
  message:
    "Use typed property access or direct invocation. Suppress this rule only for genuine reflection.",
};

const uiSource = [
  "apps/app/src/**",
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

const canvasKitImport = {
  name: "nyte/canvas",
  message: "nyte/canvas only resolves in the canvas runtime. Import it only from *.view.tsx files.",
};

export default defineConfig({
  ignorePatterns: [
    "output/**",
    ".agents/**",
    "scripts/oxlint/landmines/**",
    "**/worker-configuration.d.ts",
    "**/routeTree.gen.ts",
    "**/*.gen.*",
    "**/models.generated*",
    "**/.local/**",
    "packages/host/test/fixtures/language/**",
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
    "./apps/app/lint/composition.js",
    "./apps/app/lint/design-scale.js",
    "./apps/app/lint/interactions.js",
    "./apps/app/lint/restyle.js",
    "./scripts/oxlint/landmines/style.ts",
    "./scripts/oxlint/landmines/testing.ts",
    "./scripts/oxlint/nyte-code/index.ts",
  ],
  categories: {
    correctness: "off",
  },
  rules: {
    ...nyteRules,
    "eslint/no-restricted-globals": [
      "error",
      reflectGlobal,
      { name: "require", message: runtimeLoadMessage },
    ],
    "eslint/no-restricted-imports": [
      "error",
      { paths: runtimeLoadImports, patterns: uiLibraryImports },
    ],
    "react/todo": "error",
  },
  options: {
    typeAware: true,
    reportUnusedDisableDirectives: "error",
  },
  settings: {
    "react-hooks": { additionalEffectHooks: "(useMountEffect)" },
    shadcn: { ui: "@nyte-ai/ui" },
    tailwindcss: { callees: ["clsx", "cva", "cn"] },
  },
  overrides: [
    {
      files: ["apps/web/**"],
      jsPlugins: ["@shadcn/lint"],
      rules: {
        "shadcn/no-unknown-classes": [
          "error",
          { allow: ["doc", "doc-*", "docs-*", "cloud-*", "design", "design-*"] },
        ],
        "shadcn/no-arbitrary-values": ["error", { allow: ["layout"] }],
        "shadcn/no-raw-colors": "error",
        "nyte-composition/complete-composition": "error",
        "shadcn/no-inline-styles": "error",
        "shadcn/require-static-classes": "error",
        "shadcn/no-restyle": [
          "error",
          {
            allow: ["layout"],
            contracts: [
              { pattern: "^Input$", allow: ["layout", "typography"] },
              {
                pattern: "^(MenuTrigger|popoverPartsTrigger|SliderRoot)$",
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
        "**/lint/*.js",
        "**/fixtures/**",
        "scripts/oxlint/**",
        "apps/app/src/lib/deferred-urls.ts",
        "packages/canvas/test/probes/**",
        "packages/examples/**",
        "apps/ios/src/app/**",
        "packages/plugin/src/**",
        "apps/tui/src/{codemode-wasm,docs-files,photon-wasm}.ts",
        "packages/ai/worker/index.ts",
      ],
      rules: { "import/no-default-export": "off" },
    },
    {
      files: ["apps/tui/src/**/*.tsx"],
      rules: {
        "react/refs": "off",
        "react/immutability": "off",
        "react/todo": "off",
      },
    },
    {
      files: ["apps/app/e2e/**", "apps/desktop/e2e/**"],
      rules: {
        "react/rules-of-hooks": "off",
        "eslint/no-restricted-properties": ["error", ...moduleMockProperties, fixedPageWait],
      },
    },
    {
      files: ["apps/desktop/e2e/**"],
      rules: {
        "eslint/no-restricted-properties": [
          "error",
          ...moduleMockProperties,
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
        ],
      },
    },
    {
      files: ["apps/tui/**", "packages/plugin/**"],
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
      files: [
        "packages/ai/src/api/**",
        "packages/ai/src/models.ts",
        "packages/ai/src/models-store.ts",
        "packages/ai/src/utils/**",
        "packages/ai/src/auth/**",
        "packages/ai/scripts/**",
        "packages/ai/src/env-api-keys.ts",
        "packages/ai/src/session-resources.ts",
      ],
      rules: {
        "typescript/no-floating-promises": "off",
        "eslint/no-constant-binary-expression": "off",
        "unicorn/no-useless-fallback-in-spread": "off",
        "eslint/no-unused-vars": "off",
        "eslint/no-useless-escape": "off",
        "typescript/restrict-template-expressions": "off",
        "typescript/no-redundant-type-constituents": "off",
        "typescript/unbound-method": "off",
        "typescript/require-array-sort-compare": "off",
        "typescript/no-base-to-string": "off",
        "eslint/complexity": "off",
      },
    },
    {
      files: ["**/*.test.ts", "**/*.test.tsx"],
      rules: {
        "typescript/no-floating-promises": "off",
      },
    },
    {
      files: ["packages/schema/src/model/model.ts"],
      rules: {
        "typescript/no-redundant-type-constituents": "off",
      },
    },
    ...[
      { files: ["apps/app/src/**/*.{ts,tsx}"], corePaths: [] },
      { files: ["apps/desktop/src/renderer/**/*.{ts,tsx}"], corePaths: rendererCoreImports },
    ].map(({ files, corePaths }): OxlintOverride => ({
      files,
      rules: {
        "react/forbid-elements": [
          "error",
          { forbid: [{ element: "button", message: buttonLibraryMessage }] },
        ],
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: [...corePaths, compilerMemoImport, ...runtimeLoadImports],
            patterns: [...uiLibraryImports, ...conceptFolderImports, clientHostImports],
          },
        ],
      },
    })),
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          { paths: [compilerMemoImport, ...runtimeLoadImports], patterns: uiLibraryImports },
        ],
      },
    },
    {
      files: uiSource,
      excludeFiles: ["packages/ui/src/styles/**"],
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
        "nyte-interactions/no-clickable-non-control": "error",
        "nyte-interactions/drag-only-touch-action": "error",
        "nyte-interactions/restore-popup-focus": "error",
        "nyte-interactions/specific-confirm-label": "error",
        "nyte-interactions/no-disabled-caption": "error",
        "nyte-interactions/title-case-control-label": "error",
        "nyte-interactions/no-stacked-fills": "error",
        "nyte-composition/complete-composition": "error",
      },
    },
    {
      files: uiSource,
      excludeFiles: ["packages/ui/**"],
      rules: { "nyte-restyle/no-restyle": "error" },
    },
    {
      files: [
        "apps/app/**/*.{ts,tsx}",
        "packages/ui/**/*.{ts,tsx}",
        "packages/lab/**/*.{ts,tsx}",
        "apps/ios/**/*.{ts,tsx}",
      ],
      rules: { "nyte-interactions/named-stylex-imports": "error" },
    },
    {
      files: ["apps/ios/src/**/*.{ts,tsx}"],
      rules: {
        "nyte-interactions/accessible-pressable": "error",
        "nyte-interactions/specific-confirm-label": "error",
      },
    },
    {
      files: ["apps/app/src/**/*.test.{ts,tsx}"],
      rules: {
        "eslint/no-restricted-imports": ["error", { patterns: uiLibraryImports }],
      },
    },
    {
      files: ["apps/app/src/**/*.browser-test.tsx"],
      rules: {
        "react/forbid-elements": "off",
        "nyte-interactions/no-clickable-non-control": "off",
      },
    },
    {
      files: ["packages/ui/**"],
      excludeFiles: ["packages/ui/src/**"],
      rules: { "eslint/no-restricted-imports": "off" },
    },
    {
      files: ["packages/ui/src/**"],
      rules: { "eslint/no-restricted-imports": ["error", { paths: runtimeLoadImports }] },
    },
    {
      files: ["packages/plugin/src/**"],
      excludeFiles: ["packages/plugin/src/**/*.view.tsx"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          { paths: [...runtimeLoadImports, canvasKitImport], patterns: uiLibraryImports },
        ],
      },
    },
    {
      files: ["packages/plugin/src/codemode-runtime.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          { paths: [canvasKitImport], patterns: uiLibraryImports },
        ],
      },
    },
    {
      files: ["packages/lab/src/**/*.{ts,tsx}"],
      excludeFiles: ["packages/lab/src/shell/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          { paths: [...runtimeLoadImports, ...labShellImports], patterns: uiLibraryImports },
        ],
        "eslint/no-restricted-properties": [
          "error",
          ...moduleMockProperties,
          {
            object: "document",
            property: "documentElement",
            message:
              "The lab's shell owns the document root. Override tokens from the inspector, or style the prototype's own element.",
          },
        ],
      },
    },
    {
      files: ["packages/lab/src/studio/films/**"],
      rules: { "nyte-design/no-raw-colors": "off" },
    },
    ...desktopProcessFolders.map(({ folder, forbidden }): OxlintOverride => ({
      files: [`apps/desktop/src/${folder}/**`],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            paths: runtimeLoadImports,
            patterns: [...uiLibraryImports, ...desktopProcessImports(...forbidden)],
          },
        ],
      },
    })),
  ],
});
