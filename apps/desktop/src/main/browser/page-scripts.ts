const ELEMENT = `
  const el = this.nodeType === Node.TEXT_NODE ? this.parentElement : this;
  const up = (node) => node.assignedSlot || node.parentNode || node.host || null;
  const holds = (outer, inner) => {
    for (let node = inner; node; node = up(node)) if (node === outer) return true;
    return false;
  };
  const at = (x, y) => {
    let found = document.elementFromPoint(x, y);
    while (found && found.shadowRoot) {
      const inner = found.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === found) break;
      found = inner;
    }
    return found;
  };
  const name = (node) => {
    if (!node) return "nothing";
    const text = (node.innerText || node.getAttribute("aria-label") || "").trim().replace(/\\s+/g, " ").slice(0, 60);
    return "<" + node.tagName.toLowerCase() + (node.id ? " id=" + JSON.stringify(node.id) : "") + ">" + (text ? " " + JSON.stringify(text) : "");
  };`;

/** What a script run on a node answers. */
export interface NodeAnswer {
  /** Why the node can't do what was asked, to follow its ref. */
  readonly refused?: string;
  readonly x: number;
  readonly y: number;
  /** What is over the node at that point. */
  readonly covered?: string;
}

/** Scrolls the node into view and tests what a click at its middle would hit, in its own frame. */
export const REACH = `function () {${ELEMENT}
  if (el.closest("button:disabled, input:disabled, select:disabled, textarea:disabled, option:disabled, [aria-disabled='true']"))
    return { refused: "is disabled" };
  if (el.tagName === "SELECT") return { refused: "is a select: choose with type and an option's text" };
  if (el.scrollIntoViewIfNeeded) el.scrollIntoViewIfNeeded(true);
  let rects = [...el.getClientRects()];
  if (this !== el) {
    const range = document.createRange();
    range.selectNode(this);
    rects = [...range.getClientRects()];
  }
  const rect = rects.find((each) => each.width > 0 && each.height > 0);
  if (!rect) return { refused: "isn't visible" };
  const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
  const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
  if (left >= right || top >= bottom) return { refused: "can't be scrolled into view" };
  const x = (left + right) / 2, y = (top + bottom) / 2;
  const hit = at(x, y);
  const label = hit && hit.closest("label");
  const lands = hit && (holds(el, hit) || (label && (label.control === el || label.contains(el)))
    || (holds(hit, el) && getComputedStyle(el).pointerEvents === "none"));
  return lands ? { x, y } : { x, y, covered: name(hit) };
}`;

/** Turns a point in the frame an `iframe` holds into one in the frame around it, and tests it. */
export const REACH_THROUGH = `function (x, y) {${ELEMENT}
  const rect = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const scaleX = el.offsetWidth ? rect.width / el.offsetWidth : 1;
  const scaleY = el.offsetHeight ? rect.height / el.offsetHeight : 1;
  const outerX = rect.left + (el.clientLeft + parseFloat(style.paddingLeft) + x) * scaleX;
  const outerY = rect.top + (el.clientTop + parseFloat(style.paddingTop) + y) * scaleY;
  const hit = at(outerX, outerY);
  return hit === el ? { x: outerX, y: outerY } : { x: outerX, y: outerY, covered: name(hit) };
}`;

/**
 * Gives a field its text. It types through the browser's own editing, as a paste would, so the page
 * hears it; a select, a date and the like take their value as a whole.
 */
export const FILL = `function (text, clear) {${ELEMENT}
  const field = el.control || el;
  const isInput = field.tagName === "INPUT";
  if (field.matches(":disabled") || field.closest("[aria-disabled='true']")) return { refused: "is disabled" };
  if (field.readOnly) return { refused: "is read-only" };
  if (isInput && ["checkbox", "radio", "button", "submit", "reset", "image"].includes(field.type))
    return { refused: "is a " + field.type + ": click it" };
  if (isInput && field.type === "file") return { refused: "asks for a file, which only the person can choose" };
  window.focus();
  field.focus({ preventScroll: true });
  if (field.tagName === "SELECT") {
    const option = [...field.options].find((each) => each.label.trim() === text.trim() || each.value === text);
    if (!option) return { refused: "has no option " + JSON.stringify(text) };
    option.selected = true;
  } else if (isInput && ["color", "date", "datetime-local", "month", "range", "time", "week"].includes(field.type)) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, text);
  } else {
    if (field.isContentEditable) getSelection().selectAllChildren(field);
    else if (field.select) field.select();
    else return { refused: "doesn't take text" };
    if (!clear) getSelection().modify("move", "forward", "documentboundary");
    document.execCommand(text === "" ? "delete" : "insertText", false, text);
    return {};
  }
  field.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
  return {};
}`;

export const FOCUS = `function () {${ELEMENT}
  const target = el.control || el;
  window.focus();
  target.focus({ preventScroll: true });
  return target.matches(":focus, :focus-within") ? {} : { refused: "can't take the focus" };
}`;

/** Scrolls the node, or what scrolls around it, and answers whether anything moved. */
export const SCROLL = `function (direction, pages) {
  const page = document.scrollingElement || document.documentElement;
  const scrolls = (node) => node === page
    ? page.scrollHeight > innerHeight
    : node.scrollHeight > node.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(node).overflowY);
  let node = this.nodeType === Node.TEXT_NODE ? this.parentElement : this;
  if (node === document) node = scrolls(page) ? page : document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  while (node && !scrolls(node)) node = node.parentElement;
  if (!node) return false;
  const before = node.scrollTop;
  const by = Math.round((node === page ? innerHeight : node.clientHeight) * pages);
  const top = { up: before - by, down: before + by, top: 0, bottom: node.scrollHeight }[direction];
  node.scrollTo({ top, behavior: "instant" });
  return node.scrollTop !== before;
}`;
