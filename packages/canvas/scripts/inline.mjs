import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CANVAS_RUNTIME, LIBRARY_VERSIONS } from "../src/protocol/canvas-protocol.ts";
import { build } from "vite";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));

const shell = join(dist, "shell");

const html = await readFile(join(shell, "index.html"), "utf8");

const scriptTag = /<script type="module"[^>]*src="\.\/(assets\/[^"]+)"><\/script>/;

const styleTag = /<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+)">/;

const fontTag = /\s*<link rel="stylesheet" href="\.\/fonts\.css" \/>/;

const scriptMatch = scriptTag.exec(html);

const styleMatch = styleTag.exec(html);

if (scriptMatch === null || styleMatch === null) {
  throw new Error("dist/shell/index.html has no module script or stylesheet to inline.");
}

const script = (await readFile(join(shell, scriptMatch[1]), "utf8")).replaceAll(
  "</script",
  String.raw`<\/script`,
);

const stylesheet = await readFile(join(shell, styleMatch[1]), "utf8");

const fonts = new Map();

for (const [, file] of stylesheet.matchAll(/url\(\.\/([^)]+\.woff2)\)/g)) {
  if (!fonts.has(file)) {
    const bytes = await readFile(join(shell, "assets", file));
    fonts.set(file, `url(data:font/woff2;base64,${bytes.toString("base64")})`);
  }
}

const css = stylesheet.replaceAll(/url\(\.\/([^)]+\.woff2)\)/g, (_, file) => fonts.get(file));

const hash = `sha256-${createHash("sha256").update(script).digest("base64")}`;

const csp = [
  "default-src 'none'",
  `script-src '${hash}' blob:`,
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const inlined = html
  .replace(fontTag, "")
  .replace(
    '<meta charset="UTF-8" />',
    () =>
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
  )
  .replace(styleMatch[0], () => `<style>${css}</style>`)
  .replace(scriptMatch[0], () => `<script type="module">${script}</script>`);

const libraries = {};

for (const name of Object.keys(LIBRARY_VERSIONS)) {
  const output = await build({
    configFile: fileURLToPath(new URL("../vite.libraries.config.ts", import.meta.url)),
    logLevel: "warn",
    build: {
      write: false,
      emptyOutDir: false,
      rolldownOptions: { input: name, output: { codeSplitting: false } },
    },
  });

  const chunks = (Array.isArray(output) ? output : [output]).flatMap((result) => result.output);

  if (chunks.length !== 1 || chunks[0].type !== "chunk") {
    throw new Error(`The ${name} library did not build to one module.`);
  }
  libraries[name] = chunks[0].code;
}

await writeFile(
  join(dist, "shell-inline.js"),
  `export const shell = ${JSON.stringify({ runtime: CANVAS_RUNTIME, html: inlined, libraries })};\n`,
);
await writeFile(
  join(dist, "shell-inline.d.ts"),
  'import type { CanvasLibrary } from "../src/protocol/canvas-protocol.ts";\nexport declare const shell: { readonly runtime: number; readonly html: string; readonly libraries: Readonly<Record<CanvasLibrary, string>> };\n',
);

const files = Object.fromEntries(
  await Promise.all(
    (await readdir(shell, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .toSorted()
      .map(async (path) => [
        relative(shell, path).split(sep).join("/"),
        (await readFile(path)).toString("base64"),
      ]),
  ),
);

await writeFile(join(dist, "shell-files.js"), `export const files = ${JSON.stringify(files)};\n`);
await writeFile(
  join(dist, "shell-files.d.ts"),
  "export declare const files: Readonly<Record<string, string>>;\n",
);
process.stdout.write(
  `dist/shell-inline.js: ${String(Math.round(inlined.length / 1024))} KB, script ${hash}; dist/shell-files.js: ${Object.keys(files).length} files\n`,
);
