import { setTimeout as sleep } from "node:timers/promises";
import type { WebContents } from "electron";
import {
  cdpClick,
  cdpPress,
  ensureDebugger,
  focusingGuest,
  waitForLoad,
} from "./browser-runtime.ts";
import type { ClickButton, SendCommand } from "./browser-runtime.ts";
import { FILL, FOCUS, REACH, REACH_THROUGH, SCROLL } from "./page-scripts.ts";
import type { NodeAnswer } from "./page-scripts.ts";
import { pageLines, printChanges, printPage } from "./page-tree.ts";
import type { AXNode, FrameTree, PageLine } from "./page-tree.ts";

interface Frame {
  readonly id: string;
  readonly loader: string;
  readonly session: string | undefined;
}

interface HeldFrame extends Frame {
  readonly holder: Node | undefined;
}

interface Node {
  readonly frame: HeldFrame;
  readonly id: number;
}

interface PageRead {
  readonly lines: readonly PageLine[];
  readonly document: string;
}

interface FrameNode {
  readonly frame: { readonly id: string; readonly loaderId: string };
  readonly childFrames?: readonly FrameNode[];
}

interface RemoteValue {
  readonly value?: unknown;
  readonly unserializableValue?: string;
  readonly description?: string;
}

interface Evaluated {
  readonly result: RemoteValue;
  readonly exceptionDetails?: {
    readonly text: string;
    readonly exception?: RemoteValue;
  };
}

const REACH_MS = 1500;
const STEADY_MS = 50;
const REQUESTS_MS = 5000;
const LOAD_MS = 10_000;
const ERRORS_SHOWN = 5;
const ERROR_CHARS = 300;

const AWAITED_REQUESTS = new Set(["Document", "Stylesheet", "Script", "XHR", "Fetch"]);

/** What went on in a page while a step ran in it. */
export interface Aftermath {
  readonly errors: readonly string[];
  readonly choseFile: boolean;
}

/**
 * Reads and works one page for an agent, over the page's debugger. It names the page's nodes in
 * every frame, shadow roots included, and keeps the names here, so the page never sees them and a
 * name whose node is gone never comes to mean another.
 */
export class PageDriver {
  private readonly contents: WebContents;
  private readonly sessions = new Map<string, string>();
  private readonly refs = new Map<string, string>();
  private readonly nodes = new Map<string, Node>();
  private nextRef = 1;
  private lines: readonly PageLine[] = [];
  private document = "";
  private typing: string | undefined;
  private started: Promise<unknown> | undefined;

  constructor(contents: WebContents) {
    this.contents = contents;
    contents.debugger.on("message", (_event, method, params) => this.heard(method, params));
    contents.debugger.on("detach", () => {
      this.started = undefined;
      this.sessions.clear();
    });
  }

  /** Attaches the debugger once. It stays attached while the page lives. */
  start(): Promise<unknown> {
    ensureDebugger(this.contents);

    return (this.started ??= this.enter(undefined));
  }

  private readonly send: SendCommand = (method, params, session) =>
    this.contents.debugger.sendCommand(method, params, session);

  private enter(session: string | undefined): Promise<unknown> {
    return Promise.all([
      this.send("Page.enable", {}, session),
      this.send("Emulation.setFocusEmulationEnabled", { enabled: true }, session),
      this.send(
        "Target.setAutoAttach",
        { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
        session,
      ),
    ]);
  }

  // oxlint-disable-next-line typescript/no-explicit-any -- Electron leaves the debugger's events untyped
  private heard(method: string, params: any): void {
    if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") {
      this.sessions.set(params.targetInfo.targetId, params.sessionId);
      void this.enter(params.sessionId).catch(() => undefined);
    }

    if (method === "Target.detachedFromTarget") {
      for (const [frame, session] of this.sessions) {
        if (session === params.sessionId) this.sessions.delete(frame);
      }
      if (this.typing === params.sessionId) this.typing = undefined;
    }

    if (method === "Page.frameNavigated") {
      for (const [ref, { frame }] of this.nodes) {
        if (frame.id === params.frame.id) this.nodes.delete(ref);
      }
    }
  }

  private async frames(session: string | undefined): Promise<ReadonlyMap<string, Frame>> {
    const { frameTree } = await this.send("Page.getFrameTree", {}, session);
    const found = new Map<string, Frame>();
    const add = ({ frame, childFrames }: FrameNode): void => {
      found.set(frame.id, { id: frame.id, loader: frame.loaderId, session });
      for (const child of childFrames ?? []) add(child);
    };

    add(frameTree);

    return found;
  }

