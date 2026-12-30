import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { stylex } from "../stylex.mjs";

const root = resolve(import.meta.dirname, "../../..");
const schema = resolve(root, "packages/ui/src/styles/schema.stylex.ts");
const app = resolve(root, "apps/desktop/src/renderer/example.tsx");
const red =
  'import {create} from "@stylexjs/stylex"; export const styles=create({text:{color:"red"}});';

await test("a consumer's packages/ui directory uses the app prefix", async () => {
  const plugin = stylex.rollup();
  await plugin.transform(red, resolve(root, "consumer/packages/ui/src/card.tsx"));
  assert.match(plugin.__stylexCollectCss(), /@layer nyte-app\s*\{[^]*\.x/);
});

await test("Vite instances and successive Rollup builds own separate rules", async () => {
  const [, vite] = stylex.vite();
  const rollup = stylex.rollup();
  await vite.transform(red, app);
  await rollup.transform(red, app);
  await rollup.buildStart();
  assert.deepEqual([stylex.vite()[1].__stylexCollectCss(), rollup.__stylexCollectCss()], ["", ""]);
});

await test("Vite leaves the final CSS asset intact after minification", async (t) => {
  const dir = await mkdtemp(resolve(tmpdir(), "nyte-stylex-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const [, vite] = stylex.vite();
  await vite.transform(red, app);
  const asset = { type: "asset", fileName: "index.css", source: "body{}" };
  const bundle = { "index.css": asset };
  vite.generateBundle.call(
    { emitFile: () => "ref", getFileName: () => asset.fileName },
    {},
    bundle,
  );
  const css = asset.source.replaceAll("\n", "");
  assert.match(css, /color:\s*red/);
  const file = resolve(dir, asset.fileName);
  await writeFile(file, css);
  await vite.writeBundle({ dir }, bundle);
  assert.equal(await readFile(file, "utf8"), css);
});

for (const dev of [false, true]) {
  await test(`StyleX shares tokens across UI and app layers (dev=${dev})`, async () => {
    const plugin = stylex.rollup({ dev, useCSSLayers: true });
    const source = `import {create} from "@stylexjs/stylex";
      import {space,media} from "@nyte-ai/ui/styles/schema.stylex";
      export const styles=create({root:{paddingTop:space.s1,color:{default:"red",[media.hover]:"blue"}}});`;
    const product = await plugin.transform(source, app);
    const ui = await plugin.transform(
      source.replace("@nyte-ai/ui/", "./"),
      resolve(root, "packages/ui/src/example.tsx"),
    );
    await plugin.transform(await readFile(schema, "utf8"), schema);
    const tokens = resolve(root, "packages/ui/src/styles/tokens.stylex.ts");
    await plugin.transform(await readFile(tokens, "utf8"), tokens);
    const css = plugin.__stylexCollectCss();
    assert.match(product.code, /\bx[a-z0-9]+\b/);
    assert.match(ui.code, /\bnyte[a-z0-9]+\b/);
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
  const { chromium } = createRequire(resolve(root, "apps/desktop/package.json"))(
    "@playwright/test",
  );
  const { compile } = createRequire(resolve(root, "apps/web/package.json"))("tailwindcss");
  const bridge = await readFile(resolve(root, "packages/ui/src/styles/tailwind.css"), "utf8");
  const tailwind = await compile(
    `${bridge.slice(bridge.indexOf("@theme"))}\n@layer utilities { @tailwind utilities; }`,
  );
  const plugin = stylex.rollup({ dev: false });
  const marker = resolve(root, "packages/ui/src/styles/control.stylex.ts");
  const control = await plugin.transform(await readFile(marker, "utf8"), marker);
  const button = await plugin.transform(red, resolve(root, "packages/ui/src/button.tsx"));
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
  const classes = (code, prefix) =>
    code.match(new RegExp(String.raw`\b${prefix}[a-z0-9]+\b`, "g")).join(" ");
  await page.setContent(`<style>${plugin.__stylexCollectCss()}
    :root { color-scheme:light dark; --nyte-content-primary:light-dark(black,white); }
    ${tailwind.build(["text-foreground"])}</style>
    <div class="${classes(control.code, "nyte")}"><span class="${classes(button.code, "nyte")} ${classes(stats.code, "x")}">Count</span></div>`);
  const color = () => page.locator("span").evaluate((el) => getComputedStyle(el).color);
  assert.equal(await color(), "rgb(0, 0, 255)");
  for (const [attribute, expected] of [
    ["data-child", "rgb(128, 0, 128)"],
    ["data-next", "rgb(255, 165, 0)"],
    ["data-either", "rgb(0, 0, 0)"],
  ]) {
    await page.locator("span").evaluate((el, attr) => {
      const marker = el.parentElement.cloneNode(false);
      marker.setAttribute(attr, "");
      if (attr === "data-child") el.append(marker);
      else el.after(marker);
    }, attribute);
    assert.equal(await color(), expected);
    await page.locator(`[${attribute}]`).evaluate((el) => el.remove());
  }
  await page.locator("div").evaluate((el) => el.setAttribute("data-pressed", ""));
  assert.equal(await color(), "rgb(0, 128, 0)");
  await page.locator("span").evaluate((el) => el.classList.add("text-foreground"));
  await page.emulateMedia({ colorScheme: "light" });
  assert.equal(await color(), "rgb(0, 0, 0)");
  await page.emulateMedia({ colorScheme: "dark" });
  assert.equal(await color(), "rgb(255, 255, 255)");
});
