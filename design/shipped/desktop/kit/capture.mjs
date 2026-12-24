#!/usr/bin/env node
// Opens each scene in the built renderer, brings it to its state, and keeps the markup Elyx draws. It also measures
// where each action's control sits, so boards.mjs can lay a named layer over it.
//
//   node capture.mjs [scene or file…] [--shots <folder>]
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import process from "node:process";
import { chromium } from "@playwright/test";

const here = import.meta.dirname;
const app = resolve(here, "app");
const out = resolve(here, "out");
const args = process.argv.slice(2);
const at = args.indexOf("--shots");
const shots = at === -1 ? undefined : args.splice(at, 2)[1];

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png" };

export async function scenes(only = []) {
  const ours = (file) => only.some((one) => file === one || file.startsWith(`${one}-`));
  const names = (await readdir(resolve(here, "scenes"))).filter((name) => name.endsWith(".mjs")).map((name) => name.replace(".mjs", "")).sort();
  // Naming files reads only those, so one that is half written elsewhere does no harm.
  const files = names.some(ours) ? names.filter(ours) : names;
  const all = [];
  for (const file of files) {
    const { default: list } = await import(resolve(here, "scenes", `${file}.mjs`));
    for (const scene of list) all.push({ width: 1280, height: 800, page: scene.markup === undefined ? "index.html" : "native.html", ...scene, file });
  }
  const twice = all.map((scene) => scene.name).filter((name, index, names) => names.indexOf(name) !== index);
  if (twice.length > 0) throw new Error(`Two scenes are named ${twice.join(", ")}.`);
  return only.length === 0 ? all : all.filter((scene) => only.includes(scene.name) || ours(scene.file));
}

