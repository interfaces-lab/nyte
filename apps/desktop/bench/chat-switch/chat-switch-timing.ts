/** The largest of the values known, or null when none is. */
export function largest(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);

  return known.length === 0 ? null : Math.max(...known);
}

/** Rounds to a tenth of a millisecond. */
export const ms = (value: number): number => Math.round(value * 10) / 10;

const ID = /\b(turn|answer|call|result|run|chat)_[a-z]+\d*(?:_\d+){0,2}/gu;

/**
 * Replaces the IDs and numbers in `text` with placeholders, so the same element in two chats or
 * two runs gets the same label.
 */
export const shape = (text: string): string => text.replaceAll(ID, "$1_*").replaceAll(/\d+/gu, "#");

/**
 * Names a node for a report: its tag, followed by its row key, test ID, slot, role or ARIA label
 * when it has one.
 */
export function label(node: Node): string {
  if (!(node instanceof Element)) return node.nodeName.toLowerCase();
  const mark =
    node.getAttribute("data-row-key") ??
    node.getAttribute("data-testid") ??
    node.getAttribute("data-slot") ??
    node.getAttribute("role") ??
    node.getAttribute("aria-label");
  const name = node.tagName.toLowerCase();

  return mark === null ? name : `${name}[${shape(mark)}]`;
}

/**
 * Says where a node sits: the nearest row or labelled element around it, then the node's own
 * label when that differs.
 */
export function place(node: Node): string {
  const element = node instanceof Element ? node : node.parentElement;

  if (element === null) return "detached";
  const row = element.closest("[data-row-key]");
  const anchor = row ?? element.closest("[data-testid],[data-slot],[role],[aria-label]");

  if (anchor === null) return label(element);

  return anchor === element ? label(anchor) : `${label(anchor)} > ${label(element)}`;
}

const distinct = (labels: readonly string[]): string => [...new Set(labels)].join(",");

/** One mutation record as text: where it happened, and what it added, removed or changed. */
export function describe(record: MutationRecord): string {
  const where = place(record.target);

  if (record.type === "attributes") return `${where} @${record.attributeName ?? "?"}`;

  if (record.type === "characterData") return `${where} text`;
  const added = [...record.addedNodes].map(label);
  const removed = [...record.removedNodes].map(label);

  return [
    where,
    added.length === 0 ? "" : `+${distinct(added)}`,
    removed.length === 0 ? "" : `-${distinct(removed)}`,
  ]
    .filter((part) => part !== "")
    .join(" ");
}

/** An app callback the fixture timed: a ResizeObserver's, or a requestAnimationFrame's. */
export interface Callback {
  readonly kind: "resize" | "frame" | "layout read";
  readonly at: number;
  readonly durationMs: number;
  readonly targets: readonly string[];
}

/** The browser's own `ResizeObserver`, kept before {@link timeCallbacks} replaces it. */
export const NativeResizeObserver = ResizeObserver;

/** The browser's own `requestAnimationFrame`, kept before {@link timeCallbacks} replaces it. */
export const nativeFrame = requestAnimationFrame.bind(window);

/**
 * Resolves in a new task posted now. It runs after the current task, and after the current
 * frame when called from inside one.
 */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();

    channel.port1.addEventListener("message", () => {
      channel.port1.close();
      resolve();
    });
    channel.port1.start();
    channel.port2.postMessage(undefined);
  });
}

const SLOW_READ_MS = 1;

const LAYOUT_READS = [
  [Element.prototype, ["scrollHeight", "scrollTop", "scrollWidth", "clientHeight", "clientWidth"]],
  [HTMLElement.prototype, ["offsetHeight", "offsetWidth", "offsetTop", "offsetLeft"]],
] as const;

function timeLayoutReads(timed: Callback[]): void {
  const slow = (name: string, element: Element, at: number): void => {
    const took = performance.now() - at;

    if (took >= SLOW_READ_MS) {
      timed.push({
        kind: "layout read",
        at,
        durationMs: ms(took),
        targets: [`${name} ${place(element)}`],
      });
    }
  };

  for (const [prototype, names] of LAYOUT_READS) {
    for (const name of names) {
      const property = Object.getOwnPropertyDescriptor(prototype, name);

      if (property?.get === undefined) continue;
      Object.defineProperty(prototype, name, {
        ...property,
        get(this: Element): unknown {
          const at = performance.now();
          const value: unknown = property.get?.call(this);

          slow(name, this, at);

          return value;
        },
      });
    }
  }
  // oxlint-disable-next-line typescript/unbound-method -- Kept to call with each element as `this`, the way the wrapper below is called.
  const measureBox = Element.prototype.getBoundingClientRect;

  Element.prototype.getBoundingClientRect = function boundingRect(this: Element): DOMRect {
    const at = performance.now();
    const box = measureBox.call(this);

    slow("getBoundingClientRect", this, at);

    return box;
  };
}

/**
 * Times every ResizeObserver and requestAnimationFrame callback the app registers from now on, and
 * with `layoutReads` every read of a layout value that takes a millisecond or more: a forced layout.
 */
export function timeCallbacks(layoutReads = false): readonly Callback[] {
  const timed: Callback[] = [];

  if (layoutReads) timeLayoutReads(timed);

  Object.assign(window, {
    ResizeObserver: class extends NativeResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          const at = performance.now();

          callback(entries, observer);
          timed.push({
            kind: "resize",
            at,
            durationMs: ms(performance.now() - at),
            targets: entries.map((entry) => place(entry.target)),
          });
        });
      }
    },
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      nativeFrame((time) => {
        const at = performance.now();

        callback(time);
        timed.push({ kind: "frame", at, durationMs: ms(performance.now() - at), targets: [] });
      }),
  });

  return timed;
}
