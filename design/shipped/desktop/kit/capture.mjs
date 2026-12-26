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

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png" };

export async function scenes(only = []) {
  const holds = (one, file) => file === one || file.startsWith(`${one}-`);
  const ours = (file) => only.some((one) => holds(one, file));
  const names = (await readdir(resolve(here, "scenes"))).filter((name) => name.endsWith(".mjs")).map((name) => name.replace(".mjs", "")).sort();
  // Naming files reads only those, so one that is half written elsewhere does no harm.
  const lone = only.filter((one) => !names.some((file) => holds(one, file)));
  const files = only.length > 0 && lone.length === 0 ? names.filter(ours) : names;
  const all = [];
  for (const file of files) {
    const { default: list } = await import(resolve(here, "scenes", `${file}.mjs`));
    for (const scene of list) all.push({ width: 1280, height: 800, page: scene.markup === undefined ? "index.html" : "native.html", ...scene, file });
  }
  const twice = all.map((scene) => scene.name).filter((name, index, names) => names.indexOf(name) !== index);
  if (twice.length > 0) throw new Error(`Two scenes are named ${twice.join(", ")}.`);
  const unknown = lone.filter((one) => !all.some((scene) => scene.name === one));
  if (unknown.length > 0) throw new Error(`No file or scene is named ${unknown.join(", ")}.`);
  return only.length === 0 ? all : all.filter((scene) => only.includes(scene.name) || ours(scene.file));
}