/** Runs in the page. Turns what is drawn into markup that needs no scripts. */
function serialize() {
  const VOID = new Set(["area", "br", "col", "hr", "img", "input", "wbr"]);
  const DROP = new Set(["script", "style", "link", "noscript", "template", "title", "head", "symbol"]);
  const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

  const isBlank = (node) => node.nodeType !== Node.TEXT_NODE || node.data.trim() === "";
  const shown = (element) => getComputedStyle(element).display !== "none";
  const kids = (element) => [...(element.shadowRoot ?? element).childNodes];

  /** Running text, whose words and inline pieces keep flowing. Everything else is placed where it was measured. */
  const flows = (element) => {
    const { display } = getComputedStyle(element);
    if (/flex|grid|^table(?!-cell)/u.test(display)) return false;
    return kids(element).some((node) =>
      node.nodeType === Node.ELEMENT_NODE ? shown(node) && getComputedStyle(node).display === "inline" && node.localName !== "svg" : !isBlank(node),
    );
  };

  /** The words of a clipped line that fit, with the ellipsis a browser draws. */
  const fitted = (node) => {
    let box = node.parentElement;
    while (box !== null && getComputedStyle(box).display === "inline") box = box.parentElement;
    if (box === null || getComputedStyle(box).textOverflow !== "ellipsis" || box.scrollWidth <= box.clientWidth) return node.data;
    const edge = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth - Number.parseFloat(getComputedStyle(box).fontSize);
    const range = document.createRange();
    for (let end = node.data.length; end > 0; end -= 1) {
      range.setStart(node, 0);
      range.setEnd(node, end);
      if (range.getBoundingClientRect().right <= edge) return end === node.data.length ? node.data : `${node.data.slice(0, end).trimEnd()}…`;
    }
    return "";
  };

  /** The words a ::before or ::after draws, which Elyx leaves out when they come from an attribute. */
  const pseudo = (element, which) => {
    const style = getComputedStyle(element, which);
    if (style.display === "none") return "";
    // Chromium has already put the attribute's words in, so look for one that holds them.
    const words = /^"(.+)"$/u.exec(style.content)?.[1] ?? "";
    return ![...element.attributes].some((one) => one.value === words) ? "" : `<span style="position:absolute;white-space:nowrap;color:${style.color}">${escape(words)}</span>`;
  };

  const lineOf = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
    const height = Number.parseFloat(getComputedStyle(node.nodeType === Node.TEXT_NODE ? node.parentElement : node).lineHeight) || 20;
    return { rects, one: rects.length > 0 && Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top)) < height * 1.5 };
  };

  /** Where a box sits in its parent, before any transform moves it. */
  const offset = (element, parent) => {
    if (!(element instanceof HTMLElement)) {
      const own = element.getBoundingClientRect();
      const outer = parent.getBoundingClientRect();
      return { left: own.left - outer.left - parent.clientLeft + parent.scrollLeft, top: own.top - outer.top - parent.clientTop + parent.scrollTop };
    }
    if (getComputedStyle(element).position === "fixed") {
      const outer = parent.getBoundingClientRect();
      return { left: element.offsetLeft - outer.left - parent.clientLeft, top: element.offsetTop - outer.top - parent.clientTop };
    }
    let { offsetLeft: left, offsetTop: top } = element;
    if (element.offsetParent !== parent && parent instanceof HTMLElement && element.offsetParent !== null) {
      // The parent isn't positioned, so both are measured from the same box further out.
      left -= parent.offsetLeft + parent.clientLeft;
      top -= parent.offsetTop + parent.clientTop;
    }
    return { left, top };
  };

  // Elyx lays boxes out nearly as a browser does. Chromium has the exact answers, so each box carries its own.
  // Colours stay with the classes, and follow the appearance.
  const place = (element) => {
    const root = element.getRootNode();
    const parent = element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    if (parent === null || element === document.body || element.ownerSVGElement) return "";
    const style = getComputedStyle(element);
    const one = element.textContent.trim() !== "" && flows(element) && lineOf(element).one
      ? `;white-space:nowrap${element.scrollWidth > element.clientWidth ? "" : ";text-overflow:clip"}`
      : "";
    if (style.display === "contents") return "";
    const loose = style.position !== "absolute" && style.position !== "fixed";
    if (loose && flows(parent)) {
      if (style.display === "inline") return one.slice(1);
      return `box-sizing:border-box;width:${element.offsetWidth ?? element.clientWidth}px;height:${element.offsetHeight ?? element.clientHeight}px;vertical-align:${style.verticalAlign}${one}`;
    }
    const size = element instanceof HTMLElement ? { width: element.offsetWidth, height: element.offsetHeight } : element.getBoundingClientRect();
    let holder = parent;
    while (getComputedStyle(holder).display === "contents" && holder.parentElement !== null) holder = holder.parentElement;
    const { left, top } = offset(element, holder);
    const table = style.display.startsWith("table") ? "display:block;" : "";
    return `${table}position:absolute;inset:auto;left:${left}px;top:${top}px;width:${size.width}px;height:${size.height}px;box-sizing:border-box;min-width:0;max-width:none;min-height:0;max-height:none;margin:0${one}`;
  };

  /** Text straight inside a flex or grid box, placed as its own box. */
  const label = (node, parent) => {
    const { rects, one } = lineOf(node);
    if (rects.length === 0) return "";
    const outer = parent.getBoundingClientRect();
    const left = Math.min(...rects.map((r) => r.left)) - outer.left - parent.clientLeft + parent.scrollLeft;
    const top = Math.min(...rects.map((r) => r.top)) - outer.top - parent.clientTop + parent.scrollTop;
    const width = Math.max(...rects.map((r) => r.right)) - Math.min(...rects.map((r) => r.left));
    const height = Math.max(...rects.map((r) => r.bottom)) - Math.min(...rects.map((r) => r.top));
    return `<span style="position:absolute;left:${left}px;top:${top}px;width:${Math.ceil(width) + 1}px;height:${height}px;line-height:${one ? `${height}px` : "inherit"};white-space:${one ? "nowrap" : "normal"}">${escape(fitted(node).trim())}</span>`;
  };

  const attributes = (element) => {
    const list = [...element.attributes].filter(({ name }) => !/^on|^(src|srcset|nonce|tabindex|style)$/u.test(name));
    const style = `${element.getAttribute("style") ?? ""};${place(element)}`.replace(/^;+|;+$/gu, "");
    let text = list.map(({ name, value }) => ` ${name}="${escape(value)}"`).join("");
    if (style !== "") text += ` style="${escape(style)}"`;
    if (element.localName === "input" && element.type !== "checkbox" && element.type !== "radio" && element.value !== "")
      text = `${text.replace(/ value="[^"]*"/u, "")} value="${escape(element.value)}"`;
    if (element.localName === "img" && element.complete && element.naturalWidth > 0) {
      const canvas = document.createElement("canvas");
      const box = element.getBoundingClientRect();
      const scale = Math.min(1, (box.width * 2) / element.naturalWidth);
      canvas.width = Math.max(1, Math.round(element.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(element.naturalHeight * scale));
      canvas.getContext("2d").drawImage(element, 0, 0, canvas.width, canvas.height);
      text += ` src="${canvas.toDataURL()}"`;
    }
    return text;
  };

  const write = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement ?? node.getRootNode().host;
      if (isBlank(node)) return flows(parent) ? node.data : "";
      return flows(parent) || parent.ownerSVGElement ? escape(fitted(node)) : label(node, parent);
    }
    if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.localName)) return "";
    if (node.localName === "use") {
      const root = node.getRootNode();
      const id = CSS.escape((node.getAttribute("href") ?? "").slice(1));
      const symbol = root.querySelector(`#${id}`) ?? document.querySelector(`#${id}`);
      return symbol === null ? "" : [...symbol.childNodes].map(write).join("");
    }
    const picture = window.nytePictures?.[node.getAttribute("data-kit-picture") ?? ""];
    if (picture !== undefined) return `<img style="${escape(place(node))}" src="${picture}">`;
    if (node.localName === "canvas") {
      const { width, height } = node.getBoundingClientRect();
      if (node.width === 0 || node.height === 0) return "";
      return `<img${attributes(node)} src="${node.toDataURL()}" width="${width}" height="${height}">`;
    }
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return "";
    // Kept for screen readers and the keyboard only.
    if (node.localName === "input" && node.type === "range") return "";
    if (node instanceof HTMLElement && style.position !== "static" && node.offsetWidth <= 1 && node.offsetHeight <= 1 && node.children.length === 0) return "";
    let open = attributes(node);
    // A scrolled box keeps its place by moving what is in it.
    const scrolled = node.scrollTop > 0 || node.scrollLeft > 0;
    const inner = `${pseudo(node, "::before")}${kids(node).map(write).join("")}${pseudo(node, "::after")}`;
    const body = scrolled
      ? `<div style="position:relative;top:-${node.scrollTop}px;left:-${node.scrollLeft}px">${inner}</div>`
      : node.localName === "textarea"
        ? escape(node.value)
        : inner;
    if (VOID.has(node.localName)) return `<${node.localName}${open}>`;
    return `<${node.localName}${open}>${body}</${node.localName}>`;
  };

  // Styles that scripts add, and those kept inside shadow roots.
  const sheets = [...document.querySelectorAll("*")]
    .flatMap((element) => (element.shadowRoot === null ? [] : [...element.shadowRoot.adoptedStyleSheets, ...element.shadowRoot.styleSheets]))
    .concat(document.adoptedStyleSheets);
  const rules = [...new Set(sheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)))].join("\n");

  return { html: [...document.body.childNodes].map(write).join(""), css: rules, root: { platform: document.documentElement.dataset.platform, surface: document.documentElement.dataset.nyteSurface, vars: Object.fromEntries([...document.documentElement.style].filter((name) => name.startsWith("--")).map((name) => [name, document.documentElement.style.getPropertyValue(name)])) } };
}

