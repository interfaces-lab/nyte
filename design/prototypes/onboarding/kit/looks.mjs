#!/usr/bin/env node
// Reads each theme's colours from the running app, in light and dark, and writes them as one Elyx token group with a
// context per theme. A screen says which it wears: @with-context(look=claude, appearance=dark).
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { SCENES } from "./scenes.mjs";

const here = import.meta.dirname;
const app = resolve(here, "out/app");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const ROLES = [
  "content-primary", "content-secondary", "content-tertiary", "content-quaternary", "stroke-secondary", "stroke-tertiary", "stroke-quaternary",
  "fill-primary", "fill-secondary", "fill-tertiary", "bg-base", "bg-muted", "bg-elevated", "bg-chrome",
];

const browser = await chromium.launch();
const found = new Map();
for (const scene of SCENES.filter((one) => /^app-(?!start)\w+-(light|dark)$/u.test(one.name))) {
  const [, look, mode] = scene.name.split("-");
  const page = await browser.newPage({ colorScheme: mode });
  await page.route("**/*", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    const body = await readFile(join(app, path)).catch(() => "");
    await route.fulfill({ body, contentType: TYPES[extname(path)] ?? "application/octet-stream" });
  });
  await page.addInitScript((storage) => { for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, JSON.stringify(value)); }, scene.storage);
  await page.goto("http://localhost/index.html");
  await page.waitForTimeout(400);
  const read = await page.evaluate((roles) => {
    const probe = document.body.appendChild(document.createElement("b"));
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const hex = (value) => {
      probe.style.color = value;
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = getComputedStyle(probe).color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return `#${[r, g, b, ...(a === 255 ? [] : [a])].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    };
    const set = [...document.documentElement.style].filter((name) => name.startsWith("--nyte-"));
    return {
      roles: Object.fromEntries(roles.map((role) => [role, hex(`var(--nyte-${role})`)])),
      vars: Object.fromEntries(set.filter((name) => CSS.supports("color", document.documentElement.style.getPropertyValue(name))).map((name) => [name, document.documentElement.style.getPropertyValue(name)])),
    };
  }, ROLES);
  const { accent } = scene.storage["nyte:appearance:v1"].palette[mode];
  found.set(`${look}-${mode}`, { look, mode, roles: { ...read.roles, accent }, vars: read.vars });
  await page.close();
}
await browser.close();

const body = (roles) => Object.entries(roles).map(([name, value]) => `  ${name}: ${value}`).join(",\n");
const { roles: plain } = found.get("nyte-light");
const others = [...found].filter(([name]) => name !== "nyte-light");
await writeFile(
  resolve(here, "../tokens/look.elyx"),
  `${others.map(([name]) => `import "./${name}.elyx" as ${name}`).join("\n")}\n\n// Written by kit/looks.mjs from the app's own themes. These are Nyte's light colours.\n@variants(${others.map(([name]) => `${name}.colors`).join(", ")})\nexport look = tokens {\n${body(plain)}\n}\n`,
);
for (const [name, { look, mode, roles }] of others)
  await writeFile(
    resolve(here, "../tokens", `${name}.elyx`),
    `import "./look.elyx" as base\n\n// Written by kit/looks.mjs.\n@context(${[look === "nyte" ? "" : `look=${look}`, mode === "dark" ? "appearance=dark" : ""].filter(Boolean).join(", ")})\nfile {}\n\nexport colors = tokens : base.look {\n${body(roles)}\n}\n`,
  );

const looks = [...new Set([...found.values()].map((one) => one.look))];
const pair = (look) => {
  const [light, dark] = ["light", "dark"].map((mode) => found.get(`${look}-${mode}`).vars);
  return Object.fromEntries([...new Set([...Object.keys(light), ...Object.keys(dark)])].filter((name) => light[name] !== undefined && dark[name] !== undefined).map((name) => [name, `light-dark(${light[name]}, ${dark[name]})`]));
};
await writeFile(resolve(here, "out/looks.js"), `export const LOOKS = ${JSON.stringify(Object.fromEntries(looks.map((look) => [look, pair(look)])), null, 1)};\n`);
console.log([...found].map(([name, { roles, vars }]) => `${name} ${roles["bg-base"]} ${roles["bg-chrome"]} ${roles["content-primary"]} ${String(Object.keys(vars).length)} vars`).join("\n"));