/** Runs in the page. Turns what is drawn into markup that needs no scripts. */
function serialize() {
  const VOID = new Set(["area", "br", "col", "hr", "img", "input", "wbr"]);
  const DROP = new Set(["script", "style", "link", "noscript", "template", "title", "head", "symbol"]);
  const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

  /** What holds a node as it is drawn: its slot or its shadow root's host, when it has one. */
  const over = (node) => node.assignedSlot ?? node.parentElement ?? (node.getRootNode() instanceof ShadowRoot ? node.getRootNode().host : null);
  const spaced = (node) => /^(pre|break-spaces)/u.test(getComputedStyle(over(node)).whiteSpace);
  const isBlank = (node) => node.nodeType !== Node.TEXT_NODE || (node.data.trim() === "" && (!spaced(node) || (node.data.includes("\n") && over(node).closest("pre, code") === null)));
  const shown = (element) => getComputedStyle(element).display !== "none";

  // A board has no pointer and no focus, so what is hovered or focused says so, and `stated` points the rules at it.
  for (const root of [document, ...[...document.querySelectorAll("*")].flatMap((element) => element.shadowRoot ?? [])])
    for (const state of ["hover", "active", "focus", "focus-visible", "focus-within"]) for (const element of root.querySelectorAll(`:${state}`)) element.setAttribute(`data-kit-${state}`, "");
  const kids = (element) => (element.localName === "slot" && element.assignedNodes().length > 0 ? element.assignedNodes() : [...(element.shadowRoot ?? element).childNodes]);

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
    return words === "" || ![...element.attributes].some((one) => one.value === words) ? "" : `<span style="position:absolute;white-space:nowrap;color:${style.color}">${escape(words)}</span>`;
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
    if (!(element instanceof HTMLElement) || element.assignedSlot !== null) {
      const own = element.getBoundingClientRect();
      const outer = parent.getBoundingClientRect();
      // It is measured where it is drawn, so `place` drops a transform that only moves it.
      return { left: own.left - outer.left - parent.clientLeft + parent.scrollLeft, top: own.top - outer.top - parent.clientTop + parent.scrollTop };
    }
    if (getComputedStyle(element).position === "fixed") {
      const outer = parent.getBoundingClientRect();
      return { left: element.offsetLeft - outer.left - parent.clientLeft, top: element.offsetTop - outer.top - parent.clientTop };
    }
    let { offsetLeft: left, offsetTop: top } = element;
    if (element.offsetParent !== parent && element.offsetParent !== parent.offsetParent) {
      // A positioned cell and its row are measured from different boxes.
      const [own, outer] = [element.getBoundingClientRect(), parent.getBoundingClientRect()];
      return { left: own.left - outer.left - parent.clientLeft + parent.scrollLeft, top: own.top - outer.top - parent.clientTop + parent.scrollTop };
    }
    if (element.offsetParent !== parent && parent instanceof HTMLElement && element.offsetParent !== null) {
      // The parent isn't positioned, so both are measured from the same box further out.
      left -= parent.offsetLeft + parent.clientLeft;
      top -= parent.offsetTop + parent.clientTop;
    }
    return { left, top };
  };

  // Elyx orders a box only among its siblings. Where one lies over a box from another parent, and the parents' own order
  // would put it below, its parent gets a higher one.
  const lifted = new Map();
  const order = (element) => Number(lifted.get(element) ?? getComputedStyle(element).zIndex) || 0;
  const high = [...document.querySelectorAll("body *")].filter((element) => order(element) > 0 && getComputedStyle(element).position !== "static").sort((one, two) => order(one) - order(two));
  for (const element of high) {
    const { left, top, width, height } = element.getBoundingClientRect();
    if (width < 8 || height < 8) continue;
    const stack = document.elementsFromPoint(left + width / 2, top + height / 2);
    if (!element.contains(stack[0])) continue;
    for (const under of stack.filter((one) => !element.contains(one) && !one.contains(element))) {
      let [mine, theirs] = [element, under];
      while (!mine.parentElement.contains(under)) mine = mine.parentElement;
      while (theirs.parentElement !== mine.parentElement) theirs = theirs.parentElement;
      const later = (theirs.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      if (order(mine) < order(theirs) + (later ? 0 : 1)) lifted.set(mine, Math.max(order(element), order(theirs) + 1));
    }
  }

  // Elyx lays boxes out nearly as a browser does. Chromium has the exact answers, so each box carries its own.
  // Colours stay with the classes, and follow the appearance.
  const spots = new Map();
  const place = (element) => {
    const parent = over(element);
    if (parent === null || element === document.body || element.ownerSVGElement) return "";
    const style = getComputedStyle(element);
    const one = element.textContent.trim() !== "" && flows(element) && lineOf(element).one
      ? `;white-space:${/^(pre|break-spaces)/u.test(style.whiteSpace) ? "pre" : "nowrap"}${element.scrollWidth > element.clientWidth ? "" : `;text-overflow:clip${element.shadowRoot === null && element.children.length === 0 ? ";overflow:visible" : ""}`}`
      : "";
    // Inside a shadow root these come from variables and nested rules Elyx doesn't follow.
    const face = tints.has(element) ? `;font-style:${style.fontStyle};font-weight:${style.fontWeight};line-height:${style.lineHeight};text-decoration:${style.textDecorationLine}${tints.get(element)}${style.fill === style.color ? ";fill:currentColor" : ""}` : "";
    if (style.display === "contents") return "";
    const spot = spots.get(element);
    if (spot !== undefined) return `display:${style.display === "inline" ? "block" : style.display.replace("inline-", "")};position:absolute;inset:auto;left:${spot.left}px;top:${spot.top}px;width:${spot.width}px;height:${spot.height}px;box-sizing:border-box;min-width:0;max-width:none;min-height:0;max-height:none;margin:0;transform:none${one}${face}${spot.rest ?? ""}`;
    const loose = style.position !== "absolute" && style.position !== "fixed";
    if (loose && flows(parent)) {
      if (style.display === "inline") return `${one}${face}`.slice(1);
      return `box-sizing:border-box;width:${element.offsetWidth ?? element.clientWidth}px;height:${element.offsetHeight ?? element.clientHeight}px;vertical-align:${style.verticalAlign}${one}${face}`;
    }
    const size = element instanceof HTMLElement ? { width: element.offsetWidth, height: element.offsetHeight } : element.getBoundingClientRect();
    // Elyx draws no masks, so a box that fades out at its end stops there.
    const faded = /rgba\(0, 0, 0, 0\) calc\(100% - ([\d.]+)px\)\)$/u.exec(style.maskImage);
    if (faded !== null && style.overflowY !== "visible") size.height -= Number(faded[1]);
    let holder = parent;
    while (getComputedStyle(holder).display === "contents" && over(holder) !== null) holder = over(holder);
    let { left, top } = offset(element, holder);
    // Elyx follows no `translate`, so a box moved by one is placed where it ends up.
    const moved = element.assignedSlot === null ? /^(-?[\d.]+)px(?: (-?[\d.]+)px)?$/u.exec(style.translate) : null;
    if (moved !== null) {
      left += Number(moved[1]);
      top += Number(moved[2] ?? 0);
    }
    const shifted = element instanceof HTMLElement && element.assignedSlot === null ? /^matrix\(1, 0, 0, 1, (-?[\d.]+), (-?[\d.]+)\)$/u.exec(style.transform) : null;
    if (shifted !== null) {
      left += Number(shifted[1]);
      top += Number(shifted[2]);
    }
    const table = style.display.startsWith("table") ? "display:block;" : "";
    return `${table}position:absolute;inset:auto;left:${left}px;top:${top}px;width:${size.width}px;height:${size.height}px;box-sizing:border-box;min-width:0;max-width:none;min-height:0;max-height:none;margin:0;flex:none${lifted.has(element) ? `;z-index:${lifted.get(element)}` : ""}${moved === null ? "" : ";translate:none"}${shifted !== null || (!(element instanceof HTMLElement) && /^matrix\(1, 0, 0, 1,/u.test(style.transform)) ? ";transform:none" : ""}${one}${face}`;
  };

  /** The colours of each thing in a shadow root, in both appearances. */
  const within = [...document.querySelectorAll("*")].flatMap((element) => (element.shadowRoot === null ? [] : [...element.shadowRoot.querySelectorAll("*")])).filter((element) => !element.ownerSVGElement);
  // A host can follow the system rather than the root, so each is told too.
  const hosts = [...document.querySelectorAll("*")].filter((element) => element.shadowRoot !== null).map((element) => [element, element.style.colorScheme]);
  const colours = (scheme) => {
    for (const element of [document.documentElement, ...hosts.map(([host]) => host)]) element.style.colorScheme = scheme;
    return within.map((element) => ({ color: getComputedStyle(element).color, "background-color": getComputedStyle(element).backgroundColor }));
  };
  const scheme = document.documentElement.style.colorScheme;
  const [light, dark] = [colours("light"), colours("dark")];
  for (const [host, own] of hosts) host.style.colorScheme = own;
  document.documentElement.style.colorScheme = scheme;
  // A script paints the editor's caret line for the appearance that shows, so `capture` fills in the other one.
  const other = matchMedia("(prefers-color-scheme: dark)").matches ? light : dark;
  for (const [key, element] of within.filter((one) => one.matches("[data-editor-active-line]")).entries()) other[within.indexOf(element)]["background-color"] = `kit-other-${String(key)}.`;
  const tints = new Map(
    within.map((element, index) => [
      element,
      Object.keys(light[index])
        .map((name) => [name, light[index][name], dark[index][name]])
        .filter(([, one, other]) => one !== "rgba(0, 0, 0, 0)" || other !== one)
        .map(([name, one, other]) => `;${name}:${one === other ? one : `light-dark(${one},${other})`}`)
        .join(""),
    ]),
  );

  // A box stuck to its scroller's edge is told so by a container query, which Elyx doesn't ask.
  const stuck = [...document.querySelectorAll("*")].filter((element) => element.parentElement !== null && getComputedStyle(element.parentElement).containerType === "scroll-state");
  const backs = (scheme) => {
    document.documentElement.style.colorScheme = scheme;
    return stuck.map((element) => getComputedStyle(element).backgroundColor);
  };
  const [bright, dim] = [backs("light"), backs("dark")];
  document.documentElement.style.colorScheme = scheme;
  const behind = new Map(stuck.flatMap((element, index) => (/, 0\)$/u.test(bright[index]) ? [] : [[element, `;background-color:light-dark(${bright[index]},${dim[index]})`]])));

  // Search matches and the like are painted on ranges of text, with no element of their own.
  const painted = new Map();
  for (const [name, ranges] of CSS.highlights ?? [])
    for (const { startContainer, startOffset, endContainer, endOffset } of ranges) {
      const said = startContainer.nodeType === Node.TEXT_NODE ? over(startContainer) : startContainer;
      let line = said;
      while (line !== null && getComputedStyle(line).display === "inline") line = over(line);
      if (line === null || !startContainer.isConnected || !endContainer.isConnected) continue;
      const range = document.createRange();
      range.setStart(startContainer, startOffset);
      range.setEnd(endContainer, endOffset);
      const read = (scheme) => {
        document.documentElement.style.colorScheme = scheme;
        const { color, backgroundColor } = getComputedStyle(said, `::highlight(${name})`);
        return { color, own: getComputedStyle(said).color, backgroundColor };
      };
      const [day, night] = [read("light"), read("dark")];
      document.documentElement.style.colorScheme = scheme;
      if (day.backgroundColor === "rgba(0, 0, 0, 0)" && night.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      const outer = line.getBoundingClientRect();
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
      if (rects.length === 0) continue;
      // Words with a colour of their own are drawn again over the line, and a plain wash goes under it.
      const words = day.color !== day.own && rects.every((rect) => Math.abs(rect.top - rects[0].top) < 2) ? range.toString() : undefined;
      const [left, right] = [Math.min(...rects.map((rect) => rect.left)), Math.max(...rects.map((rect) => rect.right))];
      const boxes = (words === undefined ? rects : [{ left, top: rects[0].top, width: right - left, height: rects[0].height }]).map(
        (rect) =>
          `<span style="position:absolute;left:${rect.left - outer.left - line.clientLeft}px;top:${rect.top - outer.top - line.clientTop}px;width:${rect.width}px;height:${rect.height}px;line-height:${rect.height}px;font-style:normal;font-weight:inherit;text-decoration:none;white-space:pre;background-color:light-dark(${day.backgroundColor},${night.backgroundColor});color:light-dark(${day.color},${night.color})">${escape((words ?? "").replaceAll(" ", "\u00A0"))}</span>`,
      );
      const held = painted.get(line) ?? { under: "", top: "" };
      painted.set(line, words === undefined ? { ...held, under: held.under + boxes.join("") } : { ...held, top: held.top + boxes.join("") });
    }

  /** Elyx folds the spaces at a piece of code's ends, so those that keep their width are hard ones. */
  const code = (node) => {
    let line = over(node);
    while (over(line) !== null && getComputedStyle(line).display === "inline") line = over(line);
    return spaced(node) && (getComputedStyle(line).whiteSpace === "pre" || lineOf(line).one) ? node.data.replaceAll(" ", "\u00A0") : undefined;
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
    // An underline waiting for the pointer has no colour yet, which Elyx draws as the text's.
    const { textDecorationLine, textDecorationColor } = getComputedStyle(element);
    const bare = textDecorationLine !== "none" && /, 0\)$/u.test(textDecorationColor) ? ";text-decoration:none" : "";
    const style = `${element.getAttribute("style") ?? ""};${place(element)}${bare}${behind.get(element) ?? ""}`.replace(/^;+|;+$/gu, "");
    let text = list.map(({ name, value }) => ` ${name}="${escape(value)}"`).join("");
    if (style !== "") text += ` style="${escape(style)}"`;
    if (element.localName === "input" && element.type !== "checkbox" && element.type !== "radio" && element.value !== "")
      text = `${text.replace(/ value="[^"]*"/u, "")} value="${escape(element.value)}"`;
    if (element.checked === true && !element.hasAttribute("checked")) text += " checked";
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

  /** Elyx draws no words in a drawing, so they lie over it. */
  const words = (drawing) => {
    const parent = over(drawing);
    const outer = parent.getBoundingClientRect();
    return [...drawing.querySelectorAll("text")]
      .map((text) => {
        const { left, top, width, height } = text.getBoundingClientRect();
        const { fontSize, fontWeight, fill } = getComputedStyle(text);
        return `<span style="position:absolute;left:${left - outer.left - parent.clientLeft + parent.scrollLeft}px;top:${top - outer.top - parent.clientTop + parent.scrollTop}px;width:${Math.ceil(width) + 1}px;height:${height}px;line-height:${height}px;font-size:${fontSize};font-weight:${fontWeight};white-space:nowrap${fill === getComputedStyle(parent).color ? "" : `;color:${fill}`}">${escape(text.textContent.trim())}</span>`;
      })
      .join("");
  };

  /** A text's lines as they were broken, each with the words on it and where they are. */
  const lines = (node, from = 0, to = node.data.length) => {
    const range = document.createRange();
    const measure = (start, end) => {
      range.setStart(node, start);
      range.setEnd(node, end);
      return [...range.getClientRects()].filter((rect) => rect.width > 0);
    };
    const rects = measure(from, to);
    if (rects.length === 0) return [];
    if (to - from > 1 && rects.some((rect) => Math.abs(rect.top - rects[0].top) > 2)) {
      const middle = (from + to) >> 1;
      const [before, after] = [lines(node, from, middle), lines(node, middle, to)];
      const [last, next] = [before.at(-1), after[0]];
      if (last === undefined || next === undefined || Math.abs(last.rect.top - next.rect.top) > 2) return [...before, ...after];
      return [...before.slice(0, -1), ...lines(node, last.from, next.to), ...after.slice(1)];
    }
    const text = node.data.slice(from, to);
    const words = text.trim();
    if (words === "") return [];
    const start = from + text.indexOf(words);
    const [rect] = measure(start, start + words.length);
    return rect === undefined ? [] : [{ from: start, to: start + words.length, rect, words: spaced(node) ? words.replaceAll(" ", "\u00A0") : words.replaceAll(/\s+/gu, " ") }];
  };

  /**
   * Running text Elyx breaks or lines up its own way: code, chips and buttons among words, and lines that keep their
   * breaks. Each piece is placed where it was drawn.
   */
  const pieced = (element) => {
    if (!(element instanceof HTMLElement) || (tints.has(element) && lineOf(element).one) || element.localName === "textarea" || !flows(element) || (flows(over(element)) && !spots.has(element))) return false;
    const { textOverflow, fontFamily, fontSize } = getComputedStyle(element);
    if (textOverflow === "ellipsis" && element.scrollWidth > element.clientWidth) return false;
    const inside = [...element.querySelectorAll("*")].filter((one) => !one.ownerSVGElement && one.textContent.trim() !== "" && one.getClientRects().length > 0).map((one) => getComputedStyle(one));
    if (inside.some((one) => one.display.startsWith("inline-") || (one.display === "inline" && (one.fontFamily !== fontFamily || one.fontSize !== fontSize)))) return true;
    return !lineOf(element).one && (inside.some((one) => one.display === "inline") || /^(pre|break-spaces)/u.test(getComputedStyle(element).whiteSpace));
  };
  const pieces = (node, x, y, row) => {
    const here = (rect) => row === undefined || (rect.top + rect.height / 2 > row.top && rect.top + rect.height / 2 < row.bottom);
    const spot = (rect) => ({ left: rect.left - x, top: rect.top - y, width: rect.width, height: rect.height });
    if (node.nodeType === Node.TEXT_NODE)
      return lines(node)
        .filter(({ rect }) => here(rect) && rect.bottom > 0 && rect.top < innerHeight)
        .map(({ rect, words }) => `<span style="position:absolute;left:${rect.left - x}px;top:${rect.top - y}px;width:${Math.ceil(rect.width) + 1}px;height:${rect.height}px;line-height:${rect.height}px;white-space:pre">${escape(words)}</span>`)
        .join("");
    if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.localName) || !shown(node)) return "";
    const style = getComputedStyle(node);
    if (style.display === "contents") return kids(node).map((kid) => pieces(kid, x, y, row)).join("");
    if (style.display !== "inline" || VOID.has(node.localName) || node.localName === "svg" || node.localName === "canvas") {
      const rect = node.getBoundingClientRect();
      if (!here(rect)) return "";
      if (style.position !== "absolute" && style.position !== "fixed") spots.set(node, spot(rect));
      return write(node);
    }
    // One box a line. A piece that holds others can report several.
    const rows = Map.groupBy([...node.getClientRects()].filter((rect) => rect.width > 0 && here(rect)), (rect) => Math.round(rect.top + rect.height / 2)).values();
    return [...rows]
      .map((all) => {
        const [left, top] = [Math.min(...all.map((rect) => rect.left)), Math.min(...all.map((rect) => rect.top))];
        return new DOMRect(left, top, Math.max(...all.map((rect) => rect.right)) - left, Math.max(...all.map((rect) => rect.bottom)) - top);
      })
      .map((rect) => {
        const [only] = kids(node);
        const said = kids(node).length === 1 && only.nodeType === Node.TEXT_NODE && !/^\s/u.test(only.data) ? lines(only).find((line) => line.rect.top + line.rect.height / 2 > rect.top && line.rect.top + line.rect.height / 2 < rect.bottom) : undefined;
        const [edge, brink] = [Number.parseFloat(style.borderLeftWidth), Number.parseFloat(style.borderTopWidth)];
        // Words straight inside keep what their box gives them, such as an underline.
        spots.set(node, { ...spot(rect), rest: said === undefined ? "" : `;white-space:pre;text-overflow:clip;line-height:${said.rect.height}px` });
        const open = attributes(node);
        return `<${node.localName}${open}>${said === undefined ? kids(node).map((kid) => pieces(kid, rect.left + edge, rect.top + brink, rect)).join("") : escape(said.words)}</${node.localName}>`;
      })
      .join("");
  };
  const laid = (element) => {
    const { left, top } = element.getBoundingClientRect();
    return kids(element).map((kid) => pieces(kid, left + element.clientLeft - element.scrollLeft, top + element.clientTop - element.scrollTop)).join("");
  };

  const write = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = over(node);
      const hard = flows(parent) ? code(node) : undefined;
      if (hard !== undefined) return escape(fitted(node) === node.data ? hard : fitted(node).replaceAll(" ", "\u00A0"));
      if (isBlank(node)) return flows(parent) ? node.data : "";
      if (!flows(parent) && !parent.ownerSVGElement) return label(node, parent);
      // Elyx wraps words that fill their box to the pixel, unless they are in a box of their own.
      const alone = !parent.ownerSVGElement && kids(parent).length === 1 && getComputedStyle(parent).display !== "inline" && getComputedStyle(parent).overflowX !== "visible" && lineOf(parent).one;
      return alone ? `<span style="white-space:nowrap">${escape(fitted(node))}</span>` : escape(fitted(node));
    }
    if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.localName)) return "";
    if (node.localName === "use") {
      const root = node.getRootNode();
      const id = CSS.escape((node.getAttribute("href") ?? "").slice(1));
      const symbol = root.querySelector(`#${id}`) ?? document.querySelector(`#${id}`);
      if (symbol === null) return "";
      const shape = [...symbol.childNodes].map(write).join("");
      const scale = (node.ownerSVGElement?.viewBox.baseVal?.width ?? 0) / (symbol.viewBox?.baseVal?.width ?? 0);
      return Number.isFinite(scale) && scale > 0 && scale !== 1 ? `<g transform="scale(${scale})">${shape}</g>` : shape;
    }
    const picture = window.nytePictures?.[node.getAttribute("data-kit-picture") ?? ""];
    if (picture !== undefined) return `<img style="${escape(place(node))};background-color:transparent" src="${picture}">`;
    if (node.localName === "canvas") {
      const { width, height } = node.getBoundingClientRect();
      if (node.width === 0 || node.height === 0) return "";
      return `<img${attributes(node)} src="${node.toDataURL()}" width="${width}" height="${height}">`;
    }
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return "";
    // Rules beside a control ask whether its input is checked, so one that isn't drawn stays as a hidden input.
    if (node.localName === "input" && (node.type === "radio" || node.type === "checkbox") && node.offsetWidth <= 1 && node.offsetHeight <= 1)
      return `<input type="${node.type}" class="${escape(node.className)}"${node.checked ? " checked" : ""}${node.disabled ? " disabled" : ""} style="display:none">`;
    // Kept for screen readers and the keyboard only.
    if (node.localName === "input" && node.type === "range") return "";
    if (node instanceof HTMLElement && style.position !== "static" && node.offsetWidth <= 1 && node.offsetHeight <= 1 && node.children.length === 0) return "";
    let open = attributes(node);
    // A scrolled box keeps its place by moving what is in it.
    const scrolled = node.scrollTop > 0 || node.scrollLeft > 0;
    // The file tree keeps a name's ending apart, to shorten what is before it. Elyx's letters are a little wider, so a
    // name that fits is written whole.
    const whole = node.matches("[data-truncate-container]:not([data-truncate-container] *)") && [node, ...node.querySelectorAll("*")].every((one) => one.scrollWidth <= one.clientWidth + 1);
    if (whole) open = open.replace(' style="', ' style="overflow:visible;');
    const inner = `${painted.get(node)?.under ?? ""}${pseudo(node, "::before")}${whole ? `<span style="position:absolute;left:0;top:0;width:${node.offsetWidth + 16}px;height:${node.offsetHeight}px;line-height:${node.offsetHeight}px;white-space:pre">${escape(node.textContent)}</span>` : pieced(node) ? laid(node) : kids(node).map(write).join("")}${pseudo(node, "::after")}${painted.get(node)?.top ?? ""}`;
    const body = scrolled
      ? `<div style="position:${flows(node) && !pieced(node) ? "relative" : "absolute"};top:-${node.scrollTop}px;left:-${node.scrollLeft}px">${inner}</div>`
      : node.localName === "textarea"
        ? escape(node.value)
        : inner;
    // Elyx draws a text area's placeholder and never the words typed in it, so a filled one is a plain box.
    if (node.localName === "textarea" && node.placeholder !== "" && node.value !== "")
      return `<div${open.replace(/ placeholder="[^"]*"/u, "").replace(/ style="/u, ' style="white-space:pre-wrap;')}>${body}</div>`;
    if (VOID.has(node.localName)) return `<${node.localName}${open}>`;
    return `<${node.localName}${open}>${body}</${node.localName}>${node.localName === "svg" ? words(node) : ""}`;
  };

  // Styles that scripts add, and those kept inside shadow roots.
  // With the roots gone, `:host` is the element that had one, and each rule keeps to what is inside it. Elyx applies a
  // nested rule everywhere, so nesting is written out.
  const parts = (list) => {
    const found = [""];
    let depth = 0;
    for (const letter of list) {
      if (letter === "(" || letter === "[") depth += 1;
      if (letter === ")" || letter === "]") depth -= 1;
      if (letter === "," && depth === 0) found.push("");
      else found[found.length - 1] += letter;
    }
    return found.map((one) => one.trim());
  };
  const hosted = (host, sheets) => {
    const text = sheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("").replaceAll(/color-scheme:[^;]*;/gu, "");
    let mark = 5381;
    for (let at = 0; at < text.length; at += 1) mark = (mark * 33 + text.charCodeAt(at)) >>> 0;
    host.setAttribute("data-kit-host", mark.toString(36));
    const inside = `[data-kit-host="${mark.toString(36)}"]`;
    // The app's own classes on a host win over what its shadow root says of it.
    const own = host.localName.includes("-") ? host.localName : inside;
    const written = (rule, outer) => {
      if (rule instanceof CSSStyleRule || rule instanceof CSSNestedDeclarations) {
        const selectors =
          rule instanceof CSSNestedDeclarations
            ? outer
            : parts(rule.selectorText).flatMap((one) => {
                if (outer !== undefined) return outer.map((parent) => (one.includes("&") ? one.replaceAll("&", parent) : `${parent} ${one}`));
                const placed = one.replaceAll(/:host(?:\(((?:[^()]|\([^()]*\))*)\))?/gu, (_, what) => `${own}${what ?? ""}`);
                return [placed === one ? `${inside} ${one}` : placed];
              });
        // A host pins the appearance it was captured in, and a board has both.
        rule.style.removeProperty("color-scheme");
        const body = rule.style.cssText === "" ? "" : `${selectors.join(", ")} { ${rule.style.cssText} }`;
        return [body, ...[...(rule.cssRules ?? [])].map((inner) => written(inner, selectors))].join("\n");
      }
      if (rule.cssRules === undefined || rule instanceof CSSKeyframesRule) return rule.cssText;
      return `${rule.cssText.slice(0, rule.cssText.indexOf("{"))}{\n${[...rule.cssRules].map((inner) => written(inner, outer)).join("\n")}\n}`;
    };
    return (rule) => written(rule);
  };
  const rules = [
    ...new Set(
      [...document.querySelectorAll("*")]
        .filter((element) => element.shadowRoot !== null)
        .flatMap((host) => {
          const sheets = [...host.shadowRoot.styleSheets, ...host.shadowRoot.adoptedStyleSheets];
          // Named once, before a rule is written, since writing one can change it.
          const written = hosted(host, sheets);
          return sheets.flatMap((sheet) => [...sheet.cssRules].map(written));
        })
        // A drawing, such as a diagram, can bring its own.
        .concat([...document.querySelectorAll("svg style")].flatMap((style) => [...style.sheet.cssRules].map((rule) => rule.cssText)))
        .concat(document.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText))),
    ),
  ].join("\n");

  // The app sets its theme on the root, and the root's other variables are worked out from it. A board sets it further
  // in, so what follows from it is written out too.
  const page = document.documentElement;
  const set = [...page.style].filter((name) => name.startsWith("--")).map((name) => [name, page.style.getPropertyValue(name)]);
  const worked = () => new Map([...page.computedStyleMap()].filter(([name]) => name.startsWith("--")).map(([name]) => [name, getComputedStyle(page).getPropertyValue(name)]));
  const themed = worked();
  for (const [name] of set) page.style.removeProperty(name);
  const plain = worked();
  for (const [name, value] of set) page.style.setProperty(name, value);
  const follows = [...themed].filter(([name, value]) => plain.get(name) !== value);
  // Set by a class on the root while the pointer has the focus, so no ring shows.
  if (getComputedStyle(page).getPropertyValue("--nyte-focus-ring").trim() === "transparent") set.push(["--nyte-focus-ring", "transparent"]);

  return { html: [...document.body.childNodes].map(write).join(""), css: rules, root: { platform: page.dataset.platform, surface: page.dataset.nyteSurface, vars: Object.fromEntries([...follows, ...set]) } };
}

