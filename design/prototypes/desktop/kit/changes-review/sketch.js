// Runs in the captured page. Draws what a scene in scenes.mjs adds, with the app's own buttons, icons and tokens, at the
// place in the panel where it would sit. Nothing here is wired: it is a sketch over the real panel.
(() => {
  const P = window.nyteParts;
  const h = P.React.createElement;
  const { Button, Checkbox, ChangeStats, Icon, Kbd, Spinner, TooltipProvider } = P;

  const unit = (count) => `calc(var(--nyte-space-unit) * ${String(count)})`;
  const ink = { primary: "var(--nyte-content-primary)", secondary: "var(--nyte-content-secondary)", tertiary: "var(--nyte-content-tertiary)" };
  const base = { fontSize: "var(--nyte-font-size-base)", lineHeight: "var(--nyte-line-height-base)" };
  const small = { fontSize: "var(--nyte-font-size-sm)", lineHeight: "var(--nyte-line-height-sm)" };
  const medium = { fontWeight: "var(--nyte-font-weight-medium)" };
  const mono = { fontFamily: "var(--nyte-font-family-mono)" };
  const line = "var(--nyte-hairline-width) solid var(--nyte-stroke-tertiary)";
  const grow = h("span", { style: { flex: 1, minWidth: 0 } });
  // Elyx breaks lines its own way, and the capturer places the lines of preformatted text one by one. So running text
  // here is `pre-line`, as capture.mjs makes the app's paragraphs.

  /** A span in one of the app's tones, whose icon and text take the tone's colour. */
  const toned = (tone, children, style = {}) =>
    h("span", { className: tone === undefined ? undefined : P.props(P.intent[tone]).className, style: { display: "inline-flex", alignItems: "center", color: tone === undefined ? ink.secondary : "var(--nyte-content-accent)", ...style } }, children);

  const GLYPHS = {
    done: ["success", "circle-check"],
    failed: ["danger", "circle-x"],
    quiet: [undefined, "checkmark"],
    comments: [undefined, "bubble"],
    branch: [undefined, "git-branch"],
    open: ["success", "pull-request"],
  };
  /** How far along, as a ring. The part done is an arc of its own, because Elyx draws no dashes. */
  const ring = (part) => {
    const angle = part * 2 * Math.PI;
    const arc = `M7 2A5 5 0 ${part > 0.5 ? "1" : "0"} 1 ${String(7 + 5 * Math.sin(angle))} ${String(7 - 5 * Math.cos(angle))}`;
    return h(
      "svg",
      { width: 14, height: 14, viewBox: "0 0 14 14", fill: "none", style: { flexShrink: 0 } },
      h("circle", { cx: 7, cy: 7, r: 5, stroke: "var(--nyte-stroke-secondary)", strokeWidth: 1.5 }),
      h("path", { d: arc, stroke: "var(--nyte-content-secondary)", strokeWidth: 1.5, strokeLinecap: "round" }),
    );
  };
  const glyph = (state, size = "sm") =>
    typeof state === "number" ? ring(state) : state === "busy" ? h("span", { style: { display: "inline-flex", width: 14, justifyContent: "center" } }, h(Spinner, { size: "xs" })) : toned(GLYPHS[state][0], h(Icon, { name: GLYPHS[state][1], size }), { width: 14, justifyContent: "center" });

  const mounted = [];
  /** Renders into a new box placed beside or inside `target`. */
  const mount = (target, where, element, style = { display: "contents" }) => {
    const host = document.createElement("div");
    host.dataset.sketch = "";
    Object.assign(host.style, style);
    target.insertAdjacentElement(where, host);
    const root = P.createRoot(host);
    P.flushSync(() => root.render(h(TooltipProvider, null, element)));
    mounted.push(root);
    return host;
  };

  const panel = () => document.querySelector("[data-slot=changes-panel]");
  const bar = () => panel().querySelector(":scope > div");
  const head = () => panel().querySelectorAll(":scope > div")[1];
  const file = (path) => [...panel().querySelectorAll("diffs-container")].find((one) => one.querySelector(`[aria-label$="${path}"]`) !== null);

  const settle = () => new Promise((done) => setTimeout(done, 400));
  /** Scrolls the diffs, and waits for the viewer to draw what is now in view. Notes go in after, or it would drop them. */
  const scrollTo = async (top) => {
    panel().querySelector("[data-changes-stack]").scrollTop = top;
    await settle();
  };

  let notes = 0;
  /** A row under a line of a file's diff, the way the diff viewer places its own comment box. `draw` gets the line's number. */
  const note = (path, text, draw) => {
    const host = file(path);
    const cells = [...host.shadowRoot.querySelectorAll("[data-content] [data-line]")].filter((one) => one.textContent.includes(text));
    const cell = cells.find((one) => one.dataset.lineType.includes("addition")) ?? cells[0];
    const number = host.shadowRoot.querySelector(`[data-gutter] [data-line-index="${cell.dataset.lineIndex}"]`);
    const name = `sketch-${String((notes += 1))}`;
    cell.insertAdjacentHTML("afterend", `<div data-line-annotation="${cell.dataset.lineIndex},0" contenteditable="false"><div data-annotation-content=""><slot name="${name}"></slot></div></div>`);
    number.insertAdjacentHTML("afterend", '<div data-gutter-buffer="annotation" data-buffer-size="1"></div>');
    const slotted = mount(host, "beforeend", draw(Number(cell.dataset.line)), {});
    slotted.slot = name;
    number.nextElementSibling.style.height = `${String(cell.nextElementSibling.offsetHeight)}px`;
    return slotted;
  };

  const label = (text, style = {}) => h("span", { style: { ...small, color: ink.tertiary, ...style } }, text);
  const row = (children, style = {}) => h("div", { style: { display: "flex", alignItems: "center", gap: unit(2), minHeight: 24, minWidth: 0, ...base, ...style } }, children);
  /** A branch drawn beside a child row, as a tree's elbow. */
  const elbow = h("span", { style: { width: 14, height: 24, flexShrink: 0, position: "relative" } }, h("span", { style: { position: "absolute", left: 6, top: 0, width: 7, height: 12, borderLeft: line, borderBottom: line, borderBottomLeftRadius: 4 } }));

  /** A bar of checks: one segment per state, sized by its count. */
  const checksBar = (parts) =>
    h(
      "span",
      { style: { display: "inline-flex", gap: 2, width: 56, height: 4 } },
      parts.map(([tone, count], key) => h("span", { key, className: P.props(P.intent[tone]).className, style: { flex: count, borderRadius: 2, backgroundColor: "var(--nyte-content-accent)" } })),
    );

  const group = (title, rows) => h("div", { style: { display: "flex", flexDirection: "column" } }, label(title, { paddingBlock: unit(1) }), rows);
  const item = (state, name, trailing, { child = false, dim = false, key } = {}) =>
    row([child ? elbow : null, glyph(state), h("span", { style: { color: dim ? ink.secondary : ink.primary, whiteSpace: "nowrap" } }, name), grow, trailing === undefined ? null : typeof trailing === "string" ? label(trailing) : trailing].map((one, index) => (one === null ? null : h(P.React.Fragment, { key: index }, one))), { key });

  const READINESS = {
    local: () => [
      group("Status", [item("branch", "Not pushed", h("span", { style: { ...small, ...mono, color: ink.secondary } }, "backoff"), { key: 0 })]),
      group("Review", [
        item(0.4, "You", "2 of 5 viewed", { key: 0 }),
        item("comments", "2 comments to send", undefined, { child: true, dim: true, key: 1 }),
        item("busy", "Codex", "Reviewing", { key: 2 }),
      ]),
      group("Changes", [item("done", "Tests", "Passed in this chat", { key: 0 })]),
    ],
    failing: () => [
      group("Status", [item("open", "Open", h("span", { style: { ...small, ...mono, color: ink.tertiary } }, "#482"), { key: 0 })]),
      group("Review", [
        item("done", "You", "5 of 5 viewed", { key: 0 }),
        item("comments", "Codex", "2 findings", { key: 1 }),
        item("failed", "Kwame Mensah", "Changes requested", { key: 2 }),
      ]),
      group("Changes", [
        item("done", "Tests", "Passed in this chat", { key: 0 }),
        item("failed", "Checks", checksBar([["danger", 3], ["success", 2]]), { key: 1 }),
        item("failed", "test (macos-latest)", undefined, { child: true, dim: true, key: 2 }),
        item("failed", "test (ubuntu-latest)", undefined, { child: true, dim: true, key: 3 }),
        item("failed", "typecheck", h(Button, { size: "sm", variant: "outline" }, "Ask Agent to Fix 3"), { child: true, dim: true, key: 4 }),
        item("done", "Branch", "Up to date", { key: 5 }),
      ]),
    ],
    ready: () => [
      group("Status", [item("open", "Open", h(P.React.Fragment, null, label("Ready to merge"), h("span", { style: { ...small, ...mono, color: ink.tertiary } }, "#482")), { key: 0 })]),
      group("Review", [item("done", "You", "5 of 5 viewed", { key: 0 }), item("quiet", "Codex", "No findings left", { key: 1 }), item("done", "Kwame Mensah", "Approved", { key: 2 })]),
      group("Changes", [item("done", "Tests", "Passed in this chat", { key: 0 }), item("done", "Checks", checksBar([["success", 5]]), { key: 1 }), item("done", "Branch", "Up to date", { key: 2 })]),
    ],
  };

  const list = (state) => h("div", { style: { display: "flex", flexDirection: "column", gap: unit(2) } }, READINESS[state]().map((one, key) => h(P.React.Fragment, { key }, one)));

  /** A note in the diff, shaped as the app's comment box is. */
  const card = ({ mark, who, place, words, actions, under, tone }) =>
    h(
      "div",
      { style: { padding: `${unit(1.5)} ${unit(4)} ${unit(2)} ${unit(2)}`, fontFamily: "var(--nyte-font-family-sans)", whiteSpace: "normal" } },
      h(
        "div",
        {
          className: tone === undefined ? undefined : P.props(P.intent[tone]).className,
          style: { display: "flex", flexDirection: "column", gap: unit(1), maxWidth: 480, padding: `${unit(2)} ${unit(3)}`, borderRadius: "var(--nyte-shape-card)", backgroundColor: "var(--nyte-bg-elevated)", boxShadow: "0 0 0 var(--nyte-hairline-width) var(--nyte-stroke-secondary)", ...base, color: ink.primary },
        },
        h("div", { style: { display: "flex", alignItems: "center", gap: unit(1.5), minHeight: 20 } }, mark, h("span", { style: { ...small, ...medium } }, who), label(place), grow, actions),
        h("div", { style: { whiteSpace: "pre-line" } }, words),
        under,
      ),
    );
  const iconButton = (icon, name) => h(Button, { key: name, size: "xs", iconOnly: true, icon, "aria-label": name });
  const on = (line) => `on line ${String(line)}`;
  const OWN = [h(P.React.Fragment, { key: 0 }, label("Not sent")), iconButton("pencil", "Edit comment"), iconButton("x", "Remove comment")];
  const reply = (who, words) => h("div", { style: { display: "flex", flexDirection: "column", gap: unit(0.5), paddingBlockStart: unit(1.5), marginBlockStart: unit(1), borderTop: line } }, h("span", { style: { ...small, ...medium } }, who), h("span", { style: { color: ink.secondary, whiteSpace: "pre-line" } }, words));
  const FIRST = "Clear the timer in close too, or a closed socket dials again.";
  const SECOND = "Reset the backoff only after the socket opens.";
  const pin = (actions = OWN, under = []) => {
    note("connect/socket.ts", "timer = setTimeout", (line) => card({ who: "You", place: on(line), words: FIRST, actions, under: under[0] }));
    note("connect/socket.ts", "backoff.reset()", (line) => card({ who: "You", place: on(line), words: SECOND, actions, under: under[1] }));
  };
  /** Puts a control at the end of the toolbar, before its menu. */
  const inBar = (element) => mount(bar().querySelector("[aria-label='More changes options']"), "beforebegin", element);
  /** Rewrites the scope button's words. */
  const scope = (name, files) => {
    const [title, count] = bar().querySelectorAll("button > span > span:not(:has(*))");
    title.textContent = name;
    count.textContent = files;
  };
  const strip = (children, style = {}) => h("div", { style: { display: "flex", alignItems: "center", gap: unit(2), minHeight: 36, paddingInline: unit(3), borderBottom: line, ...base, color: ink.secondary, ...style } }, children);
  const keys = (pairs) => pairs.map(([key, name]) => h("span", { key: name, style: { display: "inline-flex", alignItems: "center", gap: unit(1), ...small, color: ink.tertiary } }, h(Kbd, { keys: [key], size: "sm" }), name));

  window.sketch = {
    /** The head as a list of what stands between this change and a merge. It takes the place of the branch row. */
    readinessHead: ({ state }) => {
      const first = head().firstElementChild;
      mount(first, "beforebegin", list(state));
      first.remove();
    },

    /** The same list in a column beside the diff, where the file tree is. */
    readinessSide: ({ state }) => {
      const body = panel().querySelectorAll(":scope > div")[2];
      body.style.display = "flex";
      mount(body, "beforeend", h("div", { style: { width: 220, flexShrink: 0, borderLeft: line, padding: unit(3), overflow: "hidden" } }, list(state)), { display: "flex" });
    },

    /** One row that says how far a local review is. */
    readinessRow: () => {
      const first = head().firstElementChild;
      mount(
        first,
        "afterend",
        row([
          h(P.React.Fragment, { key: 0 }, glyph(0.4)),
          h("span", { key: 1, style: { color: ink.primary } }, "2 of 5 viewed"),
          h("span", { key: 2, style: { color: ink.tertiary } }, "·"),
          h("span", { key: 3, style: { color: ink.secondary } }, "2 comments to send"),
          h("span", { key: 4, style: { color: ink.tertiary } }, "·"),
          h("span", { key: 5, style: { color: ink.secondary, display: "inline-flex", gap: unit(1), alignItems: "center" } }, h(Spinner, { size: "xs" }), "Codex reviewing"),
        ]),
      );
    },

    /** Starts a reviewer on what the panel shows. */
    reviewButton: () => inBar(h(Button, { size: "sm", variant: "outline", icon: "eye" }, "Review")),

    /** Comments stay where they were written until they are sent. */
    pinned: async ({ top = 0 } = {}) => {
      await scrollTo(top);
      pin();
    },

    /** The panel sends them: a second send beside the composer's. */
    sendFromPanel: async () => {
      await scrollTo(300);
      pin();
      inBar(h(Button, { size: "sm", variant: "solid", tone: "primary" }, "Send 2 Comments"));
    },

    /** After the agent's turn. A comment keeps the agent's answer under it, and you close it. */
    answered: async () => {
      await scrollTo(300);
      const done = [h(P.React.Fragment, { key: 0 }, label("Sent 4m ago")), h(Button, { key: 1, size: "xs" }, "Resolve")];
      pin(done, [reply("Claude", "Done. close() clears the timer before it closes the socket."), reply("Claude", "Left as is: wake() runs before open, so the next wait would still be long.")]);
    },

    /** The agent changed files you had reviewed. The panel offers the difference and does not move on its own. */
    sinceBanner: () => {
      mount(
        head(),
        "beforebegin",
        strip([
          h(P.React.Fragment, { key: 0 }, glyph("comments")),
          h("span", { key: 1, style: { color: ink.primary } }, "Claude changed 2 files since your review"),
          h(P.React.Fragment, { key: 2 }, grow),
          h(Button, { key: 3, size: "sm", variant: "outline" }, "Show Changes Since Review"),
          iconButton("x", "Dismiss"),
        ]),
      );
    },

    /** The scope after taking the banner: only what changed since the review was sent. */
    sinceScope: async () => {
      scope("Since your review", "2 files");
      head().remove();
      mount(panel().querySelectorAll(":scope > div")[1], "beforebegin", strip([h("span", { key: 0 }, "2 of 2 comments answered"), h(P.React.Fragment, { key: 1 }, grow), h(Button, { key: 2, size: "sm" }, "Back to Uncommitted")]));
      await scrollTo(300);
      note("connect/socket.ts", "timer = setTimeout", (line) => card({ who: "You", place: on(line), words: FIRST, actions: [h(P.React.Fragment, { key: 0 }, label("Sent 4m ago")), h(Button, { key: 1, size: "xs" }, "Resolve")], under: reply("Claude", "Done. close() clears the timer before it closes the socket.") }));
    },

    /** Progress in the toolbar, and the keys that move through the files. */
    queue: () => {
      inBar(h("span", { style: { display: "inline-flex", alignItems: "center", gap: unit(1.5), paddingInline: unit(2), ...small, color: ink.secondary } }, glyph(0.4), "2 of 5 viewed"));
      mount(panel(), "beforeend", strip([...keys([["J", "Next file"], ["K", "Previous"], ["N", "Next change"], ["V", "Viewed"], ["C", "Comment"]])], { borderBottom: "none", borderTop: line, gap: unit(4), minHeight: 32 }));
    },

    /** Files nobody wrote by hand are folded into one row at the end. */
    folded: () => {
      const last = [...panel().querySelectorAll("diffs-container")].at(-1);
      mount(
        last,
        "afterend",
        strip(
          [
            h(Icon, { key: 0, name: "chevron-right", size: "2xs" }),
            h("span", { key: 1, style: { color: ink.primary } }, "2 generated files"),
            h("span", { key: 2, style: { ...small, ...mono, color: ink.tertiary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 } }, "pnpm-lock.yaml, sdk/api.gen.ts"),
            h(P.React.Fragment, { key: 3 }, grow),
            h(ChangeStats, { key: 4, added: 412, removed: 38 }),
            h(Checkbox, { key: 5, "aria-label": "Viewed generated files" }),
          ],
          { minHeight: 40, borderBottom: "none", borderTop: line },
        ),
      );
      inBar(h("span", { style: { display: "inline-flex", alignItems: "center", gap: unit(1.5), paddingInline: unit(2), ...small, color: ink.secondary } }, glyph(0.28), "2 of 7 viewed"));
    },

    /** Each edit waits for a decision. */
    hunks: async () => {
      inBar(h("span", { style: { display: "inline-flex", alignItems: "center", gap: unit(1.5), paddingInline: unit(1) } }, label("3 edits to decide"), h(Button, { size: "sm" }, "Undo All"), h(Button, { size: "sm", variant: "outline" }, "Keep All")));
      await scrollTo(120);
      const decide = (words) => h("div", { style: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: unit(1.5), padding: `${unit(1)} ${unit(3)}`, fontFamily: "var(--nyte-font-family-sans)", ...small, color: ink.tertiary } }, words, h(Button, { size: "xs" }, "Undo"), h(Button, { size: "xs", variant: "outline" }, "Keep"));
      note("connect/socket.ts", "const backoff = createBackoff()", () => decide("Edit 1 of 3"));
      note("connect/socket.ts", "timer = setTimeout", () => decide("Edit 2 of 3"));
    },

    /** The agent that wrote the change orders it into chapters, each with a line on why. */
    chapters: () => {
      mount(
        panel().querySelectorAll(":scope > div")[2],
        "beforebegin",
        h(
          "div",
          { style: { display: "flex", flexDirection: "column", gap: unit(1), padding: `${unit(3)} ${unit(3)}`, borderBottom: line, ...base } },
          h("div", { style: { display: "flex", alignItems: "center", gap: unit(2) } }, label("1 of 3"), h("span", { style: { ...medium, color: ink.primary } }, "The wait doubles"), grow, iconButton("arrow-up", "Previous chapter"), iconButton("arrow-down", "Next chapter")),
          h("span", { style: { color: ink.secondary, whiteSpace: "pre-line" } }, "backoff.ts holds the timing. socket.ts asks it how long to wait before each dial, and wake() starts it over."),
          h("div", { style: { display: "flex", gap: unit(3), ...small, color: ink.tertiary } }, "Then: 2 Tests cover the reset · 3 The guide says so"),
        ),
      );
      inBar(h(Button, { size: "sm", icon: "list" }, "File Order"));
    },

    /** A second agent reads the change. What it finds sits in the diff as a comment does. */
    findings: async () => {
      inBar(h("span", { style: { display: "inline-flex", alignItems: "center", gap: unit(1.5), paddingInline: unit(2), ...small, color: ink.secondary } }, glyph("comments"), "Codex found 2"));
      await scrollTo(300);
      const actions = [h(Button, { key: 0, size: "xs" }, "Dismiss"), h(Button, { key: 1, size: "xs", variant: "outline" }, "Ask Claude to Fix")];
      note("connect/socket.ts", "timer = setTimeout", (line) =>
        card({ mark: toned("warning", h(Icon, { name: "warning", size: "sm" })), who: "Codex", place: `${on(line)} · Bug`, words: "close() leaves this timer running, so a socket closed on purpose opens again after the wait.", actions }),
      );
      note("connect/socket.ts", "backoff.reset()", (line) =>
        card({ mark: toned(undefined, h(Icon, { name: "lightbulb", size: "sm" })), who: "Codex", place: `${on(line)} · Suggestion`, words: "wake() can run twice in a row. The second reset is harmless, but the second open() is not awaited.", actions }),
      );
    },
  };
})();
