import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

interface Primitive {
  readonly name: string;
  readonly does: string;
  readonly command: string;
  readonly output: readonly string[];
}

const PRIMITIVES: readonly Primitive[] = [
  {
    name: "print",
    does: "Hand an agent a task from any script.",
    command: `nyte -p "Run make test and fix whatever fails"`,
    output: [],
  },
  {
    name: "exit",
    does: "Block until it ends, and take its exit code.",
    command: `nyte -p -c "Open the PR"; echo $?`,
    output: ["0"],
  },
  {
    name: "read",
    does: "Read back everything a terminal printed.",
    command: String.raw`nyte api call terminals.read "{\"id\":\"$TESTS\"}" | jq -r .data | grep -- '--- FAIL'`,
    output: ["--- FAIL: TestSyncResume (2.04s)"],
  },
  {
    name: "steer",
    does: "Steer a chat while its agent works.",
    command: `nyte -p --chat "$CHAT" 'api/sync is failing. Fix it.'`,
    output: [],
  },
  {
    name: "watch",
    does: "Follow every terminal as it starts, works and exits.",
    command: `nyte api call terminals.watch | jq -c '.terminals[] | {command, busy, exit: .exit.code}'`,
    output: [
      `{"command":"make test","busy":true,"exit":null}`,
      `{"command":"make test","busy":false,"exit":2}`,
    ],
  },
  { name: "chain", does: "Chain them into your own workflows.", command: "", output: [] },
];

interface ChainNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly icon: "script" | "terminal" | "claude" | "codex" | "pr";
  readonly title: string;
  readonly sub: string;
  readonly from: number;
  readonly to: number;
  readonly result?: string;
  readonly failed?: boolean;
}

const NODES: readonly ChainNode[] = [
  {
    id: "script",
    x: 310,
    y: 46,
    icon: "script",
    title: "fix-ci.sh",
    sub: "nyte api \u00B7 on push",
    from: 0,
    to: 1,
  },
  {
    id: "ci",
    x: 310,
    y: 150,
    icon: "terminal",
    title: "make test",
    sub: "~/src/api",
    from: 1,
    to: 2,
    result: "exit 2",
    failed: true,
  },
  {
    id: "claude",
    x: 160,
    y: 300,
    icon: "claude",
    title: "Claude Code",
    sub: "Fix TestSyncResume",
    from: 4,
    to: 6,
  },
  {
    id: "codex",
    x: 460,
    y: 300,
    icon: "codex",
    title: "Codex",
    sub: "Add a regression test",
    from: 4,
    to: 7,
  },
  {
    id: "retest",
    x: 310,
    y: 418,
    icon: "terminal",
    title: "make test",
    sub: "~/src/api",
    from: 8,
    to: 9,
    result: "42 passed",
  },
  {
    id: "pr",
    x: 310,
    y: 506,
    icon: "pr",
    title: "gh pr create",
    sub: "api/sync",
    from: 10,
    to: 11,
    result: "#128",
  },
];

const EDGES: readonly { readonly d: string; readonly at: number }[] = [
  { d: "M310 68 V128", at: 1 },
  { d: "M310 172 V236", at: 3 },
  { d: "M310 236 C310 262 160 250 160 278", at: 4 },
  { d: "M310 236 C310 262 460 250 460 278", at: 4 },
  { d: "M160 322 C160 352 310 340 310 372", at: 7 },
  { d: "M460 322 C460 352 310 340 310 372", at: 8 },
  { d: "M310 372 V396", at: 8 },
  { d: "M310 440 V484", at: 10 },
];

const CAPSULES: readonly {
  readonly x: number;
  readonly y: number;
  readonly scope: string;
  readonly verb: string;
  readonly at: number;
}[] = [
  { x: 310, y: 98, scope: "terminals.", verb: "start", at: 1 },
  { x: 240, y: 204, scope: "terminals.", verb: "watch", at: 3 },
  { x: 376, y: 204, scope: "terminals.", verb: "read", at: 3 },
  { x: 222, y: 256, scope: "chats.", verb: "send", at: 4 },
  { x: 398, y: 256, scope: "chats.", verb: "send", at: 4 },
  { x: 310, y: 372, scope: "chats.", verb: "watch", at: 7 },
  { x: 310, y: 462, scope: "terminals.", verb: "watch", at: 10 },
];

const LAST_STEP = 11;

type NodeStatus = "pending" | "running" | "done" | "failed";

