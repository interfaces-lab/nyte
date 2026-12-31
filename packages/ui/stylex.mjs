import { existsSync } from "node:fs";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import unplugin from "@stylexjs/unplugin";

const local = createRequire(import.meta.url);
const require = createRequire(local.resolve("@stylexjs/unplugin"));
const { attachRollupHooks } = require("@stylexjs/unplugin/rollup");
const { createEsbuildPlugin } = require("unplugin");
const { transform: transformCss } = require("lightningcss");
const native = existsSync(new URL("./node_modules/.stylex-rust", import.meta.url))
  ? local("./node_modules/.stylex-rust")
  : undefined;
const compiler = native ?? require("@stylexjs/babel-plugin");

const uiSource = `${import.meta.dirname.replaceAll("\\", "/")}/src/`;

const THEME_SOURCE = /[\\/]styles[\\/](?:theme|tokens|roles)\.stylex\.ts(?:\?|$)/;

const layers =
  "@layer properties, reset, theme, base, nyte-ui, nyte-theme, nyte-app, components, utilities;";

/** Compiles UI and application styles into separate cascade layers for each bundler. */
export const stylex = {
  vite(options) {
    const plugin = rollup(unplugin.vite(options), options);
    return [settledStylesheet(plugin), plugin, shareCentralIconBase()];
  },
  rollup: (options) => rollup(unplugin.rollup(options), options),
  esbuild: createEsbuildPlugin((options) => {
    const plugin = integration(unplugin.raw(options, { framework: "esbuild" }), options);
    return {
      ...plugin,
      esbuild: {
        setup(build) {
          build.onEnd(async (result) => {
            if (result.errors.length) return;
            const { absWorkingDir = process.cwd(), outdir, outfile } = build.initialOptions;
            const css = plugin.__stylexCollectCss();
            const existing = Object.keys(result.metafile?.outputs ?? {}).find((file) =>
              file.endsWith(".css"),
            );
            if (existing) {
              return appendFile(resolve(absWorkingDir, existing), `\n${css}`);
            }
            const dir = resolve(absWorkingDir, outdir ?? dirname(outfile ?? "."));
            await mkdir(dir, { recursive: true });
            await writeFile(join(dir, "stylex.css"), css);
          });
        },
      },
    };
  }),
};

function rollup(base, options) {
  const plugin = attachRollupHooks(integration(base, options));
  return {
    ...plugin,
    generateBundle: { order: "post", handler: plugin.generateBundle },
    writeBundle(output, bundle) {
      if (!Object.keys(bundle).some((name) => name.endsWith(".css"))) {
        return plugin.writeBundle(output, bundle);
      }
    },
  };
}

function integration(plugin, options = {}) {
  const {
    lightningcssOptions,
    useCSSLayers = true,
    classNamePrefix = "x",
    cssInjectionTarget: _cssInjectionTarget,
    devMode: _devMode,
    externalPackages: _externalPackages,
    devPersistToDisk: _devPersistToDisk,
    babelConfig,
    ...settings
  } = options;
  const config = {
    dev: process.env.NODE_ENV === "development" || process.env.BABEL_ENV === "development",
    runtimeInjection: false,
    propertyValidationMode: "throw",
    treeshakeCompensation: true,
    unstable_moduleResolution: { type: "commonJS", rootDir: process.cwd() },
    ...settings,
  };
  const store = { rulesById: new Map(), version: 0 };
  let updates;
  const sources = [
    "@stylexjs/stylex",
    "stylex",
    ...(config.importSources ?? []).map((source) =>
      typeof source === "string" ? source : source.from,
    ),
  ].flatMap((source) => [`"${source}"`, `'${source}'`]);
  return {
    ...plugin,
    ...(plugin.configureServer && {
      configureServer(server) {
        updates = plugin.__stylexGetSharedStore();
        return plugin.configureServer(server);
      },
    }),
    buildStart() {
      if (updates) return;
      store.rulesById.clear();
      store.version++;
    },
    shouldTransformCachedModule({ id, meta }) {
      if (meta.stylex?.length) store.rulesById.set(id, meta.stylex);
      return false;
    },
    __stylexGetSharedStore: () => store,
    __stylexCollectCss: () =>
      stylesheet(store.rulesById, classNamePrefix, useCSSLayers, lightningcssOptions),
    transform(code, id) {
      const filename = id.split("?")[0];
      if (!/\.[cm]?[jt]sx?$/.test(filename)) return null;
      const prefix = filename.replaceAll("\\", "/").startsWith(uiSource) ? "nyte" : classNamePrefix;
      const result = sources.some((source) => code.includes(source))
        ? compile(code, { ...config, filename, classNamePrefix: prefix }, babelConfig)
        : null;
      const rules = result?.metadata.stylex;
      if (rules?.length || store.rulesById.delete(id)) {
        if (rules?.length) {
          assertAtRuleConsts(rules);
          store.rulesById.set(id, rules);
        }
        store.version++;
        if (updates) updates.version++;
      }
      return result && { code: result.code, map: result.map, meta: { stylex: rules } };
    },
  };
}

