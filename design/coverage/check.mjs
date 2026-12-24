#!/usr/bin/env node
// Compares the inventory with what the boards claim to draw. See design/README.md.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";

const here = import.meta.dirname;
const design = join(here, "..");

/** Every surface, as "file/Name", with its action IDs. */
export function inventory() {
  const surfaces = new Map();
  for (const file of readdirSync(here).filter((name) => name.endsWith(".md"))) {
    let actions;
    for (const line of readFileSync(join(here, file), "utf8").split("\n")) {
      const heading = /^## (.+)$/u.exec(line)?.[1];
      if (heading !== undefined) {
        actions = [];
        // Sections with no actions, such as open questions, are not surfaces.
        surfaces.set(`${file.replace(".md", "")}/${heading.trim()}`, actions);
        continue;
      }
      const id = /^\| `?([a-z][\w-]*(?:\.[\w-]+)+)`? \|/u.exec(line)?.[1];
      if (id !== undefined) actions?.push(id);
    }
  }
  return new Map([...surfaces].filter(([, actions]) => actions.length > 0));
}

/** The surfaces each action's result names, by "file/action". */
export function results() {
  const found = new Map();
  for (const file of readdirSync(here).filter((name) => name.endsWith(".md")))
    for (const line of readFileSync(join(here, file), "utf8").split("\n")) {
      const cells = line.split(/(?<!\\)\|/u).map((cell) => cell.trim());
      const id = /^`?([a-z][\w-]*(?:\.[\w-]+)+)`?$/u.exec(cells[1] ?? "")?.[1];
      if (id !== undefined) found.set(`${file.replace(".md", "")}/${id}`, [...(cells[6] ?? "").matchAll(/\[([^\]]+)\]/gu)].map(([, name]) => name));
    }
  return found;
}

function* boards(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    // Folders called shipped hold generated boards. Their scenes make the claims.
    if (entry.isSymbolicLink() || entry.name === "out" || entry.name === "shipped") continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* boards(path);
    else if (entry.name.endsWith(".elyx")) yield path;
  }
}

/** What each board and desktop scene says it draws. A board's first surface goes for every claim that names none. */
export async function claims() {
  const found = [];
  for (const path of boards(design)) {
    const metas = [...readFileSync(path, "utf8").matchAll(/\bmeta:\s*\{([^}]*)\}/gu)].map(([, body]) => ({
      surface: /\bsurface:\s*"([^"]+)"/u.exec(body)?.[1],
      actions: /\bactions:\s*"([^"]*)"/u.exec(body)?.[1]?.split(/\s+/u).filter(Boolean) ?? [],
    }));
    const own = metas.find(({ surface }) => surface !== undefined)?.surface;
    for (const { surface = own, actions } of metas)
      if (surface !== undefined) found.push({ path: relative(design, path), surface, actions });
  }
  const scenes = join(design, "shipped/desktop/kit/scenes");
  for (const file of readdirSync(scenes))
    for (const { name, surface, actions = {} } of (await import(join(scenes, file))).default)
      if (surface !== undefined) found.push({ path: `${file}, ${name}`, surface, actions: Object.keys(actions) });
  return found;
}

if (process.argv[1] === import.meta.filename) {
  const surfaces = inventory();
  // IDs are unique in a file, so each is kept with its file's name.
  const known = new Set([...surfaces].flatMap(([name, ids]) => ids.map((id) => `${name.split("/")[0]}/${id}`)));
  const drawn = new Set();
  const claimed = new Set();
  const wrong = [];
  for (const { path, surface, actions } of await claims()) {
    if (!surfaces.has(surface)) wrong.push(`${path}: no surface "${surface}"`);
    drawn.add(surface);
    for (const id of actions) {
      const key = `${surface.split("/")[0]}/${id}`;
      if (known.has(key)) claimed.add(key);
      else wrong.push(`${path}: no action "${id}" beside surface "${surface}"`);
    }
  }
  const files = Map.groupBy(surfaces, ([name]) => name.split("/")[0]);
  for (const [file, list] of files) {
    const actions = list.flatMap(([, ids]) => ids);
    console.log(
      `${file.padEnd(18)} ${String(list.filter(([name]) => drawn.has(name)).length).padStart(3)}/${String(list.length).padEnd(3)} surfaces  ${String(actions.filter((id) => claimed.has(`${file}/${id}`)).length).padStart(4)}/${String(actions.length).padEnd(4)} actions`,
    );
    if (process.argv.includes("--missing")) {
      for (const [name, ids] of list) {
        const left = ids.filter((id) => !claimed.has(`${file}/${id}`));
        if (left.length > 0) console.log(`  ${name.slice(file.length + 1)}: ${left.join(" ")}`);
      }
    }
  }
  if (wrong.length > 0) {
    console.error(wrong.join("\n"));
    process.exitCode = 1;
  }
}