function statusAt(node: ChainNode, step: number): NodeStatus {
  if (step < node.from) return "pending";
  if (step < node.to) return "running";
  return node.failed === true ? "failed" : "done";
}

const REDUCED = "(prefers-reduced-motion: reduce)";

const SPRING =
  "linear(0, 0.0245, 0.0862, 0.1705, 0.2666, 0.3663, 0.4638, 0.5554, 0.6387, 0.7125, 0.7763, 0.8304, 0.8753, 0.9118, 0.941, 0.9637, 0.9809, 0.9936, 1.0026, 1.0087, 1.0124, 1.0144, 1.0151, 1.0149, 1.0141, 1.0129, 1.0115, 1.0099, 1.0085, 1.007, 1.0057, 1.0046, 1.0036, 1.0027, 1.002, 1.0014, 1.001, 1.0006, 1.0003, 1.0001, 1)";

const TOKEN = /\$'(?:[^'\\]|\\.)*'|'[^']*'|"(?:[^"\\]|\\.)*"|\$[?\w]+|\s+|[;|]|[^\s;|]+/g;

function highlight(command: string, output: readonly string[]): ReactNode[] {
  let program = true;
  const nodes: ReactNode[] = [
    <span key="prompt" className="prompt">
      {"$ "}
    </span>,
  ];
  (command.match(TOKEN) ?? []).forEach((token, index) => {
    const key = `t${String(index)}`;
    if (/^\s+$/.test(token)) {
      nodes.push(token);
    } else if (/^[;|]$/.test(token)) {
      program = true;
      nodes.push(
        <span key={key} className="tok-op">
          {token}
        </span>,
      );
    } else if (/^(\$'|'|")/.test(token)) {
      nodes.push(
        <span key={key} className="tok-string">
          {token}
        </span>,
      );
    } else if (/^\$[?\w]/.test(token)) {
      nodes.push(
        <span key={key} className="tok-var">
          {token}
        </span>,
      );
    } else if (program) {
      program = false;
      nodes.push(
        <span key={key} className="tok-fn">
          {token}
        </span>,
      );
    } else if (token.startsWith("-")) {
      nodes.push(
        <span key={key} className="tok-flag">
          {token}
        </span>,
      );
    } else {
      nodes.push(token);
    }
  });
  output.forEach((line, index) => {
    nodes.push(
      "\n",
      <span key={`o${String(index)}`} className="output">
        {line}
      </span>,
    );
  });
  return nodes.reduce<ReactNode[]>((joined, node) => {
    const last = joined.at(-1);
    if (typeof node === "string" && typeof last === "string") {
      joined[joined.length - 1] = last + node;
    } else {
      joined.push(node);
    }
    return joined;
  }, []);
}

const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The scripting card: what the `nyte` command and the server's API do, and a workflow chained from them. */
export function Drive() {
  const [open, setOpen] = useState("print");
  const [shown, setShown] = useState("print");
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  const [step, setStep] = useState(0);
  const [windowWidth, setWindowWidth] = useState(0);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  const [twinWanted, setTwinWanted] = useState(false);
  const [twinReady, setTwinReady] = useState(false);
  const contents = useRef(new Map<string, HTMLElement>());
  const pane = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const twin = useRef<HTMLDivElement>(null);
  const selection = useRef(0);
  const anchorTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const chainTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shownRef = useRef("print");

  const zoom = windowWidth > 0 ? Math.min(1, windowWidth / 592) : 1;
  const grow =
    paneSize.width > 0 && paneSize.height > 0
      ? Math.min(1.8, Math.max(1, Math.min(paneSize.width / 960, paneSize.height / 780)))
      : 1;

  useMountEffect(() => {
    const observer = new ResizeObserver(() => {
      setHeights((previous) => {
        const next: Record<string, number> = { ...previous };
        let changed = false;
        for (const [name, element] of contents.current) {
          if (next[name] !== element.clientHeight) {
            next[name] = element.clientHeight;
            changed = true;
          }
        }
        return changed ? next : previous;
      });
      if (windowRef.current !== null) setWindowWidth(windowRef.current.clientWidth);
      if (pane.current !== null) {
        const { clientWidth: width, clientHeight: height } = pane.current;
        setPaneSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }
    });
    for (const element of contents.current.values()) observer.observe(element);
    if (windowRef.current !== null) observer.observe(windowRef.current);
    if (pane.current !== null) observer.observe(pane.current);
    return () => observer.disconnect();
  });

  useMountEffect(() => {
    const element = twin.current;
    if (element === null) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setTwinWanted(true);
        }
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  });

  useMountEffect(() => () => {
    selection.current += 1;
    clearTimeout(anchorTimer.current);
    clearTimeout(chainTimer.current);
  });

  function show(name: string) {
    if (shownRef.current === name) return;
    shownRef.current = name;
    setShown(name);
    clearTimeout(chainTimer.current);
    if (name !== "chain") return;
    if (matchMedia(REDUCED).matches) {
      setStep(LAST_STEP);
      return;
    }
    setStep(0);
    let current = 0;
    const advance = () => {
      current = current >= LAST_STEP ? 0 : current + 1;
      setStep(current);
      chainTimer.current = setTimeout(
        advance,
        current === LAST_STEP ? 3200 : current === 0 ? 900 : 700,
      );
    };
    chainTimer.current = setTimeout(advance, 500);
  }

  function holdScroll() {
    const root = document.documentElement;
    root.style.overflowAnchor = "none";
    clearTimeout(anchorTimer.current);
    anchorTimer.current = setTimeout(() => root.style.removeProperty("overflow-anchor"), 700);
  }

  async function select(name: string) {
    holdScroll();
    const started = performance.now();
    setOpen(name);
    const element = stage.current;
    if (element === null) {
      show(name);
      return;
    }
    const turn = ++selection.current;
    const reduced = matchMedia(REDUCED).matches;
    const style = getComputedStyle(element);
    const from = { opacity: style.opacity, transform: style.transform, filter: style.filter };
    for (const animation of element.getAnimations()) animation.cancel();
    const leaving = element.animate(
      [
        from,
        reduced ? { opacity: 0 } : { opacity: 0, transform: "scale(0.94)", filter: "blur(8px)" },
      ],
      { duration: reduced ? 150 : 220, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" },
    );
    try {
      await leaving.finished;
    } catch {
      return;
    }
    if (turn !== selection.current) return;
    if (name !== "chain") {
      await sleep(Math.max(0, 560 - (performance.now() - started)));
      if (turn !== selection.current) return;
    }
    show(name);
    await nextFrame();
    await nextFrame();
    await sleep(40);
    if (turn !== selection.current) return;
    const timing = { duration: 380, easing: "cubic-bezier(0.2, 0, 0, 1)" };
    if (reduced) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    } else {
      element.animate([{ transform: "scale(0.96)" }, { transform: "none" }], {
        duration: 750,
        easing: SPRING,
      });
      element.animate(
        [
          { opacity: 0, filter: "blur(8px)" },
          { opacity: 1, filter: "blur(0)" },
        ],
        timing,
      );
    }
    leaving.cancel();
  }

  const charting = shown === "chain";

  return (
    <section className="scripting-card rs">
      <div className="primitives-demo rs-drive">
        <div className="pane primitives-copy rs-drive">
          <h2 className="statement rs-drive">A workspace your agents and scripts can drive</h2>{" "}
          <ol className="primitives rs-drive">
            {PRIMITIVES.map((primitive) => {
              const isOpen = open === primitive.name;
              const id = `primitive-${primitive.name}`;
              const height = heights[primitive.name];
              return (
                <li key={primitive.name} className={isOpen ? "rs-drive open" : "rs-drive"}>
                  <button
                    type="button"
                    className="primitive-head rs-drive"
                    aria-expanded={isOpen}
                    aria-controls={id}
                    onClick={() => void select(primitive.name)}
                  >
                    <span className="rs-drive">{primitive.does}</span>{" "}
                    <svg
                      className="chevron rs-drive"
                      viewBox="0 0 12 12"
                      width="12"
                      height="12"
                      aria-hidden="true"
                    >
                      <path
                        d="M3 4.5 6 7.5l3-3"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      ></path>
                    </svg>
                  </button>{" "}
                  <div
                    className="primitive-panel rs-drive"
                    id={id}
                    inert={!isOpen}
                    style={height === undefined ? undefined : { "--h": `${String(height)}px` }}
                  >
                    <div className="primitive-inner rs-drive">
                      <div
                        className="primitive-content rs-drive"
                        ref={(element) => {
                          if (element === null) contents.current.delete(primitive.name);
                          else contents.current.set(primitive.name, element);
                        }}
                      >
                        {primitive.name === "chain" ? (
                          <p className="chain-note rs-drive">
                            {
                              "Start agents and test runs, wait on them, read what they print and hand it on, from any shell script with "
                            }
                            <code className="rs-drive">nyte api</code>.
                          </p>
                        ) : (
                          <pre className="code-block rs-drive">
                            <code>{highlight(primitive.command, primitive.output)}</code>
                          </pre>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>{" "}
          <p className="sub rs-drive">
            Agents can start subagents in their own worktrees, message them and wait for them.
          </p>{" "}
          <div className="scripting rs-drive">
            <a className="button large secondary rs-drive" href="/docs/cli">
              {"Nyte CLI "}
              <span aria-hidden="true">{"\u2192"}</span>
            </a>{" "}
            <a className="button large secondary rs-drive" href="/docs/cli#api">
              {"Server API "}
              <span aria-hidden="true">{"\u2192"}</span>
            </a>
          </div>
        </div>{" "}
        <div
          ref={pane}
          className="pane paper-pane rs-drive"
          style={{ "--margin": `${String(16 * zoom)}px`, "--round": `${String(22 * zoom)}px` }}
        >
          <div
            ref={windowRef}
            className="primitives-window rs-drive"
            style={{ "--zoom": String(zoom), "--grow": String(grow) }}
          >
            <div ref={stage} className={`primitives-stage rs-drive${charting ? " charting" : ""}`}>
              <span className="pane-frame rs-drive" aria-hidden="true"></span>{" "}
              <div ref={twin} className={`twin-shot rs-twin${twinReady ? " ready" : ""} fit still`}>
                <div className="fallback rs-twin" aria-hidden={twinReady}></div>{" "}
                <div className="live rs-twin" inert>
                  {twinWanted ? (
                    <picture>
                      <img
                        src="/landing/drive/twin.webp"
                        srcSet="/landing/drive/twin.webp 1x, /landing/drive/twin@2x.webp 2x"
                        width="620"
                        height="540"
                        alt=""
                        decoding="async"
                        className="rs-drive"
                        onLoad={() => setTwinReady(true)}
                      />
                    </picture>
                  ) : null}
                </div>
              </div>{" "}
              <div className="chain rs-drive" aria-hidden={!charting}>
                <svg className="chain-edges rs-drive" viewBox="0 0 620 540" aria-hidden="true">
                  {EDGES.map((edge) => {
                    const lit = step >= edge.at;
                    const flowing = lit && step < LAST_STEP;
                    return (
                      <path
                        key={edge.d}
                        d={edge.d}
                        className={`rs-drive${lit ? " lit" : ""}${flowing ? " flowing" : ""}`}
                      ></path>
                    );
                  })}
                </svg>{" "}
                {NODES.map((node) => {
                  const status = statusAt(node, step);
                  return (
                    <div
                      key={node.id}
                      className={`chain-node ${status} rs-drive`}
                      style={{ "--x": String(node.x), "--y": String(node.y) }}
                    >
                      <span
                        className={`chain-icon ${node.icon} rs-drive`}
                        aria-hidden="true"
                      ></span>{" "}
                      <span className="chain-text rs-drive">
                        <strong className="rs-drive">{node.title}</strong>{" "}
                        <span className="rs-drive">{node.sub}</span>
                      </span>{" "}
                      <span className="chain-status rs-drive">
                        {status === "running" ? <span className="spinner rs-drive"></span> : null}
                        {status === "done" ? (
                          <>
                            {node.result ?? "done"}
                            <svg viewBox="0 0 12 12" width="11" height="11">
                              <path
                                d="m2.5 6.2 2.3 2.3 4.7-5"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.6"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="rs-drive"
                              ></path>
                            </svg>
                          </>
                        ) : null}
                        {status === "failed" ? (
                          <>
                            {node.result}
                            <svg viewBox="0 0 12 12" width="10" height="10">
                              <path
                                d="m3 3 6 6M9 3 3 9"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.6"
                                strokeLinecap="round"
                                className="rs-drive"
                              ></path>
                            </svg>
                          </>
                        ) : null}
                      </span>
                    </div>
                  );
                })}{" "}
                {CAPSULES.map((capsule) => (
                  <code
                    key={`${String(capsule.x)},${String(capsule.y)}`}
                    className={`chain-capsule rs-drive${step >= capsule.at ? " lit" : ""}`}
                    style={{ "--x": String(capsule.x), "--y": String(capsule.y) }}
                  >
                    <span className="cap-cmd rs-drive">{capsule.scope}</span>
                    <span className="cap-sub rs-drive">{capsule.verb}</span>
                  </code>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
