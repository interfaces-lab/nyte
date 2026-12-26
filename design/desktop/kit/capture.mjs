#!/usr/bin/env node
// Runs the patched app through each scene and keeps what Chromium drew, for Elyx.
//
//   node capture.mjs [scene…] [--shots <folder>]
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";
import { CHANGES, SHELL } from "./scenes.mjs";

const here = import.meta.dirname;
const out = resolve(here, "out");
const args = process.argv.slice(2);
const at = args.indexOf("--shots");
if (at !== -1) args.splice(at, 2);

// The shipped kit's capturer looks for the app beside itself, so it runs from out/, where the patched one is.
const source = await readFile(resolve(here, "../../shipped/desktop/kit/capture.mjs"), "utf8");
await writeFile(join(out, "capturer.mjs"), `${source}\nexport { capture, stated };\n`);
const { capture, stated } = await import(join(out, "capturer.mjs"));

const pascal = (name) => name.replaceAll(/(?:^|-)(\w)/gu, (_, letter) => letter.toUpperCase());
/** macOS draws these, so the page has only the room for them. */
const LIGHTS = ["#ff5f57", "#febc2e", "#28c840"]
  .map((color, index) => `<span style="position:absolute;z-index:99;left:${18 + index * 23}px;top:18px;width:14px;height:14px;border-radius:7px;background-color:${color}"></span>`)
  .join("");

await mkdir(join(out, "scenes"), { recursive: true });
const css = (await readdir(join(out, "app/assets"))).filter((name) => name.endsWith(".css"));
const sheet = (await Promise.all(css.map((name) => readFile(join(out, "app/assets", name), "utf8")))).join("\n");
await writeFile(join(out, "app.css"), stated(sheet.replaceAll(/url\((["']?)\/assets\//gu, "url($1./app/assets/")));

const browser = await chromium.launch();
const failed = [];
for (const wanted of [...SHELL, ...CHANGES].flat().filter((scene) => scene !== undefined && (args.length === 0 || args.includes(scene.name)))) {
  const { crop, ...rest } = wanted;
  let box;
  const scene = {
    height: 800,
    width: 1280,
    page: "index.html",
    ...rest,
    actions: {},
    steps: async (page) => {
      await rest.steps(page);
      // Elyx has no text-wrap: pretty. The capturer places the lines of preformatted text one by one.
      await page.evaluate(() => {
        for (const paragraph of document.querySelectorAll("p")) paragraph.style.whiteSpace = "pre-line";
      });
      if (crop !== undefined) box = await page.locator(crop).boundingBox();
    },
  };
  try {
    const { html, css: extra, root } = await capture(browser, scene);
    const images = [];
    const kept = html.replaceAll(/data:image\/png;base64,([^"]+)/gu, (_, data) => `%image${String(images.push(data) - 1)}%`);
    for (const [index, data] of images.entries()) await writeFile(join(out, "scenes", `${scene.name}-${String(index)}.png`), Buffer.from(data, "base64"));
    const markup = JSON.stringify(kept + LIGHTS).replaceAll(/%image(\d+)%/gu, (_, index) => `" + image${index} + "`);
    await writeFile(
      join(out, "scenes", `${scene.name}.js`),
      `import { jsx } from "react/jsx-runtime";\n${images.map((_, index) => `import image${String(index)} from "./${scene.name}-${String(index)}.png";\n`).join("")}${extra === "" ? "" : `import "./${scene.name}.css";\n`}export function ${pascal(scene.name)}() {\n  return jsx("div", { "data-kit-window": "", "data-platform": "darwin", style: ${JSON.stringify({ width: scene.width, height: scene.height, ...root.vars })}, dangerouslySetInnerHTML: { __html: ${markup} } });\n}\n`,
    );
    if (extra !== "") await writeFile(join(out, "scenes", `${scene.name}.css`), stated(extra));
    if (box !== undefined) await writeFile(join(out, "scenes", `${scene.name}.json`), JSON.stringify(box));
    console.log(`${scene.name}: ${String(Math.round(html.length / 1000))} KB`);
  } catch (error) {
    failed.push(error.message);
  }
}
await browser.close();
if (failed.length > 0) {
  console.error(failed.join("\n"));
  process.exitCode = 1;
}