  private async read(): Promise<PageRead> {
    const main = await this.frames(undefined);
    const [top] = main.values();

    if (top === undefined) return { lines: [], document: "" };

    const readTree = async (
      frame: HeldFrame,
      known: ReadonlyMap<string, Frame>,
    ): Promise<FrameTree> => {
      const { nodes }: { readonly nodes: readonly AXNode[] } = await this.send(
        "Accessibility.getFullAXTree",
        { frameId: frame.id },
        frame.session,
      );
      const frames = new Map<number, FrameTree>();

      for (const node of nodes) {
        const role = node.role?.value;
        const holder = node.backendDOMNodeId;

        if ((role !== "Iframe" && role !== "IframePresentational") || holder === undefined) {
          continue;
        }
        const tree = await this.inner(frame, holder, known)
          .then((inner) => readTree({ ...inner.frame, holder: { frame, id: holder } }, inner.known))
          .catch(() => undefined);

        if (tree !== undefined) frames.set(holder, tree);
      }

      return { nodes, frames, ref: (id) => this.refFor({ frame, id }) };
    };

    return {
      lines: pageLines(await readTree({ ...top, holder: undefined }, main)),
      document: top.loader,
    };
  }

  private async inner(
    frame: Frame,
    holder: number,
    known: ReadonlyMap<string, Frame>,
  ): Promise<{ readonly frame: Frame; readonly known: ReadonlyMap<string, Frame> }> {
    const { node } = await this.send("DOM.describeNode", { backendNodeId: holder }, frame.session);
    const id: string = node.frameId;
    const session = this.sessions.get(id);
    const frames = session === undefined ? known : await this.frames(session);
    const found = frames.get(id);

    if (found === undefined) throw new Error(`Frame ${id} isn't loaded.`);

    return { frame: found, known: frames };
  }

  private refFor(node: Node): string {
    const key = `${node.frame.session ?? ""} ${node.frame.loader} ${String(node.id)}`;
    const ref = this.refs.get(key) ?? `r${String(this.nextRef++)}`;

    this.refs.set(key, ref);
    this.nodes.set(ref, node);

    return ref;
  }

  private keep({ lines, document }: PageRead): void {
    const shown = new Set(lines.map(({ ref }) => ref));

    for (const [key, ref] of this.refs) {
      if (shown.has(ref)) continue;
      this.refs.delete(key);
      this.nodes.delete(ref);
    }
    this.lines = lines;
    this.document = document;
  }

  /** Reads the page and prints it whole, or from `ref` on. */
  async snapshot(ref?: string): Promise<string> {
    const read = await this.read();

    this.keep(read);
    const printed = printPage(read.lines, ref);

    if (printed === undefined) throw gone(String(ref));

    return printed;
  }

  /** Reads the page again and prints what differs from the last time the agent read it. */
  async changes(): Promise<string> {
    const { lines, document } = this;
    const read = await this.read();

    this.keep(read);

    return read.document === document
      ? printChanges(lines, read.lines)
      : `The page is now:\n${printPage(read.lines) ?? ""}`;
  }

  /** The page's text as the snapshot has it, for a wait to look through. */
  async text(): Promise<string> {
    return (await this.read()).lines.map(({ text }) => text).join("\n");
  }

  private node(ref: string): Node {
    const node = this.nodes.get(ref);

    if (node === undefined) throw gone(ref);

    return node;
  }

  // oxlint-disable-next-line typescript/no-explicit-any -- a page's script answers anything
  private async call(node: Node, script: string, ...args: readonly unknown[]): Promise<any> {
    const { session } = node.frame;
    const { object } = await this.send("DOM.resolveNode", { backendNodeId: node.id }, session);

    return value(
      await this.send(
        "Runtime.callFunctionOn",
        {
          functionDeclaration: script,
          objectId: object.objectId,
          arguments: args.map((each) => ({ value: each })),
          returnByValue: true,
          awaitPromise: true,
          userGesture: true,
        },
        session,
      ),
    );
  }

  private async ask(
    ref: string,
    node: Node,
    script: string,
    ...args: readonly unknown[]
  ): Promise<NodeAnswer> {
    const answer: NodeAnswer = await this.call(node, script, ...args);

    if (answer.refused !== undefined) throw new Error(`${ref} ${answer.refused}.`);

    return answer;
  }

  private async reach(ref: string, node: Node): Promise<NodeAnswer> {
    let reach = await this.ask(ref, node, REACH);
    let { x, y } = reach;

    for (
      let holder = node.frame.holder;
      holder !== undefined && reach.covered === undefined;
      holder = holder.frame.holder
    ) {
      reach = await this.ask(ref, holder, REACH_THROUGH, reach.x, reach.y);

      if (holder.frame.session === node.frame.session) ({ x, y } = reach);
    }

    return { ...reach, x, y };
  }

  private async point(
    ref: string,
    node: Node,
  ): Promise<{ readonly x: number; readonly y: number }> {
    const deadline = performance.now() + REACH_MS;
    let last = await this.reach(ref, node);

    for (;;) {
      await sleep(STEADY_MS);
      const next = await this.reach(ref, node);

      if (next.covered === undefined && next.x === last.x && next.y === last.y) return next;
      if (performance.now() > deadline) {
        throw new Error(
          next.covered === undefined
            ? `${ref} keeps moving, so nothing was clicked.`
            : `${ref} is covered by ${next.covered}, so nothing was clicked.`,
        );
      }
      last = next;
    }
  }

