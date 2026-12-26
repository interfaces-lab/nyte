#!/usr/bin/env node
// Writes a board per surface from the captured scenes: the shipped screen in each state, a named layer over every
// control it claims, and a connection to the surface each control opens, as the inventory says.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { inventory, results } from "../../../coverage/check.mjs";
import { scenes } from "./capture.mjs";

const here = import.meta.dirname;
const GAP = 320;
const pascal = (text) => text.replaceAll(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/gu, (_, letter) => letter.toUpperCase()).replaceAll(/[^A-Za-z0-9]/gu, "");
const camel = (text) => pascal(text).replace(/^./u, (letter) => letter.toLowerCase());
const kebab = (text) => text.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-").replaceAll(/^-|-$/gu, "");

const surfaces = inventory();
const opens = results();
const only = process.argv.slice(2);
const named = new Set((await scenes(only)).map((scene) => scene.surface));
const all = (await scenes()).filter((scene) => scene.surface !== undefined);
const captured = new Set((await readdir(resolve(here, "out/scenes"))).filter((name) => name.endsWith(".json")).map((name) => name.replace(".json", "")));
const drawn = all.filter((scene) => captured.has(scene.name));
for (const scene of all) if (!surfaces.has(scene.surface)) throw new Error(`${scene.name}: the inventory has no surface "${scene.surface}".`);

const bySurface = Map.groupBy(drawn, (scene) => scene.surface);
const fileOf = (surface) => `screens/${surface.split("/")[0].replace("desktop-", "")}/${kebab(surface.split("/")[1])}.elyx`;
// A surface's scenes can be in several files, so a board is written with all of them, whichever file was named.
const written = [...bySurface].filter(([surface]) => named.has(surface));
const linked = (surface) => named.has(surface) || existsSync(resolve(here, "..", fileOf(surface)));
/** A surface's first scene stands for it, so that is where its connections lead. */
const layerOf = (surface) => camel(bySurface.get(surface)[0].name);

// A run for some files leaves the other boards alone, and links only to boards that are written.
if (only.length === 0) {
  await rm(resolve(here, "../screens"), { recursive: true, force: true });
  await rm(resolve(here, "../components"), { recursive: true, force: true });
}
await mkdir(resolve(here, "../components"), { recursive: true });

const files = new Set(written.flatMap(([, list]) => list.map((scene) => scene.file)));
for (const [file, list] of Map.groupBy(drawn.filter((scene) => files.has(scene.file)), (scene) => scene.file))
  await writeFile(
    resolve(here, "../components", `${file}.tsx`),
    `// Written by kit/boards.mjs from kit/scenes/${file}.mjs.\n${list.map((scene) => `import { ${pascal(scene.name)} as ${pascal(scene.name)}Drawn } from "../kit/out/scenes/${scene.name}.js";`).join("\n")}\n\n${list.map((scene) => `export function ${pascal(scene.name)}() {\n  return <${pascal(scene.name)}Drawn />;\n}`).join("\n\n")}\n`,
  );

for (const [surface, list] of written) {
  const area = surface.split("/")[0];
  const file = fileOf(surface);
  const imports = new Map(list.map((scene) => [`components/${scene.file}.tsx`, camel(`${scene.file}-code`)]));
  let top = 0;
  const layers = [];

  for (const [index, scene] of list.entries()) {
    const { marks } = JSON.parse(await readFile(resolve(here, "out/scenes", `${scene.name}.json`), "utf8"));
    const placed = marks.filter((mark) => mark.box !== undefined);
    const own = marks.filter((mark) => mark.box === undefined).map((mark) => mark.id);
    const link = (id) => {
      const target = (opens.get(`${area}/${id}`) ?? []).map((name) => [...bySurface.keys()].find((one) => one.endsWith(`/${name}`) && linked(one))).find((one) => one !== undefined && one !== surface);
      if (target === undefined) return "";
      if (fileOf(target) !== file) imports.set(fileOf(target), camel(`${kebab(target)}-screen`));
      return `connections: {target: ${camel(`${kebab(target)}-screen`)}.${layerOf(target)}},\n`;
    };
    const names = placed.map((mark) => camel(mark.id));
    layers.push(`// Written by kit/boards.mjs from the ${scene.name} scene in kit/scenes/${scene.file}.mjs.
${index === 0 ? "export " : ""}${camel(scene.name)} = frame {
  ${scene.doc === undefined ? "" : `doc: ${JSON.stringify(scene.doc)},\n`}meta: {surface: "${surface}", actions: "${own.join(" ")}"},
  left: 0px, top: ${String(top)}px, width: ${String(scene.width)}px, height: ${String(scene.height)}px,
  overflow: .clip, corner-radius: 12px,
  children: [${["drawn", ...names].join(", ")}],

  drawn = frame : ${camel(`${scene.file}-code`)}.${pascal(scene.name)} {left: 0px, top: 0px, width: ${String(scene.width)}px, height: ${String(scene.height)}px}

${placed
  .map(
    (mark, at) => `${names[at]} = frame {
  meta: {surface: "${surface}", actions: "${mark.id}"},
  ${link(mark.id)}left: ${String(mark.box.left)}px, top: ${String(mark.box.top)}px, width: ${String(mark.box.width)}px, height: ${String(mark.box.height)}px
}`,
  )
  .join("\n\n")}
}`);
    top += scene.height + GAP;
  }

  await mkdir(resolve(here, "..", file, ".."), { recursive: true });
  await writeFile(resolve(here, "..", file), `${[...imports].map(([path, alias]) => `import "${path}" as ${alias}`).join("\n")}\n\n${layers.join("\n\n")}\n`);
}
console.log(`${String(written.reduce((count, [, list]) => count + list.length, 0))} scenes on ${String(written.length)} boards`);
