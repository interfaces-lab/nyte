import { resolve } from "node:path";
import { build } from "vite";
import { expect, test } from "vitest";

const STYLEX_RULES = /@layer priority\d+\s*\{/u;

test("every built page links a stylesheet whose hashed name covers the StyleX rules", async () => {
  const built = await build({
    configFile: resolve(import.meta.dirname, "../vite.config.ts"),
    root: resolve(import.meta.dirname, "../src/renderer"),
    logLevel: "error",
    build: { write: false, minify: false },
  });

  if (!("output" in built)) throw new Error("Vite returned no single build output");
  const text = new Map(
    built.output.flatMap((file) =>
      file.type === "asset" ? [[file.fileName, file.source.toString()] as const] : [],
    ),
  );
  const pages = [...text].filter(([name]) => name.endsWith(".html"));
  const styled = pages.filter(([, html]) =>
    [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/gu)].some(([, href]) =>
      STYLEX_RULES.test(text.get(href ?? "") ?? ""),
    ),
  );

  expect(pages.map(([name]) => name).toSorted()).toEqual([
    "code.html",
    "index.html",
    "settings.html",
  ]);
  expect(styled.map(([name]) => name)).toEqual(pages.map(([name]) => name));
}, 120_000);
