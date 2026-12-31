#!/usr/bin/env node
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

const here = import.meta.dirname;
const design = join(here, "..");

const surfaces = inventory();
const known = new Set([...surfaces].flatMap(([name, ids]) => ids.map((id) => `${name.split("/")[0]}/${id}`)));
const drawn = new Set();
const claimed = new Set();
const wrong = [];
for (const { path, surface, actions } of claims()) {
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

function inventory() {
  const surfaces = new Map();
  for (const file of globSync("*.md", { cwd: here }).sort()) {
    const sections = readFileSync(join(here, file), "utf8").split(/^## /mu).slice(1);
    for (const section of sections) {
      const name = section.slice(0, section.indexOf("\n")).trim();
      const ids = Array.from(section.matchAll(/^\| `?([a-z][\w-]*(?:\.[\w-]+)+)`? \|/gmu), ([, id]) => id);
      if (ids.length > 0) surfaces.set(`${file.slice(0, -3)}/${name}`, ids);
    }
  }
  return surfaces;
}

function* claims() {
  for (const path of globSync("**/*.elyx", { cwd: design, exclude: ["**/out/**", "**/node_modules/**"] }).sort()) {
    const metas = [...readFileSync(join(design, path), "utf8").matchAll(/\bmeta:\s*\{([^}]*)\}/gu)].map(([, body]) => ({
      surface: /\bsurface:\s*"([^"]+)"/u.exec(body)?.[1],
      actions: /\bactions:\s*"([^"]*)"/u.exec(body)?.[1]?.split(/\s+/u).filter(Boolean) ?? [],
    }));
    const own = metas.find(({ surface }) => surface !== undefined)?.surface;
    for (const { surface = own, actions } of metas)
      if (surface !== undefined) yield { path, surface, actions };
  }
}