  async click(ref: string, button: ClickButton, count: 1 | 2): Promise<void> {
    const node = this.node(ref);

    await cdpClick(this.send, await this.point(ref, node), button, count, node.frame.session);
    this.typing = node.frame.session;
  }

  async type(ref: string, text: string, clear: boolean): Promise<void> {
    const node = this.node(ref);

    await this.ask(ref, node, FILL, text, clear);
    this.typing = node.frame.session;
  }

  /** Presses a key on the node, or wherever the agent last worked. */
  async press(key: string, ref?: string): Promise<void> {
    const node = ref === undefined ? undefined : this.node(ref);

    if (node !== undefined) this.typing = node.frame.session;

    if (this.typing === undefined) await focusingGuest(this.contents);

    if (ref !== undefined && node !== undefined) await this.ask(ref, node, FOCUS);

    if (!(await cdpPress(this.send, key, this.typing))) throw new Error(`Unknown key "${key}".`);
  }

  async scroll(ref: string | undefined, direction: string, pages: number): Promise<boolean> {
    if (ref !== undefined) {
      return (await this.call(this.node(ref), SCROLL, direction, pages)) === true;
    }

    return (
      (await this.evaluate(
        `(${SCROLL}).call(document, ${JSON.stringify(direction)}, ${String(pages)})`,
      )) === true
    );
  }

  /** Evaluates an expression in the page, or in `ref`'s frame with the node as `node`. */
  async evaluate(expression: string, ref?: string): Promise<unknown> {
    if (ref !== undefined) {
      return this.call(
        this.node(ref),
        `function () { const node = this.nodeType === 3 ? this.parentElement : this; return (${expression}); }`,
      );
    }

    return value(
      await this.send("Runtime.evaluate", {
        expression: `(${expression})`,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
      }),
    );
  }

  /** Does `act`, then waits for the page it navigates to, or for the requests it sends. */
  async settled(act: () => Promise<void>): Promise<Aftermath> {
    const { contents } = this;
    const requests = new Set<string>();
    const errors: string[] = [];
    let choseFile = false;
    let navigates = false;

    // oxlint-disable-next-line typescript/no-explicit-any -- Electron leaves the debugger's events untyped
    const heard = (_event: unknown, method: string, params: any): void => {
      if (method === "Page.fileChooserOpened") choseFile = true;
      if (method === "Network.requestWillBeSent" && AWAITED_REQUESTS.has(params.type)) {
        requests.add(params.requestId);
      }
      if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
        requests.delete(params.requestId);
      }
    };
    const started = (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => {
      if (details.isMainFrame && !details.isSameDocument) navigates = true;
    };
    const said = ({
      level,
      message,
    }: {
      readonly level: string;
      readonly message: string;
    }): void => {
      if (level === "error") errors.push(message.slice(0, ERROR_CHARS));
    };

    contents.debugger.on("message", heard);
    contents.on("did-start-navigation", started);
    contents.on("console-message", said);

    try {
      await this.send("Network.enable");
      // WARNING: a page out of sight draws about once a second, and each click waits for a frame. A screencast keeps it drawing.
      await this.send("Page.startScreencast", { quality: 1, maxWidth: 32, maxHeight: 32 });
      await this.send("Page.setInterceptFileChooserDialog", { enabled: true });
      await act();
      await sleep(2 * STEADY_MS);

      if (navigates) await waitForLoad(contents, LOAD_MS, undefined, true);
      const deadline = performance.now() + REQUESTS_MS;

      while (requests.size > 0 && performance.now() < deadline) {
        await sleep(STEADY_MS);
      }
      await sleep(STEADY_MS);

      return { errors: errors.slice(0, ERRORS_SHOWN), choseFile };
    } finally {
      contents.debugger.off("message", heard);
      contents.off("did-start-navigation", started);
      contents.off("console-message", said);

      if (!contents.isDestroyed()) {
        for (const [method, params] of [
          ["Network.disable", {}],
          ["Page.stopScreencast", {}],
          ["Page.setInterceptFileChooserDialog", { enabled: false }],
        ] as const) {
          void this.send(method, params).catch(() => undefined);
        }
      }
    }
  }
}

function gone(ref: string): Error {
  return new Error(`Ref ${ref} is gone. Take a new snapshot.`);
}

function value({ result, exceptionDetails }: Evaluated): unknown {
  if (exceptionDetails !== undefined) {
    throw new Error(
      exceptionDetails.exception?.description?.split("\n    at ")[0] ??
        JSON.stringify(exceptionDetails.exception?.value) ??
        exceptionDetails.text,
    );
  }

  return result.unserializableValue ?? result.value;
}
