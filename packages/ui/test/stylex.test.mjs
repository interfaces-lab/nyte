import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { build } from "vite";
import { stylex } from "../stylex.mjs";

const root = resolve(import.meta.dirname, "../../..");
const src = resolve(import.meta.dirname, "../src");
const app = resolve(root, "apps/desktop/src/renderer/example.tsx");
const red =
  'import {create} from "@stylexjs/stylex"; export const styles=create({text:{color:"red"}});';

function loadStyle(plugin, name) {
  const file = resolve(src, `styles/${name}.stylex.ts`);
  return plugin.transform(readFileSync(file, "utf8"), file);
}

await test("Rollup keeps consumer packages/ui styles in the app layer for one build", async () => {
  const plugin = stylex.rollup();
  await plugin.transform(red, resolve(root, "consumer/packages/ui/src/card.tsx"));
  assert.match(plugin.__stylexCollectCss(), /@layer nyte-app\s*\{[^]*\.x/);
  await plugin.buildStart();
  assert.equal(plugin.__stylexCollectCss(), "");
});

await test("Vite emits CSS once and keeps it local to the build", async () => {
  using dir = mkdtempDisposableSync(resolve(tmpdir(), "nyte-stylex-"));
  const [, vite] = stylex.vite();
  await vite.transform(red, app);
  assert.equal(stylex.vite()[1].__stylexCollectCss(), "");
  const asset = { type: "asset", fileName: "index.css", source: "body{}" };
  const bundle = { "index.css": asset };
  const context = { emitFile: () => "ref", getFileName: () => asset.fileName };
  vite.generateBundle.handler.call(context, {}, bundle);
  const css = asset.source.replaceAll("\n", "");
  assert.match(css, /color:\s*red/);
  const file = resolve(dir.path, asset.fileName);
  writeFileSync(file, css);
  await vite.writeBundle({ dir: dir.path }, bundle);
  assert.equal(readFileSync(file, "utf8"), css);
});

await test("Vite adds StyleX rules to the single stylesheet of a build without CSS code splitting", async () => {
  using dir = mkdtempDisposableSync(resolve(import.meta.dirname, "../node_modules/nyte-stylex-"));
  writeFileSync(resolve(dir.path, "index.html"), '<script type="module" src="./main.js"></script>');
  writeFileSync(resolve(dir.path, "page.css"), "body{margin:0}");
  writeFileSync(resolve(dir.path, "main.js"), `import "./page.css";\n${red}\nconsole.log(styles);`);
  await build({
    root: dir.path,
    configFile: false,
    logLevel: "silent",
    plugins: [stylex.vite()],
    build: { cssCodeSplit: false },
  });
  const html = readFileSync(resolve(dir.path, "dist/index.html"), "utf8");
  const stylesheet = html.match(/href="\/(assets\/[^"]+\.css)"/)[1];
  assert.match(readFileSync(resolve(dir.path, "dist", stylesheet), "utf8"), /color:\s*red/);
});

for (const dev of [false, true]) {
  await test(`StyleX shares tokens across UI and app layers (dev=${dev})`, async () => {
    const plugin = stylex.rollup({ dev });
    const source = `import {create} from "@stylexjs/stylex";
      import {space,media} from "@nyte-ai/ui/styles/schema.stylex";
      export const styles=create({root:{paddingTop:space.s1,color:{default:"red",[media.hover]:"blue"}}});`;
    assert.match(plugin.transform(source, app).code, /\bx[a-z0-9]+\b/);
    const ui = source.replace("@nyte-ai/ui/", "./");
    assert.match(plugin.transform(ui, resolve(src, "ui.tsx")).code, /\bnyte[a-z0-9]+\b/);
    await loadStyle(plugin, "schema");
    await loadStyle(plugin, "tokens");
    const css = plugin.__stylexCollectCss();
    assert.match(
      css,
      /@layer nyte-ui\s*\{[^]*@layer nyte-theme\s*\{[^]*--nyte-space-unit:[^]*@layer nyte-app\s*\{/,
    );
    assert.equal(css.match(/padding-top:\s*var\(--nyte-space-unit\)/g)?.length, 2);
    assert.equal(css.match(/@media[^{}]*hover/g)?.length, 2);
    await plugin.transform("export const styles = {};", app);
    assert.doesNotMatch(plugin.__stylexCollectCss(), /@layer nyte-app\s*\{/);
  });
}

await test("UI markers activate app styles and Tailwind utilities override both in light and dark mode", async (t) => {
  const { chromium, expect } = createRequire(resolve(root, "apps/desktop/package.json"))(
    "@playwright/test",
  );
  const { compile } = createRequire(resolve(root, "apps/web/package.json"))("tailwindcss");
  const bridge = readFileSync(resolve(src, "styles/tailwind.css"), "utf8");
  const tailwind = await compile(
    `${bridge.slice(bridge.indexOf("@theme"))}\n@layer utilities { @tailwind utilities; }`,
  );
  const plugin = stylex.rollup({ dev: false });
  const control = await loadStyle(plugin, "control");
  const button = await plugin.transform(red, resolve(src, "button.tsx"));
  const stats = await plugin.transform(
    `import {create,when} from "@stylexjs/stylex";
    import {controlRoot} from "@nyte-ai/ui/styles/control.stylex";
    export const styles=create({text:{color:{default:"blue",[when.ancestor("[data-pressed]",controlRoot)]:"green",
    [when.descendant("[data-child]",controlRoot)]:"purple",[when.siblingAfter("[data-next]",controlRoot)]:"orange",
    [when.anySibling("[data-either]",controlRoot)]:"black"}}});`,
    app,
  );
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const marker = control.code.match(/\bnyte[a-z0-9]+\b/)[0];
  const classes = `${button.code} ${stats.code}`.match(/\b(?:nyte|x)[a-z0-9]+\b/g).join(" ");
  await page.setContent(`<style>${plugin.__stylexCollectCss()}
    :root {color-scheme: light dark; --nyte-content-primary: light-dark(black,white)}
    ${tailwind.build(["text-foreground"])}</style>
    <span class="${classes}"></span>
    <div class="${marker}" data-pressed><span class="${classes}"></span></div>
    <span class="${classes}"><i class="${marker}" data-child></i></span>
    <div><span class="${classes}"></span><i class="${marker}" data-next></i></div>
    <div><span class="${classes}"></span><i class="${marker}" data-either></i></div>
    <div class="${marker}" data-pressed><span class="${classes} text-foreground"></span></div>`);
  const spans = page.locator("span");
  await page.emulateMedia({ colorScheme: "light" });
  const light = ["0, 0, 255", "0, 128, 0", "128, 0, 128", "255, 165, 0", "0, 0, 0", "0, 0, 0"];
  for (const [i, rgb] of light.entries()) {
    await expect(spans.nth(i)).toHaveCSS("color", `rgb(${rgb})`);
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(spans.last()).toHaveCSS("color", "rgb(255, 255, 255)");
});
