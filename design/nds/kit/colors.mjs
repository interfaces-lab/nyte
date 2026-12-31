import { readFile } from "node:fs/promises";

const css = await readFile(new URL("out/nds.css", import.meta.url), "utf8");

/** Opens NDS in the requested appearance, with the same root overrides as the desktop. */
export async function stylePage(browser, mode, overrides = {}) {
  const page = await browser.newPage({ colorScheme: mode });
  const vars = Object.entries(overrides).map(([key, value]) => `${key}:${value}`).join(";");
  await page.setContent(
    `<!doctype html><html data-platform="darwin" data-display-mode="${mode}" style="color-scheme:${mode};--nyte-reduce-transparency:1;${vars}"><style>${css}</style><body></body></html>`,
  );
  return page;
}

/** Resolves NDS colours in OKLCH without clipping them to the display gamut. */
export function colors(page, refs, className = "") {
  return page.evaluate(([values, scope]) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.className = scope;
    return values.map((value) => {
      probe.style.color = `oklch(from ${value} l c h)`;
      return getComputedStyle(probe).color;
    });
  }, [refs, className]);
}

/** Writes computed CSS OKLCH in Elyx's comma-separated syntax. */
export function colorToken(css) {
  const [lightness, chroma, hue, alpha] = css.slice(6, -1).split(/[\s/]+/u);
  const percent = (value) => `${Number((value * 100).toFixed(4))}%`;
  const channels = hue === "none" ? "0, 0deg" : `${chroma}, ${hue}deg`;
  return `oklch(${percent(lightness)}, ${channels}${alpha === undefined ? "" : `, ${percent(alpha)}`})`;
}
