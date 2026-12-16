import { stylex } from "@nyte-ai/ui/stylex";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { fumadocsMdx } from "fumadocs-mdx/vite";
import { nitro } from "nitro/vite";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultClientConditions, defaultServerConditions, defineConfig } from "vite";
import { exampleSource } from "./example-source.ts";

const uiCentral = readFileSync(
  new URL("../../packages/ui/src/glyphs/selected.generated.ts", import.meta.url),
  "utf8",
).includes('"./central');

const uiIcons = uiCentral
  ? ["@nyte-ai/ui > central-icons", "@nyte-ai/ui > central-icons-filled"]
  : ["@nyte-ai/ui > lucide-react", "@nyte-ai/ui > simple-icons"];

const uiCentralAliases = uiCentral
  ? ["central-icons", "central-icons-filled"].map((name) => ({
      find: new RegExp(`^${name}$`),
      replacement: realpathSync(new URL(`../../packages/ui/node_modules/${name}`, import.meta.url)),
    }))
  : [];

export default defineConfig({
  plugins: [
    exampleSource(),
    fumadocsMdx(),
    stylex.vite({
      useCSSLayers: true,
      lightningcssOptions: { targets: { chrome: 123 << 16 } },
    }),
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
    nitro(),
  ],
  optimizeDeps: {
    exclude: ["@nyte-ai/ui"],
    include: [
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
    ]
      .map((part) => `@nyte-ai/ui > @base-ui/react/${part}`)
      .concat(uiIcons)
      .concat([
        "@nyte-ai/ui > class-variance-authority",
        "@nyte-ai/ui > motion/react",
        "@nyte-ai/ui > recharts",
        "@nyte-ai/ui > @shadcn/react/message-scroller",
        "@nyte-ai/ui > @shadcn/react/questionnaire",
        "@nyte-ai/ui > cn",
      ]),
  },
  resolve: {
    conditions: ["nyte-source", ...defaultClientConditions],
    dedupe: ["react", "react-dom"],
    alias: [
      { find: "~", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
      ...uiCentralAliases,
    ],
  },
  ssr: { resolve: { conditions: ["nyte-source", ...defaultServerConditions] } },
});
