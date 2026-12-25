#!/usr/bin/env node
// Captures the scenes in scenes.mjs and writes screens/changes-review.elyx, as ../capture.mjs and ../boards.mjs do for
// the redesign. It needs out/app and out/app.css, which ../build.sh makes.
//
//   node board.mjs                              captures every scene and writes the board
//   node board.mjs <scene…> [--shots <folder>]  captures only these, and with --shots saves a picture of each
//   node board.mjs --write                      writes the board from the captures already in out/
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";
import { ROWS } from "./scenes.mjs";

const here = import.meta.dirname;
const kit = resolve(here, "..");
const out = resolve(kit, "out/changes-review");
const args = process.argv.slice(2);
const at = args.indexOf("--shots");
if (at !== -1) args.splice(at + 1, 1);
const named = args.filter((arg) => !arg.startsWith("--"));
const all = named.length === 0 && !args.includes("--write");

// The shipped kit's capturer looks for the app beside itself, so it runs from out/, where the patched one is.
const source = await readFile(resolve(kit, "../../shipped/desktop/kit/capture.mjs"), "utf8");
await writeFile(resolve(kit, "out/capturer.mjs"), `${source}\nexport { capture, stated };\n`);
const { capture, stated } = await import(resolve(kit, "out/capturer.mjs"));

const pascal = (name) => name.replaceAll(/(?:^|-)(\w)/gu, (_, letter) => letter.toUpperCase());
const camel = (name) => pascal(name).replace(/^./u, (letter) => letter.toLowerCase());
/** macOS draws these, so the page has only the room for them. */
const LIGHTS = ["#ff5f57", "#febc2e", "#28c840"]
  .map((color, index) => `<span style="position:absolute;z-index:99;left:${18 + index * 23}px;top:18px;width:14px;height:14px;border-radius:7px;background-color:${color}"></span>`)
  .join("");

// A full run starts from nothing, so a scene that was renamed or removed leaves no capture behind.
if (all) await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const failed = [];
for (const wanted of ROWS.flat().filter((scene) => all || named.includes(scene.name))) {
  const { crop, ...rest } = wanted;
  let box;
  const scene = {
    height: 800,
    page: "index.html",
    ...rest,
    actions: {},
    steps: async (page) => {
      await rest.steps(page);
      // Elyx has no text-wrap: pretty. The capturer places the lines of preformatted text one by one.
      await page.evaluate(() => {
        for (const paragraph of document.querySelectorAll("p")) paragraph.style.whiteSpace = "pre-line";
      });
      box = await page.locator(crop).boundingBox();
    },
  };
  try {
    const { html, css: extra, root } = await capture(browser, scene);
    const images = [];
    const kept = html.replaceAll(/data:image\/png;base64,([^"]+)/gu, (_, data) => `%image${String(images.push(data) - 1)}%`);
    for (const [index, data] of images.entries()) await writeFile(join(out, `${scene.name}-${String(index)}.png`), Buffer.from(data, "base64"));
    const markup = JSON.stringify(kept + LIGHTS).replaceAll(/%image(\d+)%/gu, (_, index) => `" + image${index} + "`);
    await writeFile(
      join(out, `${scene.name}.js`),
      `import { jsx } from "react/jsx-runtime";\n${images.map((_, index) => `import image${String(index)} from "./${scene.name}-${String(index)}.png";\n`).join("")}${extra === "" ? "" : `import "./${scene.name}.css";\n`}export function ${pascal(scene.name)}() {\n  return jsx("div", { "data-kit-window": "", "data-platform": "darwin", style: ${JSON.stringify({ width: scene.width, height: scene.height, ...root.vars })}, dangerouslySetInnerHTML: { __html: ${markup} } });\n}\n`,
    );
    if (extra !== "") await writeFile(join(out, `${scene.name}.css`), stated(extra));
    await writeFile(join(out, `${scene.name}.json`), JSON.stringify(box));
    console.log(scene.name);
  } catch (error) {
    failed.push(`${scene.name}: ${error.message.split("\n")[0]}`);
  }
}
await browser.close();
if (failed.length > 0) {
  console.error(failed.join("\n"));
  process.exit(1);
}
if (named.length > 0) process.exit(0);

// The board: a row per step of a review, a frame per scene. The frame's doc is the decision, and the doc of the layer
// inside it is what building it takes. A scene with no capture is left out.
// The gap holds two notes: one frame's build note on its right, and the next frame's decision on its left.
const [GAP, ROW_GAP] = [600, 260];
const WRITTEN = "// Written by kit/changes-review/board.mjs from kit/changes-review/scenes.mjs.";
const layers = [];
const drawn = [];
let top = 0;
for (const row of ROWS) {
  let [left, tallest] = [0, 0];
  for (const scene of row) {
    const box = await readFile(join(out, `${scene.name}.json`), "utf8").then(JSON.parse, () => undefined);
    if (box === undefined) continue;
    drawn.push(scene.name);
    layers.push(`${camel(scene.name)} = frame {
  doc: ${JSON.stringify(scene.doc)},
  left: ${String(left)}px, top: ${String(top)}px, width: ${String(box.width)}px, height: ${String(box.height)}px,
  overflow: .clip, corner-radius: 10px,
  shadow: [{drop-shadow: {color: #00000024, offset: point(0px, 0px), spread: 1px}}, {drop-shadow: {color: #0000002E, offset: point(0px, 18px), blur-radius: 48px}}],
  children: drawn,

  drawn = frame : ${camel(scene.name)}Code.${pascal(scene.name)} {${scene.build === undefined ? "" : `doc: ${JSON.stringify(scene.build)}, `}left: ${String(-box.x)}px, top: ${String(-box.y)}px, width: ${String(scene.width)}px, height: 800px}
}`);
    left += box.width + GAP;
    tallest = Math.max(tallest, box.height);
  }
  top += tallest + ROW_GAP;
}
// A file each, so a frame loads only its own scene.
const folder = resolve(kit, "../components/changes-review");
await rm(folder, { recursive: true, force: true });
await mkdir(folder, { recursive: true });
for (const name of drawn)
  await writeFile(join(folder, `${name}.tsx`), `${WRITTEN}\nimport { ${pascal(name)} as Drawn } from "../../kit/out/changes-review/${name}.js";\n\nexport function ${pascal(name)}() {\n  return <Drawn />;\n}\n`);
await writeFile(
  resolve(kit, "../screens/changes-review.elyx"),
  `${WRITTEN}\n${drawn.map((name) => `import "components/changes-review/${name}.tsx" as ${camel(name)}Code`).join("\n")}\n\n${layers.join("\n\n")}\n`,
);