async function capture(browser, scene) {
  const page = await browser.newPage({ viewport: { width: scene.width, height: scene.height }, colorScheme: scene.dark ? "dark" : "light", deviceScaleFactor: 2, reducedMotion: "reduce" });
  const log = [];
  page.on("console", (message) => log.push(message.text()));
  page.on("pageerror", (error) => log.push(`threw: ${error.message}`));
  page.setDefaultTimeout(4000);
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.route("**/*", async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path === "/native.html") {
      const css = (await readdir(join(app, "assets"))).filter((name) => name.endsWith(".css"));
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><head>${css.map((name) => `<link rel="stylesheet" href="/assets/${name}">`).join("")}</head><body><div id="root">${scene.markup}</div></body>`,
      });
    }
    const body = await readFile(join(app, path)).catch(() => undefined);
    await (body === undefined ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ body, contentType: TYPES[extname(path)] ?? "application/octet-stream" }));
  });
  await page.addInitScript(
    ([server, storage, bridge]) => {
      window.nyteScene = server;
      for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, JSON.stringify(value));
      // Each member answers with its value, and every listener is quiet.
      const make = (members) =>
        new Proxy(members, {
          has: () => true,
          get: (target, key) => {
            if (typeof key === "symbol" || key === "then") return undefined;
            if (/^on[A-Z]/u.test(key)) return () => () => undefined;
            const value = target[key];
            if (key === "platform") return value;
            return () => Promise.resolve(value);
          },
        });
      for (const [name, members] of Object.entries(bridge)) window[name] = make(members);
    },
    [{ watch: {}, call: {}, ...scene.server }, scene.storage ?? {}, scene.bridge ?? {}],
  );
  try {
    await page.goto(`http://localhost/${scene.page}`);
    await page.evaluate(() => document.fonts.ready);
    if (scene.splash !== true)
      await page.waitForFunction(() => document.querySelector("#root")?.childElementCount > 0 && !document.documentElement.hasAttribute("data-splash"));
    await page.waitForTimeout(250);
    await scene.steps?.(page);
    await page.waitForTimeout(250);

    const marks = [];
    for (const [id, find] of Object.entries(scene.actions ?? {})) {
      // An action with no control of its own, such as a shortcut, belongs to the whole scene.
      if (find === null) {
        marks.push({ id });
        continue;
      }
      const control = (typeof find === "string" ? page.locator(find) : find(page)).first();
      const box = await control.boundingBox().catch(() => null);
      if (box === null) throw new Error(`${scene.name}: nothing drawn for ${id}`);
      marks.push({ id, box: { left: Math.round(box.x), top: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } });
    }
    if (shots !== undefined) await page.screenshot({ path: join(shots, `${scene.name}.png`), scale: "css" });
    // Film strips and native views, which Elyx can't draw, are kept as pictures.
    const pictures = {};
    for (const one of await page.locator(['[data-slot="spinner"]', ...(scene.pictures ?? [])].join(", ")).all()) {
      if (!(await one.isVisible())) continue;
      const key = String(Object.keys(pictures).length);
      await one.evaluate((element, id) => element.setAttribute("data-kit-picture", id), key);
      // Alone, so nothing behind or over it is in the picture.
      const alone = await page.addStyleTag({
        content: `* { visibility: hidden !important; background-color: transparent !important; } [data-kit-picture="${key}"], [data-kit-picture="${key}"] * { visibility: visible !important; }`,
      });
      pictures[key] = `data:image/png;base64,${(await one.screenshot({ omitBackground: true, animations: "disabled" })).toString("base64")}`;
      await alone.evaluate((style) => style.remove());
    }
    await page.evaluate((all) => (window.nytePictures = all), pictures);
    const drawn = await page.evaluate(serialize);
    return { ...drawn, marks, log };
  } catch (error) {
    if (shots !== undefined) await page.screenshot({ path: join(shots, `${scene.name}-failed.png`), scale: "css" }).catch(() => undefined);
    throw new Error(`${scene.name}: ${error.message}\n  ${log.slice(-12).join("\n  ")}`);
  } finally {
    await page.close();
  }
}