function compile(code, options, babelConfig) {
  if (native && !babelConfig) {
    const result = native.transformSync(code, { ...options, sourceMaps: true });
    if (result.errors.length) throw new Error(result.errors.join("\n"));
    for (const warning of result.warnings) console.warn(warning);
    return result;
  }
  const { filename, ...settings } = options;
  const babel = require("@babel/core");
  const stylexPlugin = require("@stylexjs/babel-plugin");
  return babel.transformSync(code, {
    filename,
    babelrc: false,
    sourceMaps: true,
    parserOpts: { plugins: [/\.[cm]?tsx?$/.test(filename) ? "typescript" : "flow", "jsx"] },
    ...babelConfig,
    plugins: [...(babelConfig?.plugins ?? []), stylexPlugin.withOptions(settings)],
  });
}

function stylesheet(files, appPrefix, useLayers, lightningcssOptions) {
  const ui = [];
  const theme = [];
  const app = [];
  const constants = new Map();
  for (const [id, rules] of files) {
    const component = id.replaceAll("\\", "/").startsWith(uiSource);
    const target = !component ? app : THEME_SOURCE.test(id) ? theme : ui;
    for (const rule of rules) {
      const [name, body, priority] = rule;
      if (body.constKey == null) {
        target.push(rule);
        continue;
      }
      constants.set(name, rule);
      const from = component ? "nyte" : appPrefix;
      const to = component ? appPrefix : "nyte";
      const start = name.lastIndexOf("-") + 1;
      if (from === to || name.startsWith("--") || !name.startsWith(from, start)) continue;
      const alias = name.slice(0, start) + to + name.slice(start + from.length);
      constants.set(alias, [alias, { ...body, constKey: alias }, priority]);
    }
  }
  if (!ui.length && !app.length && !theme.length) return "";
  function layer(name, rules) {
    if (!rules.length) return "";
    const css = compiler.processStylexRules([...constants.values(), ...rules], { useLayers });
    const selectors =
      name === "nyte-app" && appPrefix !== "nyte"
        ? css.replaceAll(
            /(:(?:where|has)\(\s*(?:~\s*)?)\.([\w-]+)(?=[:[])/g,
            (selector, relation, marker) =>
              marker.startsWith(appPrefix)
                ? `${relation}:is(.${marker},.nyte${marker.slice(appPrefix.length)})`
                : selector,
          )
        : css;
    return `@layer ${name} {\n${selectors}\n}`;
  }
  const css = layers + layer("nyte-ui", ui) + layer("nyte-theme", theme) + layer("nyte-app", app);
  return transformCss({
    ...lightningcssOptions,
    filename: "stylex.css",
    code: Buffer.from(css),
  }).code.toString();
}

function assertAtRuleConsts(rules) {
  for (const [, rule] of rules) {
    if (rule.constKey == null) continue;
    if (!String(rule.constVal).startsWith(":")) continue;

    throw new Error(
      `The defineConsts value "${rule.constVal}" is a pseudo-class condition. ` +
        "StyleX orders a const key like the condition it stands for only when it is an at-rule; write this condition as a literal key.",
    );
  }
}

function settledStylesheet(plugin) {
  let version = -1;
  let css = "";

  return {
    name: "nyte-stylex-settled-stylesheet",
    enforce: "pre",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.startsWith("/virtual:stylex.css") !== true) return next();

        void server
          .waitForRequestsIdle()
          .then(() => {
            const current = plugin.__stylexGetSharedStore().version;

            if (current !== version) {
              css = plugin.__stylexCollectCss();
              version = current;
            }

            response.setHeader("Content-Type", "text/css");
            response.setHeader("Cache-Control", "no-store");
            response.end(css);
          })
          .catch(next);
      });
    },
  };
}

const INLINED_ICON_BASE =
  /^(import \w+ from"react";)import \w+ from"react";.*?;(\w+)\.displayName="CentralIconBase";.*?;(var \w+=\w+\.memo\()/su;

function shareCentralIconBase() {
  return {
    name: "nyte:share-central-icon-base",
    transform: {
      filter: { id: /\/@central-icons-react\/[^/]+\/Icon[^/]+\/index\.mjs(?:\?|$)/u },
      handler(code, id) {
        const match = INLINED_ICON_BASE.exec(code);

        if (match === null) this.error(`${id} no longer inlines CentralIconBase as expected`);

        const [inlined, reactImport, base, glyph] = match;

        return {
          code: `${reactImport}import{CentralIconBase as ${base}}from"../CentralIconBase/index.mjs";${glyph}${code.slice(inlined.length)}`,
          map: null,
        };
      },
    },
  };
}