/** Rules for the pointer and focus, pointed at the marks `serialize` leaves. */
const stated = (css) => css.replaceAll(/(?<!\\):(hover|active|focus-visible|focus-within|focus)(?![-\w(])/gu, "[data-kit-$1]").replaceAll("@media (hover: hover) and (pointer: fine)", "@media all");

async function capture(browser, scene) {
  const page = await browser.newPage({ viewport: { width: scene.width, height: scene.height }, colorScheme: scene.dark ? "dark" : "light", deviceScaleFactor: 2, reducedMotion: "reduce" });
  const log = [];
  page.on("console", (message) => log.push(message.text()));
  page.on("pageerror", (error) => log.push(`threw: ${error.message}`));
  page.setDefaultTimeout(4000);
  await page.clock.install({ time: new Date("2026-01-01T12:00:00Z") });
  await page.route("**/*", async (route) => {
    // What a scene answers outside the socket, such as attachments. Null leaves the request waiting.
    const served = await scene.serve?.(route.request());
    if (served === null) return;
    if (served !== undefined) return route.fulfill(served);
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path === "/native.html") {
      const css = (await readdir(join(app, "assets"))).filter((name) => name.endsWith(".css"));
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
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
  // A scene that needs more than data, such as a menu command from the Mac, sets it up before the app loads.
  await scene.before?.(page);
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
    // Taking one hides the rest, which would close what the pointer holds open. So the markup is kept first, and the app no longer hears the pointer.
    const pictured = [];
    for (const one of await page.locator(['[data-slot="spinner"]', "[data-marker-range]", ...(scene.pictures ?? [])].join(", ")).all()) {
      if (!(await one.isVisible())) continue;
      await one.evaluate((element, id) => element.setAttribute("data-kit-picture", id), String(pictured.length));
      pictured.push(one);
    }
    await page.evaluate((count) => (window.nytePictures = Array.from({ length: count }, (_, key) => `kit-picture-${String(key)}.`)), pictured.length);
    const drawn = await page.evaluate(serialize);
    await page.evaluate(() => {
      for (const type of ["over", "out", "enter", "leave", "move"].flatMap((move) => [`pointer${move}`, `mouse${move}`]).concat("blur", "focusout"))
        window.addEventListener(type, (event) => event.stopImmediatePropagation(), true);
    });
    for (const [key, one] of pictured.entries()) {
      // Alone, so nothing behind or over it is in the picture.
      const alone = await page.addStyleTag({
        content: `* { visibility: hidden !important; background-color: transparent !important; } [data-kit-picture="${key}"], [data-kit-picture="${key}"] * { visibility: visible !important; }`,
      });
      // The rules don't reach into a shadow root, so this one is shown by its own style.
      await one.evaluate((element) => element.style.setProperty("visibility", "visible", "important"));
      const data = (await one.screenshot({ omitBackground: true, animations: "disabled" })).toString("base64");
      drawn.html = drawn.html.replaceAll(`kit-picture-${String(key)}.`, `data:image/png;base64,${data}`);
      await one.evaluate((element) => element.style.removeProperty("visibility"));
      await alone.evaluate((style) => style.remove());
    }
    if (drawn.html.includes("kit-other-")) {
      const read = () =>
        page.evaluate(() => {
          const hosts = [...document.querySelectorAll("*")].filter((one) => one.shadowRoot !== null);
          return {
            lines: hosts.flatMap((host) => [...host.shadowRoot.querySelectorAll("[data-editor-active-line]")]).map((one) => getComputedStyle(one).backgroundColor),
            // The rest of what the script paints, which it leaves on the host.
            paint: Object.fromEntries(hosts.flatMap((host) => [...host.style].filter((name) => name.startsWith("--nyte-editor-")).map((name) => [name, host.style.getPropertyValue(name)]))),
          };
        });
      const shown = await read();
      await page.emulateMedia({ colorScheme: scene.dark ? "light" : "dark" });
      await page.waitForTimeout(250);
      const turned = await read();
      drawn.html = drawn.html.replaceAll(/kit-other-(\d+)\./gu, (_, key) => turned.lines[key] ?? shown.lines[key]);
      for (const [name, value] of Object.entries(shown.paint)) {
        const pair = scene.dark ? [turned.paint[name], value] : [value, turned.paint[name]];
        if (turned.paint[name] !== undefined) drawn.html = drawn.html.replaceAll(`${name}: ${value};`, `${name}: light-dark(${pair.join(",")});`);
      }
    }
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
  const styles = stated((await Promise.all(css.map((name) => readFile(join(app, "assets", name), "utf8")))).join("\n").replaceAll(/url\((["']?)\/assets\//gu, "url($1../app/assets/"));
  // Written only when it changes, so a board that is drawing meanwhile doesn't find it half there.
  if (styles !== (await readFile(join(out, "app.css"), "utf8").catch(() => ""))) await writeFile(join(out, "app.css"), styles);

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
      if (extra !== "") await writeFile(join(out, "scenes", `${scene.name}.css`), stated(extra));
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
