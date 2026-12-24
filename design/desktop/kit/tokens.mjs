// Resolves every --nyte-* custom property to its computed value in Chromium, for both schemes.
// Elyx draws var() and rgb(), but not light-dark(), color-mix() or oklab(from …).
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const out = resolve(import.meta.dirname, "out");
const css = await readFile(resolve(out, "kit.css"), "utf8");
const names = [...new Set(css.match(/--nyte-[\w-]+(?=\s*:)/gu))];

const browser = await chromium.launch();
const sheets = {};

for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ colorScheme: scheme });
  await page.setContent(
    `<!doctype html><html data-platform="darwin" data-nyte-surface="desktop" data-display-mode="${scheme}" style="color-scheme:${scheme};--nyte-reduce-transparency:1"><head><style>${css}</style></head><body><i id="p"></i></body></html>`,
  );
  sheets[scheme] = await page.evaluate((list) => {
    const probe = document.getElementById("p");
    const root = getComputedStyle(document.documentElement);
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rows = [];
    for (const name of list) {
      const raw = root.getPropertyValue(name).trim();
      if (raw === "") continue;
      if (!CSS.supports("color", raw) || /^(inherit|initial|unset|currentcolor|0)$/iu.test(raw))
        continue;
      probe.style.color = "";
      probe.style.color = `var(${name})`;
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = getComputedStyle(probe).color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      rows.push([
        name,
        a === 255 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`,
      ]);
    }
    return rows;
  }, names);
}

await browser.close();
const block = (rows, pad) => rows.map(([name, value]) => `${pad}${name}: ${value};`).join("\n");
await writeFile(
  resolve(out, "tokens.css"),
  `:root {\n${block(sheets.light, "  ")}\n}\n\n@media (prefers-color-scheme: dark) {\n  :root {\n${block(sheets.dark, "    ")}\n  }\n}\n`,
);
console.log(`${sheets.light.length} light, ${sheets.dark.length} dark colours`);
