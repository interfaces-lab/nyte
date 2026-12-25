#!/usr/bin/env node
// Writes the boards from scenes.mjs: a row per layout, a frame per state.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { CHANGES, SHELL } from "./scenes.mjs";

const here = import.meta.dirname;
const pascal = (name) => name.replaceAll(/(?:^|-)(\w)/gu, (_, letter) => letter.toUpperCase());
const camel = (name) => pascal(name).replace(/^./u, (letter) => letter.toLowerCase());

const board = async (file, rows, { gap, rowGap, height, corner }) => {
  const scenes = rows.flat().filter((scene) => scene !== undefined);
  // A file each, so a frame loads only its own scene. Only this board's folder is cleared: others keep theirs beside it.
  await rm(resolve(here, "../components", file), { recursive: true, force: true });
  await mkdir(resolve(here, "../components", file), { recursive: true });
  for (const { name } of scenes)
    await writeFile(
      resolve(here, "../components", file, `${name}.tsx`),
      `// Written by kit/boards.mjs from kit/scenes.mjs.\nimport { ${pascal(name)} as Drawn } from "../../kit/out/scenes/${name}.js";\n\nexport function ${pascal(name)}() {\n  return <Drawn />;\n}\n`,
    );

  const layers = [];
  for (const [index, row] of rows.entries()) {
    let left = 0;
    for (const scene of row) {
      const width = scene?.width ?? 1280;
      if (scene === undefined) {
        left += width + gap;
        continue;
      }
      const box = scene.crop === undefined ? { x: 0, y: 0, width } : JSON.parse(await readFile(resolve(here, "out/scenes", `${scene.name}.json`), "utf8"));
      layers.push(`${scene.dark ? "@with-context(appearance=dark)\n" : ""}${camel(scene.name)} = frame {
  doc: ${JSON.stringify(scene.doc)},
  left: ${String(left)}px, top: ${String(index * (height + rowGap))}px, width: ${String(box.width)}px, height: ${String(height)}px,
  overflow: .clip, corner-radius: ${String(corner)}px,
  shadow: [{drop-shadow: {color: #00000024, offset: point(0px, 0px), spread: 1px}}, {drop-shadow: {color: #0000002E, offset: point(0px, 18px), radius: 48px}}],
  children: drawn,

  drawn = frame : ${camel(scene.name)}Code.${pascal(scene.name)} {left: ${String(-box.x)}px, top: ${String(-box.y)}px, width: ${String(width)}px, height: 800px}
}`);
      left += box.width + gap;
    }
  }
  await mkdir(resolve(here, "../screens"), { recursive: true });
  await writeFile(resolve(here, "../screens", `${file}.elyx`), `// Written by kit/boards.mjs from kit/scenes.mjs.\n${scenes.map(({ name }) => `import "components/${file}/${name}.tsx" as ${camel(name)}Code`).join("\n")}\n\n${layers.join("\n\n")}\n`);
};

await board("shell-layout", SHELL, { gap: 420, rowGap: 300, height: 800, corner: 16 });
await board("changes-panel", CHANGES, { gap: 340, rowGap: 200, height: 640, corner: 10 });