if (process.argv[1] === import.meta.filename) {
  await mkdir(join(out, "scenes"), { recursive: true });
  if (shots !== undefined) await mkdir(shots, { recursive: true });
  const css = (await readdir(join(app, "assets"))).filter((name) => name.endsWith(".css"));
  await writeFile(join(out, "app.css"), (await Promise.all(css.map((name) => readFile(join(app, "assets", name), "utf8")))).join("\n").replaceAll(/url\((["']?)\/assets\//gu, "url($1../app/assets/"));

  const browser = await chromium.launch();
  const failed = [];
  for (const scene of await scenes(args.filter((one) => one !== "--verbose"))) {
    try {
      const { html, css: extra, root, marks, log } = await capture(browser, scene);
      // Elyx draws only the images a module imports.
      const images = [];
      const kept = html.replaceAll(/data:image\/png;base64,([^"]+)/gu, (_, data) => {
        images.push(data);
        return `%image${String(images.length - 1)}%`;
      });
      for (const [index, data] of images.entries())
        await writeFile(join(out, "scenes", `${scene.name}-${String(index)}.png`), Buffer.from(data, "base64"));
      const markup = JSON.stringify(kept).replaceAll(/%image(\d+)%/gu, (_, index) => `" + image${index} + "`);
      const name = scene.name.replaceAll(/(?:^|-)(\w)/gu, (_, letter) => letter.toUpperCase());
      await writeFile(
        join(out, "scenes", `${scene.name}.js`),
        `import { jsx } from "react/jsx-runtime";\n${images.map((_, index) => `import image${String(index)} from "./${scene.name}-${String(index)}.png";\n`).join("")}${extra === "" ? "" : `import "./${scene.name}.css";\n`}export function ${name}() {\n  return jsx("div", { "data-kit-window": "", "data-platform": ${JSON.stringify(root.platform ?? "darwin")}, style: ${JSON.stringify({ width: scene.width, height: scene.height, ...root.vars })}, dangerouslySetInnerHTML: { __html: ${markup} } });\n}\n`,
      );
      if (extra !== "") await writeFile(join(out, "scenes", `${scene.name}.css`), extra);
      await writeFile(join(out, "scenes", `${scene.name}.json`), `${JSON.stringify({ root, marks }, null, 2)}\n`);
      console.log(`${scene.name}: ${String(marks.length)} actions, ${String(Math.round(html.length / 1000))} KB`);
      if (args.includes("--verbose")) console.log(`  ${log.join("\n  ")}`);
    } catch (error) {
      failed.push(error.message);
    }
  }
  await browser.close();
  if (failed.length > 0) {
    console.error(failed.join("\n"));
    process.exitCode = 1;
  }
}
