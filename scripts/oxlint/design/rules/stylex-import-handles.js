import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { eachStyleBody } from "../../shared/stylex-styles.js";

const STYLEX_MODULE = /\.stylex(?:\.[cm]?[jt]sx?)?$/;

const EXTENSIONS = [".ts", ".tsx", ".js", ".mjs", ".mts", ".jsx"];

const HANDLE = /^(?:\w+\.)?(?:defineVars|defineConsts|defineMarker)\s*[(<]/;

const SKIPPED_KEYS = new Set(["parent", "loc", "range", "start", "end"]);

const findModule = (importer, source) => {
  const base = resolve(dirname(importer), source);

  if (extname(base) !== ".stylex" && existsSync(base)) return base;

  return EXTENSIONS.map((extension) => `${base}${extension}`).find((path) => existsSync(path));
};

const declarations = (source) => {
  const found = new Map();

  for (const match of source.matchAll(
    /^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::[^=\n]+)?=\s*([^\n]*)/gm,
  )) {
    found.set(match[1], HANDLE.test(match[2].trim()) ? "handle" : "value");
  }

  return found;
};

const readExports = (path) => {
  const source = readFileSync(path, "utf8");
  const declared = declarations(source);
  const exported = new Map();

  for (const match of source.matchAll(/^export\s+(?:const|let|var)\s+(\w+)/gm)) {
    exported.set(match[1], declared.get(match[1]) ?? "value");
  }

  for (const match of source.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class)\s+(\w+)/gm)) {
    exported.set(match[1], "value");
  }

  for (const match of source.matchAll(/^export\s*\{([^}]*)\}\s*(from\b)?/gm)) {
    if (match[2] !== undefined) continue;

    for (const entry of match[1].split(",")) {
      const [local, name = local] = entry
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/);

      if (local && declared.has(local)) exported.set(name, declared.get(local));
    }
  }

  return exported;
};

const moduleExports = new Map();

const exportKind = (path, name) => {
  const modified = statSync(path).mtimeMs;
  const cached = moduleExports.get(path);

  if (cached?.modified === modified) return cached.exports.get(name);
  const exports = readExports(path);
  moduleExports.set(path, { modified, exports });

  return exports.get(name);
};

const shown = (context, node) => context.sourceCode.getText(node);

export default {
  meta: {
    docs: {
      description:
        "create() reads only defineVars, defineConsts and defineMarker handles from a .stylex module.",
    },
  },
  create(context) {
    const imported = new Map();

    const report = (node, binding, name) => {
      const read = shown(context, node);
      const subject = read === name ? `\`${name}\`` : `${read} reads \`${name}\`, which`;

      context.report({
        node,
        message:
          `${subject} comes from ${binding.source} but isn't a defineVars, defineConsts or ` +
          `defineMarker handle. StyleX compiles every value it ` +
          `imports from a .stylex module to var(--hash), and nothing sets that variable, so ` +
          `this declaration silently does nothing. Declare the value in this file, or export ` +
          `it from ${binding.source} with defineConsts.`,
      });
    };

    const check = (node, binding, name) => {
      if (name === undefined || exportKind(binding.path, name) !== "value") return;
      report(node, binding, name);
    };

    const walk = (node) => {
      if (node === null || typeof node !== "object") return;

      if (Array.isArray(node)) {
        for (const item of node) walk(item);

        return;
      }

      if (node.type === "Identifier") {
        const binding = imported.get(node.name);

        if (binding?.name !== undefined) check(node, binding, binding.name);

        return;
      }

      if (node.type === "MemberExpression") {
        const binding =
          node.object.type === "Identifier" ? imported.get(node.object.name) : undefined;

        if (binding !== undefined) {
          const member =
            !node.computed && node.property.type === "Identifier" ? node.property.name : undefined;
          check(node, binding, binding.name ?? member);

          return;
        }

        walk(node.object);
        if (node.computed) walk(node.property);

        return;
      }

      if (node.type === "Property") {
        if (node.computed) walk(node.key);
        walk(node.value);

        return;
      }

      for (const [key, value] of Object.entries(node)) {
        if (!SKIPPED_KEYS.has(key) && typeof value === "object") walk(value);
      }
    };

    const styles = eachStyleBody((style) => walk(style));

    return {
      ImportDeclaration(node) {
        styles.ImportDeclaration(node);
        const source = node.source.value;

        if (node.importKind === "type" || !source.startsWith(".") || !STYLEX_MODULE.test(source)) {
          return;
        }

        const path = findModule(context.filename, source);

        if (path === undefined) return;

        for (const specifier of node.specifiers) {
          if (specifier.importKind === "type") continue;

          if (specifier.type === "ImportSpecifier") {
            const name =
              specifier.imported.type === "Identifier"
                ? specifier.imported.name
                : specifier.imported.value;
            imported.set(specifier.local.name, { source, path, name });
          } else if (specifier.type === "ImportNamespaceSpecifier") {
            imported.set(specifier.local.name, { source, path, name: undefined });
          }
        }
      },
      CallExpression(node) {
        styles.CallExpression(node);
      },
    };
  },
};
