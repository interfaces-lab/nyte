import { stylex } from "@nyte-ai/ui/stylex";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { nitro } from "nitro/vite";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultClientConditions, defaultServerConditions, defineConfig } from "vite";
import { exampleSource } from "./example-source.ts";
import {
  accelerateMdxServe,
  accelerateStylexServe,
  bundleUsedCentralIcons,
} from "./vite-dev-plugins.ts";

const REPO_DIR = fileURLToPath(new URL("../..", import.meta.url));

const uiCentral = readFileSync(
  new URL("../../packages/ui/src/glyphs/selected.generated.ts", import.meta.url),
  "utf8",
).includes('"./central');

const centralPackages: Record<string, string> = {};

if (uiCentral) {
  for (const name of ["central-icons", "central-icons-filled"]) {
    const dir = fileURLToPath(new URL(`../../packages/ui/node_modules/${name}`, import.meta.url));

    if (existsSync(dir)) centralPackages[name] = realpathSync(dir);
  }
}

const uiIcons = uiCentral ? [] : ["@nyte-ai/ui > lucide-react", "@nyte-ai/ui > simple-icons"];

const uiCentralAliases = uiCentral
  ? Object.entries(centralPackages).map(([name, dir]) => ({
      find: new RegExp(`^${name}$`),
      replacement: dir,
    }))
  : [];

const BASE_UI_PARTS = [
  "alert-dialog",
  "autocomplete",
  "avatar",
  "button",
  "checkbox",
  "collapsible",
  "combobox",
  "context-menu",
  "dialog",
  "field",
  "input",
  "menu",
  "merge-props",
  "meter",
  "number-field",
  "password-field",
  "popover",
  "preview-card",
  "select",
  "slider",
  "switch",
  "tabs",
  "toast",
  "toggle",
  "toggle-group",
  "toolbar",
  "tooltip",
  "use-render",
];

/**
 * The web app's Vite config. `vite dev` wraps the MDX and StyleX plugins in the disk caches from
 * `vite-dev-plugins.ts` and leaves out Nitro. Builds use the plugins as they come and add Nitro
 * for the server output.
 */
export default defineConfig(({ command, isPreview }) => {
  const isServe = command === "serve" && !isPreview;
  const stylexPlugin = stylex.vite({
    useCSSLayers: true,
    lightningcssOptions: { targets: { chrome: 123 << 16 } },
  });
  const mdxPlugin = fumadocsMdx();

  return {
    plugins: [
      ...(Object.keys(centralPackages).length > 0 ? [bundleUsedCentralIcons(centralPackages)] : []),
      exampleSource(),
      isServe ? accelerateMdxServe(mdxPlugin) : mdxPlugin,
      isServe ? accelerateStylexServe(stylexPlugin) : stylexPlugin,
      tanstackStart({
        srcDirectory: "src",
        router: {
          codeSplittingOptions: {
            defaultBehavior: [
              ["loader", "component"],
              ["pendingComponent"],
              ["errorComponent"],
              ["notFoundComponent"],
            ],
          },
        },
      }),
      react({ compiler: true }),
      tailwindcss(),
      ...(isServe ? [] : [nitro()]),
    ],
    optimizeDeps: {
      // WARNING: StyleX's unplugin loads each import of a StyleX file. Holding deps until the crawl ends deadlocks a cold start.
      holdUntilCrawlEnd: false,
      exclude: [
        "@nyte-ai/ui",
        "@modelcontextprotocol/server",
        "takumi-js",
        "takumi-js/helpers",
        "takumi-js/response",
        "zod",
        ...Object.keys(centralPackages),
      ],
      include: [
        ...BASE_UI_PARTS.map((part) => `@nyte-ai/ui > @base-ui/react/${part}`),
        ...uiIcons,
        "@nyte-ai/ui > motion/react",
        "@nyte-ai/ui > recharts",
        "@nyte-ai/ui > @tanstack/react-table",
        "@nyte-ai/ui > @shadcn/react/message-scroller",
        "@nyte-ai/ui > @shadcn/react/questionnaire",
        "@stylexjs/stylex",
        ...(isServe ? ["react-grab"] : []),
      ],
    },
    resolve: {
      conditions: ["nyte-source", ...defaultClientConditions],
      dedupe: ["react", "react-dom", "@stylexjs/stylex"],
      alias: [
        { find: "~", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
        ...uiCentralAliases,
      ],
    },
    ssr: { resolve: { conditions: ["nyte-source", ...defaultServerConditions] } },
    server: {
      port: Number.parseInt(process.env.PORT ?? "", 10) || 3000,
      fs: { allow: [REPO_DIR] },
      warmup: {
        clientFiles: [
          "./src/router.tsx",
          "./src/routes/__root.tsx",
          "./src/routes/_site.tsx",
          "./src/routes/_site/index.tsx",
          "./src/styles/global.css",
        ],
        ssrFiles: [
          "./src/router.tsx",
          "./src/routes/__root.tsx",
          "./src/routes/_site.tsx",
          "./src/routes/_site/index.tsx",
        ],
      },
      watch: {
        ignored: [
          "**/.output/**",
          "**/.turbo/**",
          "**/.tanstack/**",
          "**/.source/**",
          "**/dist/**",
        ],
      },
    },
  };
});
