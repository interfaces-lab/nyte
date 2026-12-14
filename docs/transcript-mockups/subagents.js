// Area: subagents. How delegate calls, their child chats, reports, the Agents tray and agent
// links read in the transcript, drawn as Legacy (8bfed515f1^ apps/app), Now (apps/desktop) and
// Proposed. The research and every file:line behind it is in notes/subagents.md.

(() => {
  const { esc, icon } = Mock;
  const AREA = "Subagents";
  const MODEL = "Claude Sonnet 4.5";

  // ───────── Styles ─────────
  // Colours not in kit.css are the app's own ramps, through light-dark() so they follow the theme:
  // --sa-warn is intent.warning's content-secondary (yellow 110 / 50), --sa-blue-2 intent.primary's
  // content-secondary (blue 110 / 50), --sa-ink intent.primary's content-accent (blue 100 / 80≥0.74).
  Mock.style(`
    .bench { --sa-warn: light-dark(oklch(43% 0.0882 64.05), oklch(85.72% 0.1496 64.05));
      --sa-blue-2: light-dark(oklch(40.24% 0.0692 251.76), oklch(79.69% 0.0617 251.76));
      --sa-ink: light-dark(oklch(47.56% 0.0745 251.76), oklch(74% 0.1404 251.76)); }

    .sa-stack { display: flex; flex-direction: column; min-width: 0; }
    .sa-agents { display: flex; flex-direction: column; min-width: 0; }
    .sa-sum { display: flex; align-items: center; gap: 4px; min-height: var(--control-sm); white-space: nowrap; color: var(--content-secondary); }
    .sa-card { display: flex; align-items: flex-start; gap: 8px; width: 100%; min-width: 0; min-height: var(--control-sm);
      padding: 0; text-align: start; line-height: var(--lh-lg); border-radius: var(--r-indicator); color: inherit; }
    .sa-card.header { padding-block: 6px; }
    .sa-card.nested { padding: 2px 0 2px 12px; }
    button.sa-card { cursor: pointer; }
    button.sa-card:focus-visible, .sa-link:focus-visible, .sa-q-link:focus-visible { outline: 1px solid var(--focus); outline-offset: 0; }
    .sa-ind { display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 20px; height: var(--lh-lg); padding-inline-start: 2px; }
    .sa-text { display: flex; flex: 1 1 0; flex-direction: column; gap: 2px; min-width: 0; }
    .sa-titlerow { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .sa-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--content-primary); }
    .sa-model { flex-shrink: 2; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--content-secondary); }
    .sa-branch { display: inline-flex; align-items: center; gap: 3px; flex-shrink: 3; min-width: 0; color: var(--content-tertiary); white-space: nowrap; overflow: hidden; }
    .sa-status { display: flex; min-width: 0; color: var(--content-secondary); }
    .sa-status.warn { color: var(--sa-warn); }
    .sa-status .sa-static { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sa-reason { color: var(--content-tertiary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sa-nested { display: flex; flex-direction: column; margin-top: 10px; }
    .sa-text .flag, .sa-text .flag-good, .sa-titlerow .flag, .sa-titlerow .flag-good { display: flex; min-width: 0; width: fit-content; max-width: 100%; }
    .sa-text .annot { display: block; line-height: var(--lh-xs); }

    .sa-mark { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .sa-mark.spin-legacy { color: var(--sa-blue-2); }
    .sa-mark.spin-now { color: var(--accent-blue); }
    .sa-mark.spin-warn { color: var(--sa-warn); }
    .sa-mark.warn { color: var(--sa-warn); }
    .sa-mark.accent { color: var(--content-accent); }
    .sa-mark.danger { color: var(--danger); }
    .sa-mark.quiet { color: var(--content-tertiary); }
    .sa-mark.secondary { color: var(--content-secondary); }
    .sa-dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; flex-shrink: 0; background: var(--accent-blue); }
    .sa-dot.legacy { background: var(--sa-ink); }

    .sa-roll { display: inline-grid; grid-template-columns: minmax(0, 1fr); min-width: 0; max-width: 100%; overflow: clip; }
    .sa-roll.rolling { mask-image: linear-gradient(to bottom, transparent 0, #000 6px, #000 calc(100% - 6px), transparent 100%); }
    .sa-roll > span { grid-area: 1 / 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      animation-duration: var(--dur-slow); animation-timing-function: var(--ease-out-quint); animation-fill-mode: both; }
    .sa-roll > .in { animation-name: sa-roll-in; }
    .sa-roll > .out { animation-name: sa-roll-out; }
    @keyframes sa-roll-in { from { opacity: 0; transform: translateY(calc(100% + 1px)); } to { opacity: 1; transform: none; } }
    @keyframes sa-roll-out { from { transform: none; } to { transform: translateY(calc(-100% - 1px)); } }
    @media (prefers-reduced-motion: reduce) { .sa-roll > span { animation: none; } .sa-roll > .out { display: none; } }

    .sa-line { display: flex; align-items: center; gap: 4px; width: 100%; min-width: 0; min-height: var(--control-sm);
      white-space: nowrap; overflow: hidden; color: var(--content-secondary);
      --sa-action: var(--content-secondary); --sa-details: var(--content-tertiary); --sa-chev: 0; --sa-chev-color: var(--content-quaternary); }
    .sa-line.clickable { cursor: pointer; }
    .sa-line.clickable:hover { --sa-action: var(--content-primary); --sa-details: var(--content-secondary); --sa-chev: 1; --sa-chev-color: var(--content-tertiary); }
    .sa-line[data-open="true"] { --sa-chev: 1; --sa-chev-color: var(--content-tertiary); }
    .sa-line.dimmed { --sa-action: var(--content-tertiary); --sa-details: var(--content-tertiary); }
    .sa-act { flex-shrink: 0; color: var(--sa-action, var(--content-secondary)); transition: color var(--dur-fast) var(--ease-out); }
    .sa-act.danger { color: var(--danger); }
    .sa-det { display: flex; align-items: center; gap: 4px; min-width: 0; overflow: hidden; color: var(--sa-details); }
    .sa-link { display: inline-block; flex: 0 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      border-radius: var(--r-indicator); text-decoration: underline; text-decoration-color: transparent; color: inherit;
      transition: text-decoration-color var(--dur-fast) var(--ease-out); }
    .sa-link:hover, .sa-link:focus-visible { text-decoration-color: currentColor; transition-duration: 0s; }
    span.sa-link { cursor: default; }
    .sa-aicon { display: inline-flex; align-items: center; justify-content: center; width: 1em; height: 1em; vertical-align: -0.0714em; margin-inline-end: 0.2857em; }
    .sa-aicon svg { width: 1em; height: 1em; }
    .sa-out { flex-shrink: 0; color: var(--content-secondary); }
    .sa-out.danger { color: var(--danger); }
    .sa-out.warn { color: var(--sa-warn); }
    .sa-out.dim { color: var(--content-tertiary); }
    .sa-chev { display: inline-flex; align-items: center; align-self: stretch; flex-shrink: 0; color: var(--sa-chev-color); opacity: var(--sa-chev);
      transition: color var(--dur-fast), opacity var(--dur-fast); }
    .sa-chev svg { transition: transform var(--dur-fast); }
    .sa-line[data-open="true"] .sa-chev svg { transform: rotate(90deg); }
    .sa-output { max-height: 280px; padding-block: 2px; overflow-y: auto; color: var(--content-secondary); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
    .sa-output.mono { font-family: var(--font-mono); font-size: var(--fs-code); line-height: var(--lh-code); }
    .sa-quote { margin: 2px 0 4px; padding: 2px 0 2px 12px; box-shadow: inset 2px 0 0 var(--stroke-tertiary); color: var(--content-secondary); }
    .sa-wrapped { display: flex; flex-direction: column; gap: var(--row-gap); width: 100%; min-width: 0; }
    .sa-live { display: flex; align-items: center; min-height: var(--control-sm); color: var(--content-secondary); }
    .sa-live .hidden { visibility: hidden; }

    .sa-clamp { max-height: calc(var(--lh-prose) * 3.5 + 16px); overflow: hidden;
      mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent); }
    .sa-more { margin: 4px 0 0 2px; height: 20px; padding: 0 6px; border-radius: var(--r-indicator); font-size: var(--fs-sm); color: var(--content-secondary); }
    .sa-more:hover { background: var(--fill-tertiary); color: var(--content-primary); }

    .sa-pills { display: flex; flex-wrap: wrap; align-items: center; column-gap: 6px; row-gap: 8px; }
    .sa-pill { display: inline-flex; align-items: center; gap: 4px; height: var(--control-sm); padding: 0 10px; border-radius: 999px;
      background: var(--bg-base); box-shadow: inset 0 0 0 var(--hairline) var(--stroke-tertiary); color: var(--content-secondary); font-size: var(--fs-sm); }
    .sa-pill:hover { background: var(--fill-tertiary); }
    .sa-pill[aria-expanded="true"] { background: var(--fill-secondary); }
    .sa-pill .n { font-variant-numeric: tabular-nums; color: var(--content-primary); }
    .sa-pill .m { display: grid; place-items: center; width: 16px; height: 16px; margin-inline-start: -2px; }
    .sa-tray { width: 100%; animation: sa-tray-in var(--dur-normal) var(--ease-out-quint); }
    @keyframes sa-tray-in { from { transform: translateY(4px) scale(0.99); } to { transform: none; } }
    .sa-list { display: flex; flex-direction: column; gap: 1px; padding: 6px; max-height: 260px; overflow-y: auto; }
    .sa-sec { display: flex; align-items: center; gap: 6px; min-height: 28px; padding-inline: 6px 2px; color: var(--content-tertiary); font-size: var(--fs-sm); }
    .sa-sec.later { margin-top: 4px; }
    .sa-sec .c { font-variant-numeric: tabular-nums; }
    .sa-sec .a { margin-inline-start: auto; display: flex; }
    .sa-trow { display: flex; align-items: center; gap: 8px; min-height: 28px; padding-inline: 6px 2px; border-radius: var(--r-control); }
    .sa-trow:hover { background: var(--fill-tertiary); }
    .sa-trow .pick { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; height: 28px; text-align: start; }
    .sa-trow .lead { width: 16px; height: 16px; display: grid; place-items: center; flex-shrink: 0; }
    .sa-trow .lbl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--content-primary); }
    .sa-trow .lbl.ended { color: var(--content-secondary); }
    .sa-ghost { width: 24px; height: 24px; display: inline-grid; place-items: center; border-radius: 6px; color: var(--content-secondary); flex-shrink: 0; }
    .sa-ghost:hover { background: var(--fill-tertiary); color: var(--content-primary); }
    .sa-btn { display: inline-flex; align-items: center; gap: 4px; height: var(--control-sm); padding: 0 8px; border-radius: 6px; font-size: var(--fs-sm); color: var(--content-secondary); white-space: nowrap; }
    .sa-btn:hover { background: var(--fill-tertiary); color: var(--content-primary); }
    .sa-btn.outline { box-shadow: inset 0 0 0 var(--hairline) var(--stroke-tertiary); }
    .sa-btn.danger, .sa-btn.danger:hover { background: var(--danger); color: var(--bg-base); }
    .sa-btn.strong, .sa-btn.strong:hover { background: var(--bg-interactive-strong); color: var(--content-on-strong); }
    .sa-detail-body { height: 300px; overflow-y: auto; border-top: var(--hairline) solid var(--stroke-quaternary); }
    .sa-detail-body .column { padding: 10px 14px 16px; }
    .sa-trayhead { display: flex; align-items: center; gap: 4px; min-height: var(--tray-head); padding: 0 6px; }
    .sa-trayhead .t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--content-primary); font-weight: var(--w-medium); padding-inline: 4px; }
    .sa-traycard { padding: 10px var(--tray-pad); color: var(--content-secondary); box-shadow: inset 0 var(--hairline) 0 var(--stroke-quaternary); }

    .sa-q { padding: 4px 4px 6px; }
    .sa-q-head { display: flex; align-items: center; min-height: 30px; padding: 0 8px; color: var(--content-secondary); font-size: var(--fs-sm); }
    .sa-q-head .spacer { flex: 1; }
    .sa-q-title { padding: 2px 8px 2px; font-weight: var(--w-semibold); color: var(--content-primary); }
    .sa-q-desc { padding: 2px 8px 8px; color: var(--content-secondary); font-size: var(--fs-sm); }
    .sa-q-link { color: var(--sa-ink); text-decoration: underline; text-decoration-color: transparent; border-radius: var(--r-indicator); }
    .sa-q-link:hover { text-decoration-color: currentColor; }
    .sa-q-choice { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; margin-top: 6px; padding: 0 10px; border-radius: var(--r-control);
      background: var(--bg-muted); box-shadow: inset 0 0 0 var(--hairline) var(--stroke-quaternary); text-align: start; color: var(--content-primary); }
    .sa-q-choice:hover { box-shadow: inset 0 0 0 var(--hairline) var(--stroke-tertiary); }
    .sa-q-choice .radio { width: 13px; height: 13px; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--content-secondary); flex-shrink: 0; }
    .sa-q-foot { display: flex; align-items: center; gap: 8px; padding: 8px 6px 0 6px; }
    .sa-q-foot .spacer { flex: 1; }

    .sa-cite { position: relative; color: var(--sa-ink); text-decoration: none; cursor: pointer; white-space: nowrap; }
    .sa-cite:hover { text-decoration: underline; }
    .sa-cite .lead { display: inline-flex; align-items: center; justify-content: center; width: 12px; height: 12px; margin-inline-end: 3px; vertical-align: -1px; }
    .sa-cite .lead svg { width: 12px; height: 12px; }
    .sa-hc { position: absolute; top: calc(100% + 6px); left: 0; z-index: 5; display: flex; flex-direction: column; gap: 6px; width: max-content;
      max-width: 280px; padding: 10px 12px; border-radius: var(--r-card); background: var(--popup);
      box-shadow: 0 0 0 var(--hairline) var(--stroke-tertiary), var(--shadow-lg); font-size: var(--fs-sm); line-height: var(--lh-sm);
      color: var(--content-primary); white-space: normal; visibility: hidden; opacity: 0; letter-spacing: 0; backdrop-filter: blur(24px);
      transition: opacity var(--dur-normal) var(--ease-out), visibility 0s var(--dur-normal); }
    .sa-cite:hover .sa-hc { visibility: visible; opacity: 1; transition: opacity var(--dur-normal) var(--ease-out) 400ms, visibility 0s 400ms; }
    .sa-hc.show { visibility: visible; opacity: 1; transition: none; }
    .sa-hc .ht { font-weight: var(--w-medium); }
    .sa-hc .hd { display: grid; grid-template-columns: 16px minmax(0, 1fr); align-items: center; column-gap: 8px; color: var(--content-secondary); }

    .tab.sa-preview .t { font-style: italic; }
    .sa-back { flex-shrink: 0; width: 28px; height: 28px; justify-content: center; padding: 0; }
    .win.compact .sa-back { margin-inline-start: 84px; }
    .sa-menu { position: absolute; z-index: 20; top: 36px; min-width: 232px; padding: 4px; border-radius: var(--r-card); background: var(--popup);
      box-shadow: 0 0 0 var(--hairline) var(--stroke-tertiary), var(--shadow-lg); font-size: var(--fs-base); backdrop-filter: blur(24px); }
    .sa-menu .mi { display: flex; align-items: center; gap: 8px; width: 100%; height: 28px; padding: 0 8px; border-radius: 6px; color: var(--content-primary); text-align: start; }
    .sa-menu .mi:hover { background: var(--fill-tertiary); }
    .sa-menu .mi .ic { color: var(--content-secondary); display: inline-flex; }
    .sa-menu .mi[aria-disabled="true"] { color: var(--content-disabled); cursor: default; background: none; }
    .sa-menu .mi[aria-disabled="true"] .ic { color: var(--content-disabled); }
    .sa-menu .mi.danger { color: var(--danger); }
    .sa-menu .mi .meta { margin-inline-start: auto; color: var(--content-tertiary); font-size: var(--fs-sm); }
    .sa-menu .tip { padding: 0 8px 4px 30px; color: var(--content-tertiary); font-size: var(--fs-xs); line-height: var(--lh-xs); }
    .sa-menu .sep { height: var(--hairline); background: var(--stroke-quaternary); margin: 4px 6px; }
    .sa-menu .annot { padding: 2px 8px 4px; }
  `);

  // ───────── Words and marks ─────────

  const WORDS = {
    legacy: {
      waiting: "Needs attention",
      retrying: "Retrying",
      working: "Working",
      background: "Working in the background",
      failed: "Failed",
      done: "Done",
      stopped: "Done",
    },
    now: {
      waiting: "Waiting for you",
      retrying: "Retrying",
      working: "Working",
      background: "Running in background",
      failed: "Failed",
      done: "Done",
      stopped: "Done",
    },
    proposed: {
      waiting: "Waiting for you",
      retrying: "Retrying",
      working: "Working",
      background: "Running in background",
      failed: "Failed",
      done: "Done",
      stopped: "Stopped",
    },
  };
  const words = (v, state) => WORDS[v][state];
  const ended = (state) => state === "done" || state === "failed" || state === "stopped";

  const firstLine = (text) => text.trim().split("\n")[0];
  // The server's titleFrom: the first line, cut to 60 runes and "…" (server/chats/entries.go:321-327).
  const clip60 = (text) => {
    const runes = [...firstLine(text)];
    return runes.length > 60 ? `${runes.slice(0, 60).join("").trim()}…` : runes.join("");
  };

  // TaskMark (legacy components/task-mark.tsx, now shared/task-mark.tsx), plus the "stopped" glyph
  // the proposal borrows from the jobs tray's TaskGlyph.
  const taskMark = (state, unread, look) => {
    switch (state) {
      case "working":
        return `<span class="sa-mark spin-${look === "legacy" ? "legacy" : "now"}" role="img" aria-label="Working">${icon("loader", 16, "spin")}</span>`;
      case "retrying":
        return `<span class="sa-mark spin-warn" role="img" aria-label="Retrying">${icon("loader", 16, "spin")}</span>`;
      case "waiting":
        return `<span class="sa-mark ${look === "now" ? "accent" : "warn"}" role="img" aria-label="Waiting">${icon("bubble-question", 14)}</span>`;
      case "background":
        return `<span class="sa-mark secondary">${icon("layers", 14)}</span>`;
      case "failed":
        return `<span class="sa-mark danger" role="img" aria-label="Failed">${icon("warning", 14)}</span>`;
      case "stopped":
        if (look === "proposed")
          return `<span class="sa-mark quiet" role="img" aria-label="Stopped">${icon("circle-ban", 14)}</span>`;
        return unread ? `<span class="sa-dot ${look === "legacy" ? "legacy" : ""}"></span>` : "";
      default:
        return unread
          ? `<span class="sa-dot ${look === "legacy" ? "legacy" : ""}" role="img" aria-label="Unread"></span>`
          : "";
    }
  };

  // The tray's TaskGlyph: a mark while going, a quiet circle once ended.
  const taskGlyph = (state, unread, look) => {
    if (!ended(state) || (state === "done" && unread)) return taskMark(state, unread, look);
    if (state === "stopped" && look === "proposed")
      return `<span class="sa-mark quiet">${icon("circle-ban", 14)}</span>`;
    if (state === "failed") return `<span class="sa-mark danger">${icon("circle-x", 14)}</span>`;
    return `<span class="sa-mark quiet">${icon("circle-check", 14)}</span>`;
  };

  const groupMark = (states) => {
    if (states.includes("waiting")) return "waiting";
    if (states.some((s) => s === "working" || s === "retrying" || s === "background"))
      return "working";
    return states.includes("failed") ? "failed" : "done";
  };

  // Part-level flags: row.flags = [{ part, flag: "bad" | "good", text }].
  const part = (row, name, html, notes) => {
    const hit = (row.flags ?? []).find((f) => f.part === name);
    if (!hit) return html;
    if (hit.text)
      notes.push(
        `<span class="annot ${hit.flag === "good" ? "good" : ""}">${esc(hit.text)}</span>`,
      );
    if (!html) return "";
    return `<span class="${hit.flag === "good" ? "flag-good" : "flag"}">${html}</span>`;
  };
  const flag = (row, v, spec) => {
    const list = v === "now" ? spec.now : v === "proposed" ? spec.proposed : spec.legacy;
    if (!list) return row;
    row.flags = [
      ...(row.flags ?? []),
      ...list.map(([p, text]) => ({ part: p, flag: v === "proposed" ? "good" : "bad", text })),
    ];
    return row;
  };

  const agentLink = (label, child, cls = "sa-link") =>
    child
      ? `<button class="${cls}" data-action="sa-open" data-arg="${esc(child)}"><span class="sa-aicon">${icon("agent", 14)}</span>${esc(label)}</button>`
      : `<span class="${cls}"><span class="sa-aicon">${icon("agent", 14)}</span>${esc(label)}</span>`;

  const pulse = (text, on) => `<span class="${on ? "pulse" : ""}">${esc(text)}</span>`;

  // ───────── Row renderers ─────────

  // SubagentGroupView: a summary when there is more than one call, then a card per call.
  Mock.rows["sa-agents"] = (row, ctx) => {
    const cards = (row.cards ?? []).filter((c) => !c.hidden);
    let sum = "";
    if (cards.length > 1) {
      const n = cards.length;
      const going = cards.filter((c) => !ended(c.state)).length;
      const failed = cards.filter((c) => c.state === "failed").length;
      let title;
      let detail;
      if (row.summary) ({ title, detail } = row.summary);
      else if (going > 0) {
        title = `Running ${n} agents…`;
        detail = going === n ? undefined : `(${n - going} done)`;
      } else {
        title = `${n} agents done`;
        detail = failed === 0 ? undefined : `· ${failed} failed`;
      }
      const notes = [];
      const line = `<div class="sa-sum"><span class="sa-act ${going ? "pulse" : ""}">${esc(title)}</span>${detail ? `<span class="sa-out">${esc(detail)}</span>` : ""}</div>`;
      sum = part(row, "summary", line, notes) + notes.join("");
    }
    return `<div class="sa-agents">${sum}${Mock.renderRows(cards, ctx)}</div>`;
  };

  // SubagentCallView: one card, then the child's own children.
  Mock.rows["sa-card"] = (row, ctx) => {
    const look = row.look ?? ctx.variant;
    const notes = [];
    const animate = row.prev !== undefined && row.prev !== row.status;
    const status = row.roll
      ? `<span class="sa-roll ${animate ? "rolling" : ""}">${animate ? `<span class="out" aria-hidden="true">${pulse(row.prev, row.pulse)}</span>` : ""}<span class="${animate ? "in" : ""}">${pulse(row.status, row.pulse)}</span></span>`
      : `<span class="sa-static ${row.pulse ? "pulse" : ""}">${esc(row.status)}</span>`;
    const title = part(row, "title", `<span class="sa-title">${esc(row.title)}</span>`, notes);
    const model = part(
      row,
      "model",
      row.model ? `<span class="sa-model">${esc(row.model)}</span>` : "",
      notes,
    );
    const branch = row.branch
      ? part(
          row,
          "branch",
          `<span class="sa-branch">${icon("git-branch", 12)}${esc(row.branch)}</span>`,
          notes,
        )
      : "";
    const statusLine = part(
      row,
      "status",
      `<span class="sa-status ${row.state === "waiting" ? "warn" : ""}">${status}</span>`,
      notes,
    );
    const reason = row.reason
      ? part(row, "reason", `<span class="sa-reason">${esc(row.reason)}</span>`, notes)
      : "";
    const mark = part(row, "mark", taskMark(row.state, row.unread, look), notes);
    const inner = `<span class="sa-ind" aria-hidden="true">${mark}</span><span class="sa-text"><span class="sa-titlerow">${title}${model}${branch}</span>${statusLine}${reason}${notes.join("")}</span>`;
    const cls = `sa-card ${row.nestedRow ? "nested" : "header"}`;
    const head = row.child
      ? `<button class="${cls}" data-action="sa-open" data-arg="${esc(row.child)}" data-subagent-row="${esc(row.child)}">${inner}</button>`
      : `<div class="${cls}">${inner}</div>`;
    const nested = row.nested?.length
      ? `<div class="sa-nested">${Mock.renderRows(
          row.nested.map((n) => ({ ...n, type: "sa-card", nestedRow: true })),
          ctx,
        )}</div>`
      : "";
    return `<div class="sa-stack">${head}${nested}</div>`;
  };

  // SubagentLineView: "Messaged [agent] Composer queue · Failed ›" inside a step group.
  Mock.rows["sa-line"] = (row) => {
    const expandable = !!row.body;
    const cls = [
      "sa-line",
      expandable || row.child ? "clickable" : "",
      row.tone === "stopped" ? "dimmed" : "",
    ].join(" ");
    const verb = row.verb
      ? expandable
        ? `<button class="sa-act ${row.running ? "pulse" : ""}" tabindex="-1" aria-hidden="true" data-action="toggle" data-arg="${esc(row.id)}">${esc(row.verb)}</button>`
        : `<span class="sa-act ${row.running ? "pulse" : ""}">${esc(row.verb)}</span>`
      : "";
    const outcome = row.outcome
      ? `<span class="sa-out ${row.tone === "failure" ? "danger" : row.tone === "stopped" ? "dim" : ""}">· ${esc(row.outcome)}</span>`
      : "";
    const chev = expandable
      ? `<button class="sa-chev" aria-label="Show result" data-action="toggle" data-arg="${esc(row.id)}">${icon("chevron-right", 12)}</button>`
      : "";
    const noun = !row.verb && row.noun ? `<span class="sa-act">${esc(row.noun)}</span>` : "";
    const line = `<div class="${cls}" data-open="${!!row.open}">${verb}<span class="sa-det">${agentLink(row.label, row.child)}</span>${noun}${outcome}${chev}</div>`;
    if (!expandable) return line;
    return `<div class="sa-stack">${line}${row.open ? `<div class="sa-output ${row.mono ? "mono" : ""}" role="region" aria-label="Result">${esc(row.body)}</div>` : ""}</div>`;
  };

  // SubagentReportLine: a background child's report as one line. With body, the proposal can open it.
  Mock.rows["sa-report"] = (row) => {
    const verb = row.verb ?? (row.state === "failed" ? "Failed" : "Done");
    const chev = row.body
      ? `<button class="sa-chev" aria-label="Show report" data-action="toggle" data-arg="${esc(row.id)}">${icon("chevron-right", 12)}</button>`
      : "";
    const meta = row.meta ? `<span class="sa-out dim">· ${esc(row.meta)}</span>` : "";
    const held = row.held ? `<span class="sa-out warn">· Held until your next message</span>` : "";
    const line = `<div class="sa-line clickable" data-open="${!!row.open}"><span class="sa-act ${row.state === "failed" ? "danger" : ""}">${esc(verb)}</span><span class="sa-det">${agentLink(row.label, row.child)}</span>${meta}${held}${chev}</div>`;
    const body =
      row.body && row.open ? `<div class="sa-quote prose">${Mock.md(row.body)}</div>` : "";
    const html = `<div class="sa-stack">${line}${body}</div>`;
    return row.wrapped ? `<div class="sa-wrapped">${html}</div>` : html;
  };

  // Now: a report lands as a user turn (UserMessageView), sticky and clamped to 3.5 lines.
  Mock.rows["sa-bubble"] = (row) => {
    const bubble = `<div class="bubble ${row.pending ? "pending" : ""} ${row.open ? "" : "sa-clamp"}">${esc(row.text)}</div>`;
    if (row.pending) return `<div class="steered">${bubble}</div>`;
    const more = row.long
      ? `<button class="sa-more" data-action="toggle" data-arg="${esc(row.id)}">${row.open ? "Show Less" : "Show More"}</button>`
      : "";
    return `<div class="user-sticky ${row.stuck ? "stuck" : ""}"><div class="user-row">${bubble}${more}</div></div>`;
  };

  // The live row under a working turn: "Waiting on <agent>" or the hidden placeholder.
  Mock.rows["sa-live"] = (row) =>
    `<div class="sa-live">${row.text ? `<span class="pulse">${esc(row.text)}</span>` : `<span class="hidden">Planning next moves</span>`}</div>`;

  // The question card, as Paper draws it, with who asked.
  Mock.rows["sa-question"] = (row) => {
    const by = row.child
      ? `Asked by <button class="sa-q-link" data-action="sa-open" data-arg="${esc(row.child)}">${esc(row.by)}</button>`
      : "Asked by this chat";
    return `<div class="tray sa-q">
      <div class="sa-q-head"><span>Question</span><span class="spacer"></span><span class="sa-ghost" style="width:18px;height:18px">${icon("chevron-down", 12)}</span></div>
      <div class="sa-q-title">${esc(row.question)}</div>
      <div class="sa-q-desc">${by}</div>
      <div style="padding:0 2px">${row.choices.map((c, i) => `<button class="sa-q-choice" data-action="sa-answer" data-arg="${i}"><span class="radio"></span>${esc(c)}</button>`).join("")}</div>
      <div class="sa-q-foot"><button class="sa-btn">Dismiss</button><span class="spacer"></span><button class="sa-btn strong" data-action="sa-answer" data-arg="0">Submit</button></div>
    </div>`;
  };

  // A reply with agent links: parts are strings or { cite, label, state, card }.
  Mock.rows["sa-answer"] = (row, ctx) => {
    const look = ctx.variant;
    const html = row.parts
      .map((p) => {
        if (typeof p === "string") return Mock.inline(p);
        if (!row.links) return esc(p.label);
        const lead =
          p.state === "done" || !p.state ? icon("agent", 12) : taskMark(p.state, false, look);
        const card = p.card
          ? `<span class="sa-hc ${row.hover === p.cite ? "show" : ""}"><span class="ht">${esc(p.card.title)}</span>${p.card.place ? `<span class="hd" title="${esc(p.card.path ?? "")}">${icon(p.card.branch ? "git-branch" : "folder", 12)}<span>${esc(p.card.place)}</span></span>` : ""}${p.card.model ? `<span class="hd">${icon("model-anthropic", 12)}<span>${esc(p.card.model)}</span></span>` : ""}${p.card.annot ? `<span class="annot ${look === "proposed" ? "good" : ""}">${esc(p.card.annot)}</span>` : ""}</span>`
          : "";
        return `<a href="#" class="sa-cite" data-action="sa-open" data-arg="${esc(p.cite)}"><span class="lead">${lead}</span>${esc(p.label)}${card}</a>`;
      })
      .join("");
    return `<div class="prose"><p>${html}</p></div>`;
  };

  // The Agents pill and its tray (chat/trays/agents.tsx, task-list.tsx), above the composer.
  Mock.rows["sa-tray"] = (row, ctx) => {
    const look = ctx.variant;
    const agents = row.agents.filter((a) => !a.cleared);
    const states = agents.map((a) => a.state);
    const mark = groupMark(states);
    const pill =
      agents.length > 0 || row.view === "detail"
        ? `<button class="sa-pill" title="Agents" aria-expanded="${!!row.open}" aria-description="Agents, ${states.filter((s) => !ended(s)).length} active" data-action="sa-pill">${icon("agent", 14)}<span class="n">${agents.length}</span>${mark !== "done" ? `<span class="m">${taskGlyph(mark, false, look)}</span>` : ""}</button>`
        : "";
    let tray = "";
    if (row.open && row.view === "detail") {
      const agent = row.agents.find((a) => a.id === row.detail);
      const chat = ctx.state.chats[row.detail];
      const turns = (chat?.turns ?? [])
        .map((t) => `<div class="turn">${Mock.renderRows(t.rows, ctx)}</div>`)
        .join("");
      tray = `<div class="tray sa-tray" data-slot="tray">
        <div class="sa-trayhead">
          <button class="sa-ghost" aria-label="Back to agents" data-action="sa-tray-back">${icon("arrow-left", 14)}</button>
          <span class="t" title="${esc(agent?.title)}">${esc(agent?.title)}</span>
          ${agent?.live ? `<button class="sa-ghost" aria-label="Stop ${esc(agent.title)}" data-action="sa-stop" data-arg="${esc(agent.id)}">${icon("square", 14)}</button>` : ""}
          <button class="sa-ghost" aria-label="Open as full chat" title="Open as full chat" data-action="sa-tray-expand" data-arg="${esc(row.detail)}">${icon("expand", 14)}</button>
          <button class="sa-ghost" aria-label="Close agents" data-action="sa-pill">${icon("x", 14)}</button>
        </div>
        <div class="sa-detail-body"><div class="column">${turns}</div></div>
      </div>`;
    } else if (row.open) {
      const running = agents.filter((a) => !ended(a.state));
      const finished = agents.filter((a) => ended(a.state));
      const grouped = running.length >= 2 || finished.length >= 2;
      const stoppable = running.filter((a) => a.live);
      const trow = (a) => {
        const glyph = taskGlyph(a.state, row.unread && a.unread, look);
        const action = a.live
          ? `<button class="sa-ghost" aria-label="Stop ${esc(a.title)}" data-action="sa-stop" data-arg="${esc(a.id)}">${icon("square", 14)}</button>`
          : ended(a.state)
            ? `<button class="sa-ghost" aria-label="Clear ${esc(a.title)}" data-action="sa-clear" data-arg="${esc(a.id)}">${icon("eraser", 14)}</button>`
            : "";
        const html = `<div class="sa-trow"><button class="pick" aria-label="Open ${esc(a.title)}" title="${esc(a.title)}" data-action="sa-pick" data-arg="${esc(a.id)}"><span class="lead">${glyph}</span><span class="lbl ${ended(a.state) ? "ended" : ""}">${esc(a.title)}</span></button>${action}</div>`;
        if (!a.flag) return html;
        return `<div class="${a.flag === "good" ? "flag-good" : "flag"}">${html}${a.annot ? `<div class="annot ${a.flag === "good" ? "good" : ""}" style="padding:0 6px 2px">${esc(a.annot)}</div>` : ""}</div>`;
      };
      const head = (name, n, later, action) =>
        `<div class="sa-sec ${later ? "later" : ""}"><span>${name}</span><span class="c">${n}</span><span class="a">${action}</span></div>`;
      const stopAll =
        stoppable.length >= 2
          ? `<button class="sa-btn ${row.armed ? "danger" : ""}" title="${row.armed ? `Press again to stop ${stoppable.length} agents` : `Stop all ${stoppable.length} running agents`}" data-action="sa-stop-all">${row.armed ? `Stop ${stoppable.length}?` : "Stop All"}${icon("square", 14)}</button>`
          : "";
      const clearAll =
        finished.length >= 2
          ? `<button class="sa-btn outline" data-action="sa-clear-all">Clear All${icon("eraser", 14)}</button>`
          : "";
      const list = [
        grouped && running.length ? head("Running", running.length, false, stopAll) : "",
        ...running.map(trow),
        grouped && finished.length
          ? head("Finished", finished.length, running.length > 0, clearAll)
          : "",
        ...finished.map(trow),
      ].join("");
      tray = `<div class="tray sa-tray" data-slot="tray"><div class="sa-list">${list}</div>${row.stopFailed ? `<div class="sa-traycard" role="alert">Couldn’t stop the agent. Try again.</div>` : ""}</div>`;
    }
    return `<div class="sa-pills">${tray}${pill}</div>`;
  };

  // ───────── Window additions: the titlebar's back link, preview tabs and the tab menu ─────────
  // The kit's window has no titlebar back link and no preview tabs; this file adds them after each
  // render, for its own scenarios only.

  const menuHtml = (menu) =>
    `<div class="sa-menu" role="menu">${menu.items
      .map((it) => {
        if (it === "sep") return `<div class="sep"></div>`;
        const row = `<button class="mi ${it.danger ? "danger" : ""}" role="menuitem" aria-disabled="${!!it.disabled}" ${it.tip ? `title="${esc(it.tip)}"` : ""}><span class="ic">${icon(it.icon, 14)}</span>${esc(it.label)}${it.meta ? `<span class="meta">${esc(it.meta)}</span>` : ""}</button>`;
        const tip = it.tip && it.showTip ? `<div class="tip">${esc(it.tip)}</div>` : "";
        return it.flag
          ? `<div class="${it.flag === "good" ? "flag-good" : "flag"}">${row}${tip}${it.annot ? `<div class="annot ${it.flag === "good" ? "good" : ""}">${esc(it.annot)}</div>` : ""}</div>`
          : row + tip;
      })
      .join("")}</div>`;

  const decorate = () => {
    const sc = Mock.scenarios.find((s) => s.id === Mock.player.id);
    if (sc?.area !== AREA) return;
    document.querySelectorAll(".win[data-win]").forEach((win) => {
      const state = Mock.player.states[win.dataset.win];
      if (!state) return;
      const tabsEl = win.querySelector(".tabs");
      tabsEl.querySelectorAll(".tab").forEach((btn) => {
        if (state.tabs.find((t) => t.id === btn.dataset.arg)?.preview)
          btn.classList.add("sa-preview");
      });
      const chat = state.chats[state.active];
      if (chat?.parent && !tabsEl.querySelector(".sa-back")) {
        const back = document.createElement("button");
        back.className = "btn sa-back";
        back.dataset.action = "open-chat";
        back.dataset.arg = chat.parent;
        back.setAttribute("aria-label", "Back to parent chat");
        back.title = "Back to parent chat";
        back.innerHTML = icon("arrow-left", 14);
        tabsEl.prepend(back);
      }
      if (state.saMenu && !win.querySelector(".sa-menu")) {
        const tab = tabsEl.querySelector(`.tab[data-arg="${state.saMenu.tab}"]`);
        const holder = document.createElement("div");
        holder.innerHTML = menuHtml(state.saMenu);
        const menu = holder.firstElementChild;
        win.append(menu);
        menu.style.left = `${Math.max(8, Math.min((tab?.offsetLeft ?? 280) + 24, win.clientWidth - menu.offsetWidth - 8))}px`;
      }
    });
  };
  new MutationObserver(decorate).observe(document.getElementById("bench"), { childList: true });

  // ───────── Shared state helpers ─────────

  const base = (h, title) => {
    const s = h.baseState({ title });
    s.tabs = [{ id: "main", preview: true }];
    s.sidebar[0].meta = "now";
    return s;
  };

  // A child chat the parent's card opens: its task as the first message, then its work.
  const child = (s, cid, title, task, rows = [], extra = {}) => {
    s.chats[cid] = {
      title,
      parent: "main",
      turns: [
        {
          id: `${cid}-t1`,
          rows: [
            { id: `${cid}-u`, type: "user", text: task },
            ...rows.map((r, i) => ({ id: `${cid}-r${i}`, ...r })),
          ],
        },
      ],
      composer: { text: "", running: !!extra.running },
      ...extra,
    };
    return s.chats[cid];
  };

  // Opening a child: legacy and proposed keep the parent's tab and open the child as a preview tab
  // right after it, replacing any other preview; now opens a permanent tab after the active one.
  const openChild = (state, cid, v) => {
    if (!state.chats[cid]) return;
    delete state.saMenu;
    const tabs = state.tabs;
    const existing = tabs.find((t) => t.id === cid);
    if (existing) {
      if (v === "now") existing.preview = false;
      state.active = cid;
      return;
    }
    if (v === "now") {
      const at = tabs.findIndex((t) => t.id === state.active);
      tabs.splice(at + 1, 0, { id: cid });
    } else {
      const active = tabs.find((t) => t.id === state.active);
      if (active) active.preview = false;
      const old = tabs.findIndex((t) => t.preview);
      if (old >= 0) tabs.splice(old, 1);
      const at = tabs.findIndex((t) => t.id === state.active);
      tabs.splice(at + 1, 0, { id: cid, preview: true });
    }
    state.active = cid;
  };

  const common = {
    "sa-open"(state, cid, v) {
      openChild(state, cid, v);
    },
    "open-chat"(state, cid) {
      if (!state.chats[cid]) return;
      delete state.saMenu;
      state.active = cid;
      if (!state.tabs.some((t) => t.id === cid)) state.tabs.push({ id: cid });
    },
  };

  // Enter while the chat runs steers: the message waits at the end as a pending bubble.
  const steerOrSend = (state, text, chatId, h) => {
    if (!text) return;
    const chat = h.chat(state, chatId);
    if (chat.composer.running)
      h.push(state, { type: "user", text, steered: true, pending: true }, chatId);
    else {
      h.turn(
        state,
        [
          { type: "user", text },
          { type: "sa-live", text: "Planning next moves" },
        ],
        chatId,
      );
      chat.composer.running = true;
      chat.running = true;
    }
  };

  // One card for a variant. known: the child's row has arrived.
  const card = (v, o) => {
    const legacyLook = v !== "now";
    const row = {
      type: "sa-card",
      id: o.id,
      state: o.state,
      child: o.child,
      unread: o.unread,
      nested: o.nested,
      reason: o.reason,
      branch: o.branch,
    };
    row.title = v === "now" ? (o.known ? clip60(o.task) : firstLine(o.task)) : o.short;
    if (legacyLook && o.known) row.model = o.model ?? MODEL;
    if (o.state === "working") {
      row.pulse = true;
      if (!o.known) row.status = "Starting up";
      else if (v === "now") row.status = "Working";
      else {
        row.status = o.activity ?? "Working";
        row.prev = o.prev;
        row.roll = true;
      }
    } else {
      row.status = words(v, o.state);
      if (legacyLook && o.prev) {
        row.prev = o.prev;
        row.roll = true;
      }
    }
    if (v !== "proposed" && o.state === "stopped") row.state = "done";
    return row;
  };

  const tool = (verb, target, extra = {}) => ({
    type: "tool",
    verb,
    target,
    icon: extra.icon ?? "file",
    ...extra,
  });
  const worked = (time) => ({ type: "group", verb: `Worked for ${time}`, headline: "" });
  const LABELS = {
    legacy: "8bfed515f1^ apps/app",
    now: "apps/desktop today",
    proposed: "fix: legacy look on the new server's data",
  };
  const stopParent = (s) => {
    s.chats.main.running = false;
    s.chats.main.composer.running = false;
  };

  // ═════════ SA1: a waited delegate, followed while it works ═════════

  const SA1_TASK =
    "Find how the legacy desktop client backed off WebSocket reconnects.\nLook in /tmp/nyte-legacy/apps/app/src/data/connection.ts and anything it imports.\nReport the delays, the jitter and where the timer resets, with file:line.";
  const SA1_REPORT =
    "Legacy backed off 0.5 s, 1 s, 2 s… capped at 30 s, with ±20% jitter (`connection.ts:88-104`). The timer reset only after a socket stayed open for 10 s (`connection.ts:131`); a socket that dropped sooner kept its delay.";
  const sa1Phases = [
    { known: false, state: "working" },
    { known: true, state: "working", activity: "Reading connection.ts", prev: "Starting up" },
    {
      known: true,
      state: "working",
      activity: 'Running rg -n "backoff|retry" apps/app/src/data',
      prev: "Reading connection.ts",
    },
    { known: true, state: "working", activity: "Writing a response", prev: "Thinking" },
    { known: true, state: "done", prev: "Writing a response" },
  ];
  const sa1Card = (v, phase) => {
    const p = sa1Phases[phase];
    const row = card(v, {
      id: "sa1-card",
      task: SA1_TASK,
      short: "Legacy reconnect backoff",
      child: p.known ? "sa1-c" : undefined,
      ...p,
    });
    if (phase === 0)
      flag(row, v, {
        now: [["title", "Title is the task's whole first line"]],
        proposed: [["title", "Short title from a new delegate title input"]],
      });
    if (phase === 1)
      flag(row, v, {
        now: [
          ["title", "Title jumps to the server's 60-char cut"],
          ["status", "No model, no activity: a static “Working”"],
        ],
        proposed: [
          ["model", ""],
          ["status", "Model from the row; activity from the child's work.last"],
        ],
      });
    if (phase === 2 || phase === 3)
      flag(row, v, {
        now: [["status", "Still “Working”: you can't follow it"]],
        proposed: [["status", "Rolls to the child's latest call"]],
      });
    return row;
  };

  Mock.scenario({
    id: "sa-waited",
    area: AREA,
    code: "SA1",
    title: "Waited delegate: follow it, then open it",
    blurb:
      "The parent delegates and waits. Legacy's card says what the agent is doing right now; the port's says “Working” until it's done. Click the card to open the agent's chat.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Fix WebSocket reconnect");
      s.sidebar = s.sidebar.filter((r) => r.id !== "s4");
      s.sidebar[0].status = "running";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa1-t1",
          rows: [
            {
              id: "sa1-u",
              type: "user",
              text: "Reconnects hammer the server after the Mac wakes. Add backoff with jitter; have an agent check how the legacy client did it first.",
            },
            {
              id: "sa1-g1",
              type: "group",
              verb: "Explored",
              headline: "3 files",
              items: [
                tool("Read", "reconnect.ts"),
                tool("Read", "connection-banner.tsx"),
                tool("Read", "use-feed.ts"),
              ],
            },
          ],
        },
      ];
      child(s, "sa1-c", v === "now" ? clip60(SA1_TASK) : "Legacy reconnect backoff", SA1_TASK, [
        {
          type: "group",
          verb: "Explored",
          headline: "4 files, ran 1 command",
          items: [
            tool("Read", "connection.ts"),
            tool("Read", "backoff.ts"),
            tool("Read", "watch-store.ts"),
            tool("Ran", 'rg -n "backoff|retry" apps/app/src/data', { code: true, icon: "console" }),
            tool("Read", "connection.test.ts"),
          ],
        },
        { type: "answer", md: SA1_REPORT },
        { type: "actions", time: "Just now" },
      ]);
      return s;
    },
    steps: [
      {
        title: "Delegate starts",
        do(s, v, h) {
          h.push(s, { id: "sa1-ag", type: "sa-agents", cards: [sa1Card(v, 0)] });
          h.push(s, { id: "sa1-live", type: "sa-live" });
        },
        notes: {
          all: "<p>A waited <code>delegate</code> (legacy <code>task</code>) is drawn as a card outside the step group, which it splits. The live row under it stays an invisible placeholder: the card already says what's going on.</p>",
          legacy:
            "<p>The card takes its name from the call's <code>title</code> argument (“A short name.”). Until the child exists it says <i>Starting up</i> and isn't clickable.</p>",
          now: "<p>There's no <code>title</code> input, so the card shows the first line of <code>task</code> unclipped, the whole sentence, until the child's row arrives.</p>",
          proposed:
            "<p>Add <code>title</code> to <code>delegateInput</code> and use it for both the chat title and the card. Without one, clip the task the way the server does (60 runes + “…”) so the title never jumps.</p>",
        },
      },
      {
        title: "Child chat appears",
        do(s, v, h) {
          h.find(s, "sa1-ag").cards = [sa1Card(v, 1)];
        },
        notes: {
          legacy:
            "<p>The card becomes a button that opens the child. Beside the title is the child's model (<code>SubagentModel</code>). The status line rolls from <i>Starting up</i> to what the child is doing (<code>useSessionActivity</code> on the child's chat store). TextRoll holds each text for at least 1.2 s and rolls in over 200 ms with ease-out-quint.</p>",
          now: "<p>The child's <code>ChatsRow</code> arrives from <code>chats.watch</code>, and the title jumps to the server's <code>titleFrom</code> cut. The status is <code>taskLabel(state)</code>, i.e. “Working”, pulsing. No model is shown.</p>",
          proposed:
            "<p>Same as legacy. The model comes from <code>ChatsRow.model</code>. The activity comes from the working child's <code>turns.watch</code>: <code>work.last</code> (“its latest call as a line”) plus the live thinking/text items.</p>",
        },
      },
      {
        title: "It keeps working",
        do(s, v, h) {
          h.find(s, "sa1-ag").cards = [sa1Card(v, 2)];
        },
        notes: {
          legacy:
            "<p>The running tool's verb and detail: <code>Running rg -n …</code>. Reading, editing and shell calls read like the transcript's own tool lines.</p>",
          now: "<p>Nothing changes for the 40 s the agent works. The only way to see it is to open its chat.</p>",
          proposed: "<p>Same as legacy.</p>",
        },
      },
      {
        title: "It thinks, then writes",
        do(s, v, h) {
          h.find(s, "sa1-ag").cards = [sa1Card(v, 3)];
        },
        notes: {
          legacy:
            "<p>Streaming thinking reads <i>Thinking</i> and streaming text reads <i>Writing a response</i>.</p>",
          now: "<p>Still “Working”.</p>",
          proposed: "<p>The same words, from <code>live.items</code> of kind thinking/text.</p>",
        },
      },
      {
        title: "Report lands, parent answers",
        do(s, v, h) {
          h.find(s, "sa1-ag").cards = [sa1Card(v, 4)];
          const t = h.lastTurn(s);
          t.rows = t.rows.filter((r) => r.id !== "sa1-live");
          t.rows.push(
            {
              id: "sa1-g2",
              type: "group",
              verb: "Edited",
              headline: "reconnect.ts, ran 1 command",
              items: [
                tool("Edited", "reconnect.ts", { add: 34, del: 9, icon: "pencil" }),
                tool("Ran", "pnpm --dir apps/desktop test reconnect", {
                  code: true,
                  icon: "console",
                }),
              ],
            },
            worked("1m 42s"),
            {
              id: "sa1-a",
              type: "answer",
              md: "Reconnect now backs off from 0.5 s to 30 s with ±20% jitter, as the legacy client did, and only resets once a socket has stayed open for 10 s.\n\n`reconnect.test.ts` covers the cap, the jitter bounds and the reset.",
            },
            { id: "sa1-act", type: "actions", time: "Just now" },
            {
              id: "sa1-f",
              type: "files",
              files: [
                { name: "reconnect.ts", add: 34, del: 9 },
                { name: "reconnect.test.ts", add: 41, del: 0 },
              ],
            },
          );
          stopParent(s);
          s.sidebar[0].status = undefined;
        },
        notes: {
          all: "<p>Done shows no mark (just the dot when unread) and says <i>Done</i>. “Worked for 1m 42s” includes the time spent waiting on the agent.</p>",
          legacy: "<p>The status rolls from the last activity to <i>Done</i>.</p>",
        },
      },
      {
        title: "Open the agent's chat",
        do(s, v) {
          openChild(s, "sa1-c", v);
        },
        notes: {
          all: "<p>Click the card (or Tab to it and press Enter). The titlebar's ← “Back to parent chat” returns to the parent.</p>",
          legacy:
            '<p><code>openChat(child, "next-to-parent")</code> keeps the parent\'s tab and opens the child as an <i>italic preview tab</i> right after it.</p>',
          now: '<p><code>openChat(child, "permanent")</code> opens a permanent tab. The parent tab stays a preview. Every agent you open leaves a tab behind (see SA10).</p>',
          proposed:
            "<p>Add a <code>next-to-parent</code> intent to <code>tab-ops.ts</code> that does what legacy did.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> the card no longer follows the agent. It shows a static “Working” instead of the child's current tool, thinking or writing, and TextRoll is gone.</li><li><b>Regression:</b> the model name beside the title is gone, though <code>ChatsRow.model</code> carries it.</li><li><b>Regression:</b> the title is the task's first line, shown whole and then clipped to 60 runes when the row lands. The <code>delegate</code> tool has no <code>title</code> input.</li><li>Opening a child makes a permanent tab, not a preview next to the parent.</li></ol>",
    refs: [
      "L: apps/app/src/chat/tools/subagent-call.tsx:189-258",
      "L: apps/app/src/data/sessions.ts:31-52",
      "L: apps/app/src/data/session-activity.ts:79-113",
      "L: apps/app/src/components/text-roll.tsx:8-102",
      "apps/desktop/src/renderer/chat/tools/subagent-call.tsx:223-286",
      "packages/sdk/src/view/work-to-messages.ts:195-210",
      "server/chats/delegate.go:37",
      "server/chats/entries.go:321-327",
      "server/broker/tools.go:21-26",
      "apps/desktop/src/renderer/app.tsx:323-326",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA2: parallel agents, one nested ═════════

  const SA2 = [
    {
      id: "sa2-a",
      short: "Main process startup",
      task: "Profile the Electron main process from launch to ready-to-show on this Mac, ten cold runs.",
      acts: ["Running node scripts/measure-startup.mjs --runs 10", "Reading main/index.ts"],
    },
    {
      id: "sa2-b",
      short: "Preload bundle size",
      task: "Measure what the preload script loads and how long it takes to evaluate, against 0.3.2.",
      acts: ["Reading preload.ts", "Running npx esbuild-visualizer dist/preload.js"],
    },
    {
      id: "sa2-c",
      short: "First renderer paint",
      task: "Measure time to the first renderer paint with --trace-startup and find the longest task before it.",
      acts: ["Thinking", "Running electron . --trace-startup=*"],
    },
  ];
  const SA2_NESTED =
    "Compare main-process startup with the 0.3.2 build and name the call that got slower.";
  const sa2Cards = (v, phase) => {
    const states = [
      ["working", "working", "working"],
      ["working", "working", "working"],
      ["working", "done", "working"],
      ["working", "done", "failed"],
      ["working", "done", "failed"],
      ["done", "done", "failed"],
    ][phase];
    return SA2.map((a, i) => {
      const st = states[i];
      const known = phase > 0;
      const row = card(v, {
        id: a.id,
        task: a.task,
        short: a.short,
        child: known ? `${a.id}-c` : undefined,
        known,
        state: st,
        activity: a.acts[phase >= 3 ? 1 : 0],
        prev: phase >= 3 ? a.acts[0] : "Starting up",
        unread: st === "done" && (i === 1 || phase === 5),
      });
      if (st !== "working") {
        delete row.prev;
        row.roll = false;
      }
      if (i === 0 && phase >= 4) {
        const n2 = card(v, {
          id: "sa2-n",
          task: SA2_NESTED,
          short: "Compare with 0.3.2",
          child: "sa2-n-c",
          known: true,
          state: phase === 5 ? "done" : "working",
          activity: "Running hyperfine 'open -W -a Nyte-0.3.2'",
          prev: "Starting up",
          unread: phase === 5,
        });
        if (phase === 5) {
          delete n2.prev;
          n2.roll = false;
        }
        if (phase === 4) flag(n2, v, { now: [["status", "Nested row, also just “Working”"]] });
        row.nested = [n2];
      }
      if (phase === 1 && i === 0)
        flag(row, v, {
          now: [["status", "Three agents, three identical “Working” lines"]],
          proposed: [["status", "Each says what it's doing"]],
        });
      if (st === "failed" && v === "proposed") row.reason = "Provider overloaded (529)";
      if (phase === 3 && i === 2)
        flag(row, v, { proposed: [["reason", "Why it failed, from ChatsRow.error"]] });
      return row;
    });
  };

  Mock.scenario({
    id: "sa-parallel",
    area: AREA,
    code: "SA2",
    title: "Three agents in parallel, one nested",
    blurb:
      "Three delegates in one response run together and share a summary line. One fails, one finishes unread, and one starts an agent of its own.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Benchmark Electron cold start");
      s.sidebar = s.sidebar.filter((r) => r.id !== "s6");
      s.sidebar[0].status = "running";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa2-t",
          rows: [
            {
              id: "sa2-u",
              type: "user",
              text: "Cold start got slower in 0.3.3. Profile it three ways in parallel: the main process, the preload, and the first renderer paint.",
            },
            {
              id: "sa2-th",
              type: "thinking",
              heading: "Splitting the profile",
              text: "Three independent measurements; each can run in its own chat.",
            },
          ],
        },
      ];
      for (const a of SA2)
        child(
          s,
          `${a.id}-c`,
          v === "now" ? clip60(a.task) : a.short,
          a.task,
          [
            {
              type: "group",
              verb: "Working",
              live: true,
              headline: a.acts[0],
              items: [tool("Read", "package.json")],
            },
          ],
          { running: true },
        );
      child(
        s,
        "sa2-n-c",
        v === "now" ? clip60(SA2_NESTED) : "Compare with 0.3.2",
        SA2_NESTED,
      ).parent = "sa2-a-c";
      return s;
    },
    steps: [
      {
        title: "Three delegates start",
        do(s, v, h) {
          h.push(s, { id: "sa2-ag", type: "sa-agents", cards: sa2Cards(v, 0) });
        },
        notes: {
          all: "<p>Consecutive <code>task</code>/<code>create</code> calls merge into one agents part. With more than one, a summary line leads: <i>Running 3 agents…</i>, pulsing while any is going.</p>",
          now: "<p>Each title is its task's whole first line until the rows land.</p>",
        },
      },
      {
        title: "All three working",
        do(s, v, h) {
          h.find(s, "sa2-ag").cards = sa2Cards(v, 1);
        },
        notes: {
          legacy:
            "<p>Each card watches its own child and rolls through its calls independently.</p>",
          now: "<p>Three identical pulsing “Working” lines. Nothing tells you which agent is stuck.</p>",
          proposed: "<p>Same as legacy, from each working child's <code>work.last</code>.</p>",
        },
      },
      {
        title: "One finishes",
        do(s, v, h) {
          h.find(s, "sa2-ag").cards = sa2Cards(v, 2);
        },
        notes: {
          all: "<p><i>Running 3 agents… (1 done)</i>. The finished card loses its spinner. Its unread dot stays until you open the agent.</p>",
          now: "<p>The dot is <code>buttonFill</code> here; legacy used intent.primary's content-accent, a little darker.</p>",
        },
      },
      {
        title: "One fails",
        do(s, v, h) {
          const r = h.find(s, "sa2-ag");
          r.cards = sa2Cards(v, 3);
          if (v === "proposed") {
            r.summary = { title: "Running 3 agents…", detail: "(1 done, 1 failed)" };
            r.flags = [{ part: "summary", flag: "good", text: "Counts failed apart from done" }];
          } else if (v === "now")
            r.flags = [{ part: "summary", flag: "bad", text: "A failed agent counts as done" }];
        },
        notes: {
          legacy:
            "<p>The failed card shows the red warning mark and <i>Failed</i>. The summary says <i>(2 done)</i>: failed counts as done while others go (<code>agentGroupSummary</code>). The card doesn't say why it failed.</p>",
          now: "<p>Same summary quirk, copied verbatim.</p>",
          proposed:
            "<p>Say <i>(1 done, 1 failed)</i>, and put the run's error (<code>ChatsRow.error</code>, at most 512 bytes) under the status, in tertiary.</p>",
        },
      },
      {
        title: "An agent starts its own",
        do(s, v, h) {
          const r = h.find(s, "sa2-ag");
          r.cards = sa2Cards(v, 4);
          r.flags = [];
        },
        notes: {
          all: "<p><i>Main process startup</i> delegates <i>Compare with 0.3.2</i>. Its row nests under the card: 10px below it, 12px indent, 2px vertical padding.</p>",
          legacy:
            "<p>Legacy offered the subagent tools only to top-level chats, so this never happened, but <code>SubagentNestedRows</code> drew it like this.</p>",
          now: "<p>Children inherit their parent's tools, so nested agents are real now. Every card calls <code>chats.list{parent: child}</code> to find its own children.</p>",
        },
      },
      {
        title: "All done",
        do(s, v, h) {
          const r = h.find(s, "sa2-ag");
          r.cards = sa2Cards(v, 5);
          r.summary = undefined;
          r.flags = [];
          stopParent(s);
          s.sidebar[0].status = undefined;
          h.push(s, worked("3m 08s"));
          h.push(s, {
            id: "sa2-ans",
            type: "answer",
            md: "Two of three profiles are in:\n\n- The preload now evaluates 1.4 MB of icon SVGs up front, +180 ms against 0.3.2.\n- The main process waits 240 ms on `autoUpdater.checkForUpdates()` before ready-to-show.\n\nThe paint agent failed on a provider error; ask and I'll rerun it.",
          });
          h.push(s, { id: "sa2-act", type: "actions", time: "Just now" });
        },
        notes: { all: "<p><i>3 agents done · 1 failed</i>. Click any card to open its chat.</p>" },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> no per-agent activity and no model (as in SA1). With three agents the summary is the only thing that changes.</li><li>Legacy and now both count a failed agent as “done” in the running summary. The proposal splits them.</li><li>A failed card never said why. <code>ChatsRow.error</code> and <code>failure</code> carry it now; the proposal shows it.</li><li>Perf: every card fetches <code>chats.list</code> for its own children (<code>SubagentNestedRows</code>).</li></ol>",
    refs: [
      "L: apps/app/src/chat/tools/subagent-call.tsx:260-364",
      "L: packages/plugin/src/client/presentation.ts:196-216 (1794a418d1^)",
      "apps/desktop/src/renderer/chat/tools/subagent-call.tsx:76-96",
      "apps/desktop/src/renderer/chat/tools/subagent-call.tsx:288-392",
      "packages/sdk/src/view/turn-parts.ts:28-85",
      "packages/sdk/src/react/use-child-rows.ts:10-51",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA3: an agent needs your answer ═════════

  const SA3_TASK =
    "Run oxlint with the strict preset over apps/desktop and list every rule we'd break, grouped by rule.";
  const SA3_Q = "Which oxlint preset should apps/desktop keep?";
  const SA3_CHOICES = [
    "Strict, and fix the 41 violations",
    "Strict, with no-direct-effect as a warning",
  ];
  const sa3Card = (v, phase) => {
    const st = ["working", "waiting", "working", "done"][phase];
    const acts = [
      "Running pnpm exec oxlint -c strict apps/desktop",
      "",
      "Editing .oxlintrc.json",
      "",
    ];
    const prevs = [
      "Starting up",
      "",
      "Running pnpm exec oxlint -c strict apps/desktop",
      "Editing .oxlintrc.json",
    ];
    const row = card(v, {
      id: "sa3-card",
      task: SA3_TASK,
      short: "Audit lint rules",
      child: "sa3-c",
      known: true,
      state: st,
      activity: acts[phase],
      prev: prevs[phase] || undefined,
    });
    if (st === "waiting") {
      row.prev = undefined;
      row.roll = false;
      flag(row, v, {
        now: [
          ["mark", ""],
          ["status", "Icon lost its amber; the question is only in the child"],
        ],
        proposed: [["mark", "Amber again: it needs you"]],
      });
    }
    return row;
  };
  const sa3Answer = (s, v, h) => {
    s.chats.main.composer.trays = (s.chats.main.composer.trays ?? []).filter(
      (r) => r.type !== "sa-question" && r.id !== "sa3-none",
    );
    h.find(s, "sa3-ag").cards = [sa3Card(v, 2)];
    s.sidebar[0] = { ...s.sidebar[0], status: "running", sub: undefined };
    s.bell = 0;
    const cq = s.chats["sa3-c"];
    cq.composer.trays = [];
    if (!cq.turns[0].rows.some((r) => r.id === "sa3-ca"))
      cq.turns[0].rows.push({
        id: "sa3-ca",
        type: "tool",
        verb: "Answered",
        target: SA3_CHOICES[1],
        icon: "bubble-question",
      });
  };

  Mock.scenario({
    id: "sa-waiting",
    area: AREA,
    code: "SA3",
    title: "An agent needs your answer",
    blurb:
      "A waited agent asks a question. Legacy put it in the parent, said who asked, and marked the parent as waiting. Now the question only appears inside the child's chat.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Tighten lint config");
      s.sidebar = s.sidebar.filter((r) => r.id !== "s3");
      s.sidebar[0].status = "running";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa3-t",
          rows: [
            {
              id: "sa3-u",
              type: "user",
              text: "Make oxlint strict across apps/desktop, and have an agent audit which rules we'd break first.",
            },
            {
              id: "sa3-g",
              type: "group",
              verb: "Explored",
              headline: ".oxlintrc.json, package.json",
              items: [tool("Read", ".oxlintrc.json"), tool("Read", "package.json")],
            },
          ],
        },
      ];
      child(
        s,
        "sa3-c",
        v === "now" ? clip60(SA3_TASK) : "Audit lint rules",
        SA3_TASK,
        [
          {
            type: "group",
            verb: "Ran",
            headline: "pnpm exec oxlint -c strict apps/desktop",
            items: [
              tool("Ran", "pnpm exec oxlint -c strict apps/desktop", {
                code: true,
                icon: "console",
              }),
            ],
          },
          {
            type: "answer",
            md: "41 violations across 9 rules; 23 of them are `nyte-code/no-direct-effect`. Before I change the preset:",
          },
        ],
        { running: true },
      );
      return s;
    },
    steps: [
      {
        title: "Agent working",
        do(s, v, h) {
          h.push(s, { id: "sa3-ag", type: "sa-agents", cards: [sa3Card(v, 0)] });
          h.push(s, { id: "sa3-live", type: "sa-live" });
        },
        notes: { all: "<p>A single waited agent. The parent's sidebar row shows a spinner.</p>" },
      },
      {
        title: "Agent asks",
        do(s, v, h) {
          h.find(s, "sa3-ag").cards = [sa3Card(v, 1)];
          s.chats["sa3-c"].composer.trays = [
            { id: "sa3-cq", type: "sa-question", question: SA3_Q, choices: SA3_CHOICES },
          ];
          if (v === "now")
            s.chats.main.composer.trays = [
              {
                id: "sa3-none",
                type: "raw",
                html: "",
                flag: "bad",
                annot:
                  "No question here: the parent shows only its own asks, and its sidebar row keeps the spinner",
              },
            ];
          else {
            s.sidebar[0] = {
              ...s.sidebar[0],
              status: "question",
              sub:
                v === "legacy"
                  ? "Needs attention in the background"
                  : "Waiting for you in the background",
            };
            s.chats.main.composer.trays = [
              {
                id: "sa3-q",
                type: "sa-question",
                question: SA3_Q,
                choices: SA3_CHOICES,
                by: "Audit lint rules",
                child: "sa3-c",
                ...(v === "proposed"
                  ? {
                      flag: "good",
                      annot: "openAsks(records, chat, children) already exists in the sdk",
                    }
                  : {}),
              },
            ];
          }
          s.bell = 1;
        },
        notes: {
          all: "<p>Try it: pick a choice (in Now, click the card first).</p>",
          legacy:
            "<p>The card's mark turns amber (bubble-question) and the status reads <i>Needs attention</i> in amber. The question shows in the <b>parent's</b> tray with “Asked by <u>Audit lint rules</u>”; the link opens the child. The sidebar row shows the waiting mark and <i>Needs attention in the background</i> (<code>attentionMark</code>: a run waiting on a subagent that waits on you waits too).</p>",
          now: "<p>The status reads <i>Waiting for you</i> in amber, but the icon is gray (<code>contentAccent</code>, no intent.warning). The parent's cards only take records whose <code>chat</code> is the parent, so <b>the question isn't here</b>. The sidebar row keeps its spinner. Click the card to find the question.</p>",
          proposed:
            "<p>Build the parent's asks with <code>openAsks(records, chatId, childIds)</code> and show “Asked by &lt;child&gt;”. In <code>rowMark</code>, a working run whose <code>run.waiting.on</code> is a subagent that's blocked reads as waiting.</p>",
        },
      },
      {
        title: "Answer it",
        do(s, v, h) {
          if (v === "now") openChild(s, "sa3-c", v);
          else sa3Answer(s, v, h);
        },
        notes: {
          legacy: "<p>Answered from the parent; the card rolls back to working.</p>",
          now: "<p>You open the child (a new permanent tab) to answer; its card says “Asked by this chat”. Pick a choice.</p>",
          proposed: "<p>As legacy.</p>",
        },
      },
      {
        title: "Agent finishes",
        do(s, v, h) {
          if (v === "now") {
            sa3Answer(s, v, h);
            s.active = "main";
          }
          h.find(s, "sa3-ag").cards = [sa3Card(v, 3)];
          const t = h.lastTurn(s);
          t.rows = t.rows.filter((r) => r.id !== "sa3-live");
          t.rows.push(
            {
              id: "sa3-g2",
              type: "group",
              verb: "Edited",
              headline: ".oxlintrc.json",
              items: [tool("Edited", ".oxlintrc.json", { add: 6, del: 2, icon: "pencil" })],
            },
            worked("2m 51s"),
            {
              id: "sa3-a",
              type: "answer",
              md: "apps/desktop now uses the strict preset, with `nyte-code/no-direct-effect` as a warning, as you chose. The other 18 violations are fixed; `pnpm check` is clean.",
            },
            { id: "sa3-act", type: "actions", time: "Just now" },
          );
          stopParent(s);
          s.sidebar[0] = { ...s.sidebar[0], status: undefined, sub: undefined };
        },
        notes: { all: "<p>Done. The parent picks up the agent's report and finishes.</p>" },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> a subagent's question, approval or secret isn't shown in the parent, even though the parent's run is blocked on it.</li><li><b>Regression:</b> the parent's sidebar row shows a spinner instead of the waiting mark and ask line.</li><li>The waiting icon lost its amber in <code>shared/task-mark.tsx</code>; the status text kept it.</li><li>Copy changed from “Needs attention” to “Waiting for you”. The proposal keeps the new copy (check it against Paper).</li></ol>",
    refs: [
      "L: apps/app/src/chat/trays/asks.ts:13-41",
      "L: apps/app/src/chat/trays/questions.tsx:146-165",
      "L: packages/plugin/src/client/presentation.ts:449-457 (1794a418d1^)",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:313-320,372-375",
      "apps/desktop/src/renderer/chat/question-card.tsx:135",
      "packages/sdk/src/view/open-asks.ts:19-37",
      "packages/sdk/src/view/row-mark.ts:45-53",
      "apps/desktop/src/renderer/shared/task-mark.tsx:24-43",
    ],
    actions: {
      ...common,
      "sa-answer"(s, arg, v, h) {
        sa3Answer(s, v, h);
      },
    },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA4: background agent in a worktree; its report arrives later ═════════

  const SA4_TASK =
    "Prototype a trigram index for chat search in this copy of the repo.\nKeep it behind NYTE_SEARCH_INDEX=1, measure it on the 12k-chat fixture, and report the speedup, the memory cost and the tests.";
  const SA4_REPORT =
    "Built a trigram index in `server/store/search_index.go` behind `NYTE_SEARCH_INDEX=1`. Search over 12k chats drops from 380 ms to 9 ms; the index adds 6 MB and 40 ms to startup.\n\nTests: `go test ./server/store -run Trigram` (7 passed). The changes are still in the copy at `~/.nyte/worktrees/0198c2e4/nyte`.";
  const SA4_REPORT_TEXT = SA4_REPORT.replaceAll("`", "");
  const sa4Card = (v, phase) => {
    const st = ["working", "working", "working", "done"][phase];
    const acts = ["", "Editing search_index.go", "Running go test ./server/store -run Trigram", ""];
    const prevs = [
      "",
      "Starting up",
      "Editing search_index.go",
      "Running go test ./server/store -run Trigram",
    ];
    const row = card(v, {
      id: "sa4-card",
      task: SA4_TASK,
      short: "Prototype search index",
      child: phase > 0 ? "sa4-c" : undefined,
      known: phase > 0,
      state: st,
      activity: acts[phase],
      prev: prevs[phase] || undefined,
    });
    if (v === "now" && phase === 0) {
      Object.assign(row, { state: "done", status: "Done", pulse: false });
      flag(row, v, {
        now: [["status", "Likely flashes “Done”: the call settled, the row isn't here yet"]],
      });
    }
    if (v === "proposed" && phase > 0 && phase < 3) row.branch = "worktree";
    if (phase === 1)
      flag(row, v, { proposed: [["branch", "Isolated: needs an isolated flag on ChatsRow"]] });
    return row;
  };

  Mock.scenario({
    id: "sa-background",
    area: AREA,
    code: "SA4",
    title: "Background agent in a worktree, report arrives later",
    blurb:
      "The parent starts an isolated agent in the background, keeps working and finishes first. Minutes later the agent's report arrives and wakes the parent.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Speed up chat search");
      const c = s.chats.main;
      s.sidebar[0].status = "running";
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa4-t",
          rows: [
            {
              id: "sa4-u",
              type: "user",
              text: "Search feels slow on big archives. Prototype an index in a worktree while you profile the current query.",
            },
          ],
        },
      ];
      child(s, "sa4-c", v === "now" ? clip60(SA4_TASK) : "Prototype search index", SA4_TASK, [
        {
          type: "group",
          verb: "Edited",
          headline: "search_index.go, ran 2 commands",
          items: [
            tool("Edited", "search_index.go", { add: 212, del: 0, icon: "pencil" }),
            tool("Ran", "go test ./server/store -run Trigram", { code: true, icon: "console" }),
            tool("Ran", "go test -bench Search ./server/store", { code: true, icon: "console" }),
          ],
        },
        { type: "answer", md: SA4_REPORT },
      ]);
      return s;
    },
    steps: [
      {
        title: "Background agent starts",
        do(s, v, h) {
          h.push(s, { id: "sa4-ag", type: "sa-agents", cards: [sa4Card(v, 0)] });
          h.push(s, {
            id: "sa4-g",
            type: "group",
            live: true,
            verb: "Exploring",
            headline: "search.go",
            items: [tool("Read", "search.go")],
          });
        },
        notes: {
          all: '<p>Now it\'s <code>delegate {background: true, isolated: true}</code>; in legacy it was <code>create {isolation: "worktree"}</code>. The call returns at once: “Started in chat_0198c2e4…, working in a copy of the folder at ~/.nyte/worktrees/0198c2e4/nyte. Its report will arrive as a message; its changes stay in the copy.”</p>',
          legacy:
            "<p>The background item was in the same snapshot as the settled call, so the card went straight to working.</p>",
          now: "<p>The call settles <code>ok</code> before the child's row lands. With no row, the card's state comes from the call: <code>toolTaskState(success)</code> = done. Likely a brief “Done” flash; verify in the app.</p>",
          proposed:
            "<p>A settled background (<code>create</code>) call with no row yet reads <i>Starting up</i>.</p>",
        },
      },
      {
        title: "Parent keeps working",
        do(s, v, h) {
          h.find(s, "sa4-ag").cards = [sa4Card(v, 1)];
          Object.assign(h.find(s, "sa4-g"), {
            headline: "2 files, running go test -bench",
            items: [
              tool("Read", "search.go"),
              tool("Read", "queries.sql"),
              tool("Ran", "go test -bench Search ./server/chats", {
                code: true,
                icon: "console",
                status: "running",
              }),
            ],
          });
        },
        notes: {
          legacy:
            "<p>The card follows the agent while the parent's own step group works below it. Nothing on the card says it's in a worktree; the citation hover card did (SA9).</p>",
          now: "<p>“Working”. The server knows the copy's folder (<code>ChatsRow.folder</code> is under <code>~/.nyte/worktrees</code>) but sends no isolated flag.</p>",
          proposed:
            "<p>A quiet <code>git-branch</code> “worktree” badge after the title, so you know its changes aren't in your folder yet.</p>",
        },
      },
      {
        title: "Parent finishes first",
        do(s, v, h) {
          h.find(s, "sa4-ag").cards = [sa4Card(v, 2)];
          const g = h.find(s, "sa4-g");
          Object.assign(g, { live: false, verb: "Explored", headline: "2 files, ran 1 command" });
          g.items[2].status = "done";
          h.push(s, worked("48s"));
          h.push(s, {
            id: "sa4-a",
            type: "answer",
            md: "The current query scans every title with `LIKE '%…%'`: 380 ms on the 12k-chat fixture, all of it in SQLite.\n\nThe index prototype is still running in its worktree; I'll fold in its numbers when it reports.",
          });
          h.push(s, { id: "sa4-act", type: "actions", time: "Just now" });
          stopParent(s);
          s.sidebar[0] = { ...s.sidebar[0], status: undefined, icon: "layers" };
        },
        notes: {
          all: "<p>The parent's run ends. Its sidebar row shows the <code>layers</code> mark: background work is going (<code>rowMark</code> → background).</p>",
        },
      },
      {
        title: "Report arrives",
        do(s, v, h) {
          h.find(s, "sa4-ag").cards = [sa4Card(v, 3)];
          s.sidebar[0] = { ...s.sidebar[0], icon: undefined, status: undefined };
          const rep =
            v === "now"
              ? {
                  id: "sa4-rep",
                  type: "sa-bubble",
                  text: SA4_REPORT_TEXT,
                  long: true,
                  flag: "bad",
                  annot: "The report as a sticky user prompt, starting a new turn",
                }
              : {
                  id: "sa4-rep",
                  type: "sa-report",
                  state: "done",
                  label: "Prototype search index",
                  child: "sa4-c",
                  ...(v === "proposed"
                    ? {
                        body: SA4_REPORT,
                        meta: "4m",
                        flag: "good",
                        annot: "One line; open it to read the report here",
                      }
                    : {}),
                };
          h.turn(s, [
            rep,
            tool("Read", "search_index.go"),
            worked("21s"),
            {
              type: "answer",
              md: "The index cuts search over 12k chats from 380 ms to 9 ms, for 6 MB of memory and 40 ms at startup. Want me to bring it over from the worktree?",
            },
            { type: "actions", time: "Just now" },
          ]);
        },
        notes: {
          all: "<p>Four minutes later the agent's report reaches the parent's inbox as a steer item <code>From: child</code>. The parent is idle, so the report starts a run and becomes a new turn.</p>",
          legacy:
            "<p>One line: <i>Done</i> + the agent link. It never sticks to the top (<code>transcript.md</code> rule 16). The report text isn't shown; you open the agent to read it.</p>",
          now: "<p><code>ChatsTurn.from</code> is set, but the turn draws a normal <code>UserMessageView</code>: the whole report in a prompt bubble that sticks to the top while you scroll, clamped to 3.5 lines with Show More (try it). It reads as if you wrote it.</p>",
          proposed:
            "<p>Legacy's line for any turn with <code>from</code>, never sticky. The chevron opens the report in place, where legacy made you leave the chat to read it. “Done/Failed/Stopped” needs the report's end on the turn (a <code>report.end</code> field).</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> a report renders as a sticky user bubble holding its whole text, not as a one-line report.</li><li><b>Likely regression:</b> a background card can show “Done” before the child's row lands.</li><li>The server can't say whether a report completed, stopped or failed: legacy had <code>MessageSource.end</code>, now there's only <code>from</code>.</li><li>No signal that an agent works in a copy of the folder; <code>ChatsRow</code> has no isolated flag or branch.</li></ol>",
    refs: [
      "L: apps/app/src/chat/tools/subagent-call.tsx:451-508",
      "L: apps/app/src/chat/transcript/transcript-row-views.ts:134-150",
      "L: apps/app/src/chat/transcript/transcript.md:44",
      "apps/desktop/src/renderer/chat/transcript.tsx:291-305",
      "packages/sdk/src/view/tasks.ts:60-71",
      "server/chats/delegate.go:119-144",
      "server/broker/tools.go:28-83",
      "server/workspace/isolate.go:48-49",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA5: reports while the parent runs, and held after Stop ═════════

  const SA5_Q = {
    short: "Composer queue audit",
    task: "Audit the composer's queued-message tray against the legacy one and list every behaviour that changed, with file:line.",
  };
  const SA5_S = {
    short: "Scroll anchoring audit",
    task: "Audit scroll anchoring in the transcript against legacy transcript.md and say where the new code breaks a rule.",
  };
  const SA5_Q_REPORT =
    "Queued messages lost the “Enter to steer” hint and the Esc-to-edit path (composer-queue.tsx:317 vs queued-tray.tsx:150). Both are renderer-only fixes.";
  const SA5_S_REPORT =
    "Anchoring holds when earlier turns load, but not when a step group opens above the fold; I was checking use-transcript-scroll.ts:212.\nStopped before it finished.";
  const sa5Cards = (v, phase) => {
    const q = card(v, {
      id: "sa5-qc",
      task: SA5_Q.task,
      short: SA5_Q.short,
      child: "sa5-q-c",
      known: true,
      state: phase >= 1 ? "done" : "working",
      activity: "Reading queued-tray.tsx",
      prev: "Starting up",
      unread: phase >= 1,
    });
    if (q.state === "done") {
      delete q.prev;
      q.roll = false;
    }
    const stopped = phase >= 3;
    const sc = card(v, {
      id: "sa5-sc",
      task: SA5_S.task,
      short: SA5_S.short,
      child: "sa5-s-c",
      known: true,
      state: stopped ? "stopped" : "working",
      activity: "Reading use-transcript-scroll.ts",
      prev: "Reading transcript.md",
    });
    if (stopped) {
      delete sc.prev;
      sc.roll = false;
      flag(sc, v, {
        now: [["status", "Stopped reads as Done"]],
        proposed: [["status", "Stopped, with circle-ban: the run ended on Stop"]],
      });
    }
    return [q, sc];
  };
  const sa5Report = (v, o) => {
    if (v === "now")
      return {
        id: o.id,
        type: "sa-bubble",
        text: o.text,
        long: true,
        pending: o.pending,
        flag: "bad",
        annot: o.annot,
      };
    return {
      id: o.id,
      type: "sa-report",
      state: "done",
      verb: v === "proposed" && o.stopped ? "Stopped" : undefined,
      label: o.label,
      child: o.child,
      held: o.held,
      wrapped: o.pending,
      ...(v === "proposed" ? { body: o.text, flag: "good", annot: o.goodAnnot } : {}),
    };
  };
  const sa5Stop = (s, v, h) => {
    const c = s.chats.main;
    if (!c.running) return;
    stopParent(s);
    s.sidebar[0].status = undefined;
    for (const t of c.turns) {
      for (const r of t.rows)
        if (r.type === "group" && r.live) Object.assign(r, { live: false, verb: "Edited" });
      t.rows = t.rows.filter((r) => r.type !== "sa-live");
    }
    h.find(s, "sa5-ag").cards = sa5Cards(v, 3);
    h.lastTurn(s).rows.push(
      sa5Report(v, {
        id: "sa5-held",
        text: SA5_S_REPORT,
        pending: true,
        held: true,
        stopped: true,
        label: SA5_S.short,
        child: "sa5-s-c",
        annot: "Held report as a pending bubble; no “held” hint",
        goodAnnot: "Stopped, held until you write",
      }),
    );
  };
  const sa5Send = (s, text, v, h) => {
    const t = h.lastTurn(s);
    const held = t.rows.some((r) => r.id === "sa5-held");
    t.rows = t.rows.filter((r) => r.id !== "sa5-held");
    if (held) {
      if (v === "now")
        h.turn(s, [
          {
            id: "sa5-held2",
            type: "sa-bubble",
            text: SA5_S_REPORT,
            long: true,
            flag: "bad",
            annot: "The agent's report and your message look alike",
          },
        ]);
      else
        h.turn(s, [
          {
            id: "sa5-held2",
            type: "sa-report",
            state: "done",
            verb: v === "proposed" ? "Stopped" : undefined,
            label: SA5_S.short,
            child: "sa5-s-c",
            ...(v === "proposed" ? { body: SA5_S_REPORT } : {}),
          },
        ]);
    }
    h.turn(s, [
      { type: "user", text },
      { type: "sa-live", text: "Planning next moves" },
    ]);
    s.chats.main.running = true;
    s.chats.main.composer.running = true;
    s.sidebar[0].status = "running";
  };

  Mock.scenario({
    id: "sa-held",
    area: AREA,
    code: "SA5",
    title: "Reports while the parent runs, and after Stop",
    blurb:
      "Two background audits report while the parent is working. One report steers into the run; then you press Stop, and the other agent's report is held until you write. Try the composer: press ■ Stop, then send a message.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Clean up transcript scroll");
      s.sidebar[0].status = "running";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa5-t",
          rows: [
            {
              id: "sa5-u",
              type: "user",
              text: "Run the composer-queue and scroll-anchoring audits in the background, and fix what they report as it comes in.",
            },
          ],
        },
      ];
      child(s, "sa5-q-c", v === "now" ? clip60(SA5_Q.task) : SA5_Q.short, SA5_Q.task, [
        { type: "answer", md: SA5_Q_REPORT },
      ]);
      child(s, "sa5-s-c", v === "now" ? clip60(SA5_S.task) : SA5_S.short, SA5_S.task, [
        {
          type: "group",
          verb: "Explored",
          headline: "2 files",
          items: [tool("Read", "transcript.md"), tool("Read", "use-transcript-scroll.ts")],
        },
        { type: "marker", text: "Stopped" },
      ]);
      return s;
    },
    steps: [
      {
        title: "Two background agents, parent working",
        do(s, v, h) {
          h.push(s, { id: "sa5-ag", type: "sa-agents", cards: sa5Cards(v, 0) });
          h.push(s, {
            id: "sa5-g",
            type: "group",
            live: true,
            verb: "Editing",
            headline: "transcript.tsx",
            items: [
              tool("Read", "transcript.tsx"),
              tool("Edited", "transcript.tsx", { add: 12, del: 3, icon: "pencil" }),
            ],
          });
        },
        notes: {
          all: "<p>Both agents were started with <code>background: true</code>; the parent goes on editing.</p>",
        },
      },
      {
        title: "A report arrives mid-run",
        do(s, v, h) {
          h.find(s, "sa5-ag").cards = sa5Cards(v, 1);
          h.push(
            s,
            sa5Report(v, {
              id: "sa5-r1",
              text: SA5_Q_REPORT,
              pending: true,
              label: SA5_Q.short,
              child: "sa5-q-c",
              annot: "Pending report drawn as your own steered message",
              goodAnnot: "Pending report: one line",
            }),
          );
        },
        notes: {
          legacy:
            "<p>The report waits as a prompt row at the end of the turn, wrapped in the live row's column: <i>Done</i> + agent link.</p>",
          now: "<p>The inbox item has <code>delivery: steer</code> and <code>from</code>. <code>steeredRows</code> draws every steer item as a pending <code>UserMessageView</code>, so the report looks like something you typed.</p>",
          proposed: "<p>A steer item with <code>from</code> draws the report line.</p>",
        },
      },
      {
        title: "It steers into the run",
        do(s, v, h) {
          const t = h.lastTurn(s);
          t.rows = t.rows.filter((r) => r.id !== "sa5-r1");
          Object.assign(h.find(s, "sa5-g"), { live: false, verb: "Edited" });
          const next = {
            id: "sa5-g2",
            type: "group",
            live: true,
            verb: "Editing",
            headline: "queued-tray.tsx",
            items: [tool("Read", "queued-tray.tsx")],
          };
          if (v === "now")
            h.turn(s, [
              {
                id: "sa5-r1",
                type: "sa-bubble",
                text: SA5_Q_REPORT,
                long: true,
                flag: "bad",
                annot: "Landed: a new sticky turn splits the run",
              },
              next,
            ]);
          else
            t.rows.push(
              {
                id: "sa5-r1",
                type: "sa-report",
                state: "done",
                label: SA5_Q.short,
                child: "sa5-q-c",
                ...(v === "proposed" ? { body: SA5_Q_REPORT } : {}),
              },
              next,
            );
        },
        notes: {
          legacy:
            "<p>The report lands inside the turn as a part row, and the run's next work follows it.</p>",
          now: "<p>A landed message opens a turn, so the report becomes a new turn with a sticky bubble, and the rest of the run hangs under it.</p>",
          proposed:
            "<p>A <code>from</code> turn draws as a report line, and the turn above flows into it without a prompt.</p>",
        },
      },
      {
        title: "You press Stop",
        do(s, v, h) {
          sa5Stop(s, v, h);
        },
        notes: {
          all: "<p>“Stopping this run stops the agents it delegated to.” A subagent stopped because its parent is stopping reports into the parent's <b>held</b> inbox, so it doesn't wake the parent.</p>",
          legacy:
            "<p><i>Done <u>Scroll anchoring audit</u> · Held until your next message</i>, with the suffix in amber. The stopped agent's card reads Done.</p>",
          now: "<p>The held item is drawn as a pending bubble with no hint that it's held. <code>StoreItem.held</code> and <code>ChatHeader.held</code> are there but unused.</p>",
          proposed:
            "<p>Legacy's held suffix. The verb and card say <i>Stopped</i> (with circle-ban) instead of Done, because this agent never finished.</p>",
        },
      },
      {
        title: "You send a follow-up",
        do(s, v, h) {
          sa5Send(s, "Skip scroll anchoring for now; finish the two queue fixes.", v, h);
        },
        notes: {
          all: "<p>Your message releases the held report; both land together and start a run.</p>",
          now: "<p>Two bubbles in a row, the agent's and yours, look alike.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> pending and landed reports are drawn as the owner's own messages, the landed one sticky.</li><li><b>Regression:</b> a held report has no “Held until your next message”.</li><li>A child stopped by its parent's Stop reads “Done” everywhere. <code>ChildTask.stopped</code> exists; the proposal shows Stopped.</li></ol>",
    refs: [
      "L: apps/app/src/chat/transcript/turn-view.tsx:470-513",
      "L: apps/app/src/chat/transcript/transcript-rows.ts:189-217",
      "apps/desktop/src/renderer/chat/transcript.tsx:185-193",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:246-248",
      "packages/sdk/src/server/api.gen.ts:885-893",
      "server/chats/delegate.go:119-144",
      "packages/sdk/src/view/tasks.ts:25-26",
    ],
    actions: {
      ...common,
      stop(s, chatId, v, h) {
        sa5Stop(s, v, h);
      },
    },
    onSend(s, text, v, h, { chatId }) {
      if (chatId === "main" && !s.chats.main.running && text) sa5Send(s, text, v, h);
      else steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA6: failures ═════════

  const SA6_TASK1 =
    "Try the new type scale in a throwaway copy of ~/Developer/type-sandbox and screenshot the settings page at 13 and 15 px.";
  const SA6_TASK2 =
    "Try the new type scale in ~/Developer/type-sandbox directly and screenshot the settings page at 13 and 15 px.";
  const SA6_FONTS =
    "Check the licenses of Inter and JetBrains Mono for bundling in the app, and list what the notices file needs.";
  const SA6_FONTS_REPORT =
    "Read the Inter (OFL 1.1) license; JetBrains Mono not checked yet.\nFailed: provider overloaded: 529 Overloaded";
  const SA6_ERR1 =
    "Couldn't make a copy of the folder for the other agent: the repository has no commit yet, and a work tree starts from one";

  Mock.scenario({
    id: "sa-failures",
    area: AREA,
    code: "SA6",
    title: "When an agent fails",
    blurb:
      "An isolated delegate can't start; the retry fails mid-run on an overloaded provider; a background agent fails later. Legacy said “Failed” and nothing more.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Draft typography scale");
      s.sidebar[0].status = "running";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa6-t",
          rows: [
            {
              id: "sa6-u",
              type: "user",
              text: "Try the new type scale in a throwaway copy of ~/Developer/type-sandbox, and check the font licenses in the background.",
            },
          ],
        },
      ];
      child(s, "sa6-b-c", v === "now" ? clip60(SA6_TASK2) : "Type scale in place", SA6_TASK2, [
        {
          type: "group",
          verb: "Explored",
          headline: "2 files",
          items: [tool("Read", "settings.css"), tool("Read", "type-scale.ts")],
        },
        {
          type: "marker",
          tone: "danger",
          text: "The provider is overloaded. Try again in a minute.",
        },
      ]);
      child(s, "sa6-f-c", v === "now" ? clip60(SA6_FONTS) : "Font licenses", SA6_FONTS, [
        {
          type: "tool",
          verb: "Fetched page",
          target: "github.com/rsms/inter/blob/master/LICENSE.txt",
          icon: "globe",
        },
        {
          type: "marker",
          tone: "danger",
          text: "The provider is overloaded. Try again in a minute.",
        },
      ]);
      return s;
    },
    steps: [
      {
        title: "Delegate can't start",
        do(s, v, h) {
          const fonts = card(v, {
            id: "sa6-f",
            task: SA6_FONTS,
            short: "Font licenses",
            child: "sa6-f-c",
            known: true,
            state: "working",
            activity: "Fetching page github.com/rsms/inter",
            prev: "Starting up",
          });
          const fail = card(v, {
            id: "sa6-a",
            task: SA6_TASK1,
            short: "Type scale sandbox",
            known: false,
            state: "failed",
          });
          if (v === "proposed") fail.reason = SA6_ERR1;
          flag(fail, v, {
            now: [["status", "Failed, but not why; nothing to click"]],
            proposed: [["reason", "The call's error, from step.text"]],
          });
          h.push(s, { id: "sa6-ag1", type: "sa-agents", cards: [fonts, fail] });
        },
        notes: {
          all: "<p>The isolated delegate fails before any child exists: <code>type-sandbox</code> has no commit to copy. The background font check started in the same response, so the two share one agents part.</p>",
          legacy:
            "<p>The card shows the red warning and <i>Failed</i>. It has no child, so it isn't clickable, and the error is only in the tool result the model saw.</p>",
          now: "<p>The same, titled with the task's first line.</p>",
          proposed:
            "<p>Show the error's first line under the status, in tertiary. The step carries it (<code>step.text</code>, outcome <code>error</code>).</p>",
        },
      },
      {
        title: "Retry fails mid-run",
        do(s, v, h) {
          const retry = card(v, {
            id: "sa6-b",
            task: SA6_TASK2,
            short: "Type scale in place",
            child: "sa6-b-c",
            known: true,
            state: "failed",
          });
          if (v === "proposed") retry.reason = "Provider overloaded (529)";
          flag(retry, v, { proposed: [["reason", "ChatsRow.error / failure"]] });
          h.push(s, { id: "sa6-ag2", type: "sa-agents", cards: [retry] });
          h.push(s, worked("1m 05s"));
          h.push(s, {
            id: "sa6-a",
            type: "answer",
            md: "Neither attempt got far: `type-sandbox` has no commit to make a copy from, and the agent working in place hit a provider overload (529). No files changed. Want me to commit the sandbox and try the copy again?",
          });
          h.push(s, { id: "sa6-act", type: "actions", time: "Just now" });
          stopParent(s);
          s.sidebar[0] = { ...s.sidebar[0], status: undefined, icon: "layers" };
        },
        notes: {
          all: "<p>The parent retries without a copy. The child runs and its run fails: the waited result ends “Failed: provider overloaded: 529 Overloaded”. Click the card: the child shows the failure.</p>",
          proposed:
            "<p>The failed row carries <code>error</code> and <code>failure</code>; <code>failureNotice</code> already words it for the sidebar.</p>",
        },
      },
      {
        title: "A background agent fails later",
        do(s, v, h) {
          h.find(s, "sa6-ag1").cards[0] = card(v, {
            id: "sa6-f",
            task: SA6_FONTS,
            short: "Font licenses",
            child: "sa6-f-c",
            known: true,
            state: "failed",
            reason: v === "proposed" ? "Provider overloaded (529)" : undefined,
          });
          s.sidebar[0] = { ...s.sidebar[0], icon: undefined };
          const rep =
            v === "now"
              ? {
                  id: "sa6-r",
                  type: "sa-bubble",
                  text: SA6_FONTS_REPORT,
                  flag: "bad",
                  annot: "A failure reads as a prompt you sent",
                }
              : {
                  id: "sa6-r",
                  type: "sa-report",
                  state: "failed",
                  label: "Font licenses",
                  child: "sa6-f-c",
                  ...(v === "proposed"
                    ? {
                        body: SA6_FONTS_REPORT.replace("\n", "\n\n"),
                        flag: "good",
                        annot: "Failed, in red, with the report a click away",
                      }
                    : {}),
                };
          h.turn(s, [
            rep,
            worked("9s"),
            {
              type: "answer",
              md: "The font check failed on the same overload after reading Inter's license (OFL 1.1, fine to bundle). JetBrains Mono is still unchecked.",
            },
            { type: "actions", time: "Just now" },
          ]);
        },
        notes: {
          legacy: "<p><i>Failed</i> in danger red + the agent link.</p>",
          now: "<p>A sticky bubble whose last line is <code>Failed: provider overloaded…</code>. Nothing marks it as a failure. The server doesn't say how the report's run ended, so the client would have to read the child's latest run.</p>",
          proposed:
            "<p>Needs <code>report.end</code> on the turn to choose Done / Failed / Stopped.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> a failed background report is a plain bubble, with nothing to show it failed.</li><li>Never told in either version: <i>why</i> a card failed. The proposal uses <code>step.text</code> for a call that failed before a child existed, and <code>ChatsRow.error</code> for a child whose run failed.</li></ol>",
    refs: [
      "L: apps/app/src/chat/tools/subagent-call.tsx:451-508",
      "apps/desktop/src/renderer/chat/tools/subagent-call.tsx:237-340",
      "server/broker/tools.go:28-47",
      "server/chats/delegate.go:86-117",
      "packages/sdk/src/view/row-mark.ts:59-64",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA7: send, read_agent, await, stop ═════════

  const SA7_TASK =
    "Fix arrow-key navigation in the sidebar chat list: Up/Down move, Home/End jump, Enter opens.\nDon't touch the tab strip.";
  const SA7_TRANSCRIPT = `user: Fix arrow-key navigation in the sidebar chat list: Up/Down move, Home/End jump, Enter opens.
→ read {"path":"apps/desktop/src/renderer/sidebar/chat-list.tsx"}
← read (ok): 1\timport { create, props } from "@stylexjs/stylex";…
→ edit {"path":"apps/desktop/src/renderer/sidebar/chat-list.tsx","old":"onKeyDown={…"}
← edit (ok): Edited chat-list.tsx
user: Also make Home/End skip the section headers.
assistant: Moving the roving tabindex into the tab strip too, so both lists share it.
→ edit {"path":"apps/desktop/src/renderer/shell/tab-strip.tsx","old":"tabIndex={0}"}`;
  const sa7Title = (v) => (v === "now" ? clip60(SA7_TASK) : "Sidebar arrow keys");
  const sa7Card = (v, phase) => {
    const st = phase === 4 ? "stopped" : "working";
    const acts = [
      "Editing chat-list.tsx",
      "Editing chat-list.tsx",
      "Editing tab-strip.tsx",
      "Running pnpm --dir apps/desktop test sidebar",
      "",
    ];
    const prevs = ["Starting up", "Reading chat-list.tsx", "Thinking", "Editing tab-strip.tsx", ""];
    const row = card(v, {
      id: "sa7-card",
      task: SA7_TASK,
      short: "Sidebar arrow keys",
      child: "sa7-c",
      known: true,
      state: st,
      activity: acts[phase],
      prev: prevs[phase] || undefined,
    });
    if (phase === 1 && v === "now") {
      Object.assign(row, { state: "waiting", status: "Waiting for you", pulse: false });
      flag(row, v, {
        now: [["status", "A queued message (inbox count) reads as “Waiting for you”"]],
      });
    }
    if (phase === 4) {
      row.roll = false;
      delete row.prev;
      flag(row, v, {
        now: [["status", "Stopped mid-edit, reads Done"]],
        proposed: [["status", "Its run ended on Stop: says so, with circle-ban"]],
      });
    }
    return row;
  };
  const sa7Group = (v, phase) => {
    const label = v === "now" ? "Subagent" : sa7Title(v);
    const lines = [];
    if (phase >= 1)
      lines.push({
        id: "sa7-send",
        type: "sa-line",
        verb: phase === 1 ? "Messaging" : "Messaged",
        running: phase === 1,
        label,
        child: "sa7-c",
      });
    if (phase >= 2)
      lines.push({
        id: "sa7-read",
        type: "sa-line",
        verb: "Read transcript",
        label,
        child: "sa7-c",
        body: SA7_TRANSCRIPT,
        mono: true,
        open: phase === 2,
      });
    if (phase >= 4)
      lines.push({ id: "sa7-stop", type: "sa-line", verb: "Stopped", label, child: "sa7-c" });
    if (v === "now")
      Object.assign(lines[0], {
        flag: "bad",
        annot: "send / read_agent / stop lines all say “Subagent”",
      });
    if (v === "proposed")
      Object.assign(lines[0], {
        flag: "good",
        annot: "The child's title, looked up by step.child",
      });
    const live = phase === 1 || phase === 2;
    return {
      id: "sa7-g",
      type: "group",
      live,
      verb: live ? "Running" : "Ran",
      headline: `${lines.length} tool${lines.length === 1 ? "" : "s"}`,
      items: lines,
      open: phase < 4,
    };
  };

  Mock.scenario({
    id: "sa-talk",
    area: AREA,
    code: "SA7",
    title: "Talk to a running agent: send, read, await, stop",
    blurb:
      "The parent messages a background agent, reads its transcript, waits on it, and stops it when it strays. These calls read as lines in the step group; await draws nothing but the live row.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Verify sidebar keyboard nav");
      s.sidebar = s.sidebar.filter((r) => r.id !== "s5");
      s.sidebar[0].status = "running";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa7-t",
          rows: [
            {
              id: "sa7-u",
              type: "user",
              text: "Have an agent fix arrow-key navigation in the sidebar in the background. Check on it, and stop it if it starts touching the tab strip.",
            },
          ],
        },
      ];
      child(
        s,
        "sa7-c",
        sa7Title(v),
        SA7_TASK,
        [
          {
            type: "group",
            verb: "Edited",
            headline: "chat-list.tsx, tab-strip.tsx",
            items: [
              tool("Edited", "chat-list.tsx", { add: 38, del: 11, icon: "pencil" }),
              tool("Edited", "tab-strip.tsx", { add: 4, del: 2, icon: "pencil" }),
            ],
          },
          { type: "marker", text: "Stopped" },
        ],
        { running: true },
      );
      return s;
    },
    steps: [
      {
        title: "Background agent running",
        do(s, v, h) {
          h.push(s, { id: "sa7-ag", type: "sa-agents", cards: [sa7Card(v, 0)] });
          h.push(s, {
            id: "sa7-g0",
            type: "group",
            verb: "Explored",
            headline: "chat-list.tsx",
            items: [tool("Read", "chat-list.tsx")],
          });
        },
        notes: {
          all: "<p><code>delegate {background: true}</code> answered “Started in chat_0198d1a7…”; the parent reads along.</p>",
        },
      },
      {
        title: "Parent messages it",
        do(s, v, h) {
          h.find(s, "sa7-ag").cards = [sa7Card(v, 1)];
          h.push(s, sa7Group(v, 1));
        },
        notes: {
          all: "<p><code>send</code> → “Sent to chat_0198d1a7…. Its report will arrive as a message, or take it with await.” The line sits in the step group: <i>Messaging</i>, pulsing, then <i>Messaged</i>, followed by the agent link (agent icon, tertiary, underlined on hover).</p>",
          legacy: "<p>The link names the agent (<code>task?.title</code>).</p>",
          now: "<p>The label is <code>childTitle(undefined, toolClass.title)</code>, and <code>send</code> has no <code>task</code>, so it's always “Subagent”. The agent is working, so the message waits in its inbox; <code>taskStateForChat</code> reads <code>waiting &gt; 0</code> (the inbox count) as “Waiting for you”, and the card turns amber.</p>",
          proposed:
            "<p>Look up the child's row by <code>toolClass.child</code> (from <code>step.child</code>). Drop the inbox count from <code>taskStateForChat</code>: only blocked records mean waiting.</p>",
        },
      },
      {
        title: "Parent reads its transcript",
        do(s, v, h) {
          h.find(s, "sa7-ag").cards = [sa7Card(v, 2)];
          Object.assign(h.find(s, "sa7-g"), sa7Group(v, 2));
        },
        notes: {
          all: "<p><code>read_agent</code>: <i>Read transcript</i> + link, with a chevron that shows on hover. Opened, the result scrolls in a 280px region (the server keeps the last 64 KB). Click the chevron to close it.</p>",
        },
      },
      {
        title: "Parent waits on it",
        do(s, v, h) {
          h.find(s, "sa7-ag").cards = [sa7Card(v, 3)];
          Object.assign(h.find(s, "sa7-g"), sa7Group(v, 3));
          h.find(s, "sa7-read").open = false;
          h.push(s, { id: "sa7-live", type: "sa-live", text: `Waiting on ${sa7Title(v)}` });
        },
        notes: {
          all: "<p><code>await</code> draws nothing: <code>transcriptSlot</code> drops it. The live row says <i>Waiting on &lt;agent&gt;</i>, pulsing.</p>",
          legacy:
            "<p><code>awaitedChild</code> + <code>useAwaitLabel</code>: the child's name.</p>",
          now: '<p><code>run.waiting = {on: "subagent", chat, title}</code>, the title clipped by the server; it\'s suppressed only for a running <code>task</code> card. Same behaviour, with the long title.</p>',
        },
      },
      {
        title: "Parent stops it",
        do(s, v, h) {
          h.find(s, "sa7-ag").cards = [sa7Card(v, 4)];
          Object.assign(h.find(s, "sa7-g"), sa7Group(v, 4));
          const t = h.lastTurn(s);
          t.rows = t.rows.filter((r) => r.id !== "sa7-live");
          t.rows.push(
            worked("2m 37s"),
            {
              id: "sa7-a",
              type: "answer",
              md: "It started moving the roving tabindex into `tab-strip.tsx`, so I stopped it. The sidebar changes are in and pass; the tab-strip edit is half done. Want me to revert that file?",
            },
            { id: "sa7-act", type: "actions", time: "Just now" },
          );
          stopParent(s);
          s.sidebar[0].status = undefined;
        },
        notes: {
          all: "<p>The await times out (“chat_0198d1a7… is still working. Its report will arrive as a message.”), then <code>stop</code>: <i>Stopped</i> + link, “Stopped chat_0198d1a7….”. A stopped subagent sends no report. The group settles to <i>Ran 3 tools</i> (delegate calls count as tools; await isn't drawn). Click it to open the lines.</p>",
          proposed: "<p>The card says Stopped.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> send / read_agent / stop lines all say “Subagent”.</li><li><b>Regression:</b> any queued message makes a subagent (and in the sidebar, a parent with a pending report) read “Waiting for you”: <code>ChatsRow.waiting</code> is the inbox count.</li><li>Await and the live row behave as in legacy.</li></ol>",
    refs: [
      "L: apps/app/src/chat/tools/subagent-call.tsx:366-440",
      "L: apps/app/src/chat/transcript/transcript-presentation.ts:32-108",
      "apps/desktop/src/renderer/chat/tools/subagent-call.tsx:394-474",
      "packages/sdk/src/view/format.ts:71-91",
      "server/chats/chats.go:111-133",
      "packages/sdk/src/view/transcript-turns.ts:72-111",
      "server/chats/subagents.go:35-171",
      "server/broker/tools.go:196-288",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA8: the Agents tray ═════════

  const SA8_AGENTS = [
    {
      id: "sa8-a",
      title: "Changelog draft",
      task: "Draft the 0.3.4 changelog from the commits since v0.3.3, grouped by area, in docs/changelog.md.",
      state: "done",
      unread: true,
    },
    {
      id: "sa8-b",
      title: "Audit lint rules",
      task: "Run oxlint with the strict preset over apps/desktop and list every rule we'd break, grouped by rule.",
      state: "waiting",
      live: true,
    },
    {
      id: "sa8-c",
      title: "Smoke tests",
      task: "Run the desktop smoke tests against the 0.3.4 build and report anything flaky with its log.",
      state: "working",
      live: true,
    },
    {
      id: "sa8-d",
      title: "Notarize the build",
      task: "Notarize the 0.3.4 macOS build with asc and staple the ticket; report the submission ID.",
      state: "failed",
    },
  ];
  // The tray lists going ones first (waiting before working), then ended ones, newest first.
  const SA8_ORDER = ["sa8-b", "sa8-c", "sa8-d", "sa8-a"];
  const sa8Tray = (v) => ({
    id: "sa8-tray",
    type: "sa-tray",
    unread: v !== "now",
    view: "list",
    agents: SA8_ORDER.map((aid) => {
      const a = SA8_AGENTS.find((x) => x.id === aid);
      const row = {
        id: `${a.id}-c`,
        title: v === "now" ? clip60(a.task) : a.title,
        state: a.state,
        live: !!a.live,
        unread: a.unread,
      };
      if (a.unread && v === "now")
        Object.assign(row, { flag: "bad", annot: "No unread dot in the tray" });
      if (a.unread && v === "proposed")
        Object.assign(row, { flag: "good", annot: "Unread dot from row.unread" });
      return row;
    }),
  });
  const sa8Tr = (s) => s.chats.main.composer.trays.find((r) => r.id === "sa8-tray");
  // Stop from the tray: the agent's run ends on Stop. Legacy and now call that done; the proposal says stopped.
  const sa8Stop = (s, aid, v) => {
    const state = v === "proposed" ? "stopped" : "done";
    const a = sa8Tr(s).agents.find((x) => x.id === aid);
    if (a) Object.assign(a, { state, live: false, unread: false });
    if (s.chats[aid]) s.chats[aid].composer.running = false;
    const c = s.chats.main.turns[0].rows
      .find((r) => r.id === "sa8-ag")
      ?.cards.find((k) => k.child === aid);
    if (c)
      Object.assign(c, {
        state: v === "proposed" ? "stopped" : "done",
        status: words(v, "stopped"),
        pulse: false,
        roll: false,
        prev: undefined,
      });
  };
  const sa8Pick = (s, aid, v) => {
    const tr = sa8Tr(s);
    if (v === "legacy") {
      Object.assign(tr, { open: true, view: "detail", detail: aid, armed: false });
      s.chats.main.composer.placeholder = `Message ${tr.agents.find((x) => x.id === aid)?.title ?? "this agent"}`;
    } else {
      Object.assign(tr, { open: false, view: "list", armed: false });
      openChild(s, aid, v);
    }
  };

  Mock.scenario({
    id: "sa-tray",
    area: AREA,
    code: "SA8",
    title: "The Agents tray",
    blurb:
      "Four agents at once. The pill above the composer counts them, and its tray lists them with Stop and Clear. Everything here is live: open the pill, stop one, arm Stop All, clear, pick an agent.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Review release approvals");
      s.sidebar = s.sidebar.filter((r) => r.id !== "s3");
      s.sidebar[0].status = v === "now" ? "running" : "question";
      const c = s.chats.main;
      c.running = true;
      c.composer.running = true;
      c.turns = [
        {
          id: "sa8-t",
          rows: [
            {
              id: "sa8-u",
              type: "user",
              text: "Get 0.3.4 ready: changelog, lint audit, smoke tests and notarization, one agent each.",
            },
            {
              id: "sa8-ag",
              type: "sa-agents",
              cards: SA8_AGENTS.map((a, i) =>
                card(v, {
                  id: `sa8-k${i}`,
                  task: a.task,
                  short: a.title,
                  child: `${a.id}-c`,
                  known: true,
                  state: a.state,
                  unread: a.unread,
                  activity:
                    a.state === "working"
                      ? "Running pnpm --dir apps/desktop test:smoke"
                      : undefined,
                  prev: a.state === "working" ? "Reading smoke.config.ts" : undefined,
                }),
              ),
            },
            { id: "sa8-live", type: "sa-live" },
          ],
        },
      ];
      for (const a of SA8_AGENTS) {
        const rows =
          a.state === "working"
            ? [
                {
                  type: "group",
                  live: true,
                  verb: "Running",
                  headline: "pnpm --dir apps/desktop test:smoke",
                  items: [
                    tool("Read", "smoke.config.ts"),
                    tool("Ran", "pnpm --dir apps/desktop test:smoke", {
                      code: true,
                      icon: "console",
                      status: "running",
                    }),
                  ],
                },
              ]
            : a.state === "done"
              ? [
                  {
                    type: "answer",
                    md: "Drafted `docs/changelog.md`: 14 entries across Transcript, Composer and Server.",
                  },
                ]
              : [];
        child(s, `${a.id}-c`, v === "now" ? clip60(a.task) : a.title, a.task, rows, {
          running: !!a.live,
        });
      }
      c.composer.trays = [sa8Tray(v)];
      return s;
    },
    steps: [
      {
        title: "Pill above the composer",
        do() {},
        notes: {
          all: "<p>An outline pill: the agent icon, the count, and the group's mark (waiting first, then working, then failed). Its accessible description is “Agents, 2 active”. Click it.</p>",
          now: "<p>The waiting mark is gray here (see SA3), and titles are the task's first line.</p>",
        },
      },
      {
        title: "Open the tray",
        do(s) {
          Object.assign(sa8Tr(s), { open: true, view: "list" });
        },
        notes: {
          all: "<p>Two sections once either has two rows: <i>Running 2</i> with Stop All, and <i>Finished 2</i> with Clear All. A live row has a ■ Stop; an ended row an eraser Clear. Ended rows: ✓ done (tertiary) or ✗ failed (danger). Rows enter with a 150ms fade and move on a 0.3s spring. Esc closes the tray and returns focus to the composer.</p>",
          legacy: "<p>A finished, unread agent keeps its unread dot.</p>",
          now: "<p><code>TaskList</code> no longer passes <code>unread</code>, so <i>Changelog draft</i> shows a plain ✓ although you never read it.</p>",
          proposed:
            "<p>Add <code>unread</code> to <code>ChildTask</code> from <code>row.unread</code>. A child that stopped gets circle-ban, as jobs do.</p>",
        },
      },
      {
        title: "Arm Stop All",
        do(s) {
          Object.assign(sa8Tr(s), { open: true, view: "list", armed: true });
        },
        notes: {
          all: "<p>The first click arms it: solid danger, “Stop 2?” (a y±4px, blur(2px) swap on a 0.25s spring). A second click stops both; Esc or blur disarms. Click it again here to stop them.</p>",
        },
      },
      {
        title: "Pick an agent",
        do(s, v) {
          sa8Pick(s, "sa8-c-c", v);
        },
        notes: {
          all: "<p>Click <i>Smoke tests</i>.</p>",
          legacy:
            "<p>The tray turns into the agent's chat (70dvh): ← Back to agents, the title, ■ Stop while live, ⤢ Open as full chat, × Close. The composer now talks to the agent: its placeholder reads <i>Message Smoke tests</i>, and what you send goes to the agent (try it).</p>",
          now: "<p>The tray closes and the agent opens in a permanent tab. This was deliberate in 0d47299a19 (“instead of showing it inside the tray”).</p>",
          proposed:
            "<p>Keep the port's tab, but open it as a preview tab next to the parent, as cards and links do, so peeking at four agents doesn't leave four tabs. Owner decision: bring back the in-tray view if messaging an agent from its parent matters.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> the tray lost the unread dot on finished agents.</li><li><b>Changed on purpose:</b> picking an agent opens a tab instead of the in-tray view, and you can no longer message the agent from the parent's composer. Confirm this with the owner.</li><li>Tray rows inherit the long task-line titles (SA1).</li></ol>",
    refs: [
      "L: apps/app/src/chat/trays/agents.tsx:29-87",
      "L: apps/app/src/chat/trays/task-list.tsx:160-260",
      "L: apps/app/src/chat/session-conversation.tsx:470-520",
      "L: apps/app/src/chat/composer/composer.tsx:259,435",
      "apps/desktop/src/renderer/chat/trays/agents.tsx:18-63",
      "apps/desktop/src/renderer/chat/trays/task-list.tsx:169-508",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:336-346,653-672",
      "packages/sdk/src/view/tasks.ts:34-58,178-197",
    ],
    actions: {
      ...common,
      "sa-pill"(s) {
        const tr = sa8Tr(s);
        if (tr.open) Object.assign(tr, { open: false, armed: false, view: "list" });
        else Object.assign(tr, { open: true, view: "list" });
        s.chats.main.composer.placeholder = undefined;
      },
      "sa-stop"(s, aid, v) {
        sa8Stop(s, aid, v);
      },
      "sa-stop-all"(s, arg, v) {
        const tr = sa8Tr(s);
        if (!tr.armed) {
          tr.armed = true;
          return;
        }
        for (const a of tr.agents) if (a.live) sa8Stop(s, a.id, v);
        tr.armed = false;
      },
      "sa-clear"(s, aid) {
        const a = sa8Tr(s).agents.find((x) => x.id === aid);
        if (a) a.cleared = true;
      },
      "sa-clear-all"(s) {
        for (const a of sa8Tr(s).agents) if (ended(a.state)) a.cleared = true;
      },
      "sa-pick"(s, aid, v) {
        sa8Pick(s, aid, v);
      },
      "sa-tray-back"(s) {
        Object.assign(sa8Tr(s), { view: "list" });
        s.chats.main.composer.placeholder = undefined;
      },
      "sa-tray-expand"(s, aid, v) {
        Object.assign(sa8Tr(s), { open: false, view: "list" });
        s.chats.main.composer.placeholder = undefined;
        openChild(s, aid, v === "now" ? "now" : "legacy");
      },
    },
    onSend(s, text, v, h, { chatId }) {
      const tr = sa8Tr(s);
      if (chatId === "main" && tr?.open && tr.view === "detail" && text) {
        s.chats[tr.detail].turns
          .at(-1)
          .rows.push({ id: h.uid(), type: "user", text, steered: true, pending: true });
        return;
      }
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA9: agent links in a reply ═════════

  const sa9Parts = (v) => {
    const model = v === "legacy" ? "Claude Sonnet 4.5 High" : "Claude Sonnet 4.5";
    return [
      "I split the release check four ways. ",
      {
        cite: "sa9-a",
        label: "Changelog draft",
        state: "done",
        card: {
          title: "Changelog draft",
          place: v === "legacy" ? "nyte-changelog-034" : "nyte",
          branch: v === "legacy",
          path: v === "legacy" ? "~/.nyte/worktrees/0198b7/nyte" : "~/Developer/nyte",
          model,
          annot: v === "proposed" ? "No thinking level or branch on ChatsRow yet" : undefined,
        },
      },
      " is done, ",
      {
        cite: "sa9-b",
        label: "Smoke tests",
        state: "working",
        card: { title: "Smoke tests", place: "nyte", path: "~/Developer/nyte", model },
      },
      " is still going, and ",
      {
        cite: "sa9-c",
        label: "Notarize the build",
        state: "failed",
        card: { title: "Notarize the build", place: "nyte", path: "~/Developer/nyte", model },
      },
      " failed: Apple's notary service answered 503. I'll retry it when the service is back.",
    ];
  };

  Mock.scenario({
    id: "sa-citations",
    area: AREA,
    code: "SA9",
    title: "Agent links in a reply",
    blurb:
      "Legacy asked the model to link agents in its reply as [title](agent:&lt;id&gt;). The link showed the agent's state, a hover card, and opened the agent. Now the same markdown renders as plain text.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Get 0.3.4 ready");
      s.chats.main.turns = [
        {
          id: "sa9-t",
          rows: [
            { id: "sa9-u", type: "user", text: "Where are we on 0.3.4?" },
            {
              id: "sa9-g",
              type: "group",
              verb: "Ran",
              headline: "3 tools",
              items: [
                {
                  id: "sa9-l1",
                  type: "sa-line",
                  verb: "Read transcript",
                  label: v === "now" ? "Subagent" : "Smoke tests",
                  child: "sa9-b",
                },
                {
                  id: "sa9-l2",
                  type: "sa-line",
                  verb: "Read transcript",
                  label: v === "now" ? "Subagent" : "Notarize the build",
                  child: "sa9-c",
                },
                {
                  id: "sa9-l3",
                  type: "sa-line",
                  verb: "Read transcript",
                  label: v === "now" ? "Subagent" : "Changelog draft",
                  child: "sa9-a",
                },
              ],
            },
          ],
        },
      ];
      child(
        s,
        "sa9-a",
        "Changelog draft",
        "Draft the 0.3.4 changelog from the commits since v0.3.3.",
        [{ type: "answer", md: "Drafted `docs/changelog.md`: 14 entries." }],
      );
      child(
        s,
        "sa9-b",
        "Smoke tests",
        "Run the desktop smoke tests against the 0.3.4 build.",
        [
          {
            type: "group",
            live: true,
            verb: "Running",
            headline: "pnpm --dir apps/desktop test:smoke",
            items: [],
          },
        ],
        { running: true },
      );
      child(
        s,
        "sa9-c",
        "Notarize the build",
        "Notarize the 0.3.4 macOS build and staple the ticket.",
        [
          {
            type: "marker",
            tone: "danger",
            text: "Failed: notary service answered 503 Service Unavailable",
          },
        ],
      );
      return s;
    },
    steps: [
      {
        title: "Reply with agent links",
        do(s, v, h) {
          const row = { id: "sa9-ans", type: "sa-answer", links: v !== "now", parts: sa9Parts(v) };
          if (v === "now")
            Object.assign(row, {
              flag: "bad",
              annot: "agent: links render as plain text: no AgentCitationContext provider",
            });
          if (v === "proposed")
            Object.assign(row, {
              flag: "good",
              annot: "Port SubagentCitation; the delegate description asks for the links again",
            });
          h.push(s, row);
          h.push(s, { id: "sa9-act", type: "actions", time: "Just now" });
        },
        notes: {
          legacy:
            "<p>Links in intent.primary. A 12px lead shows the agent icon once done, otherwise its TaskMark: a spinner while working, red warning when failed. Hover one for its card.</p>",
          now: "<p>Prose turns <code>agent:</code> links into islands, but no <code>AgentCitationContext</code> is provided, so the default draws the label as plain text. The server's <code>delegate</code> description doesn't ask the model to link agents either.</p>",
          proposed: "<p>Same as legacy.</p>",
        },
      },
      {
        title: "Hover a link",
        do(s, v, h) {
          h.find(s, "sa9-ans").hover = "sa9-a";
        },
        notes: {
          all: "<p>Hover <i>Changelog draft</i> (in the live window, the card appears after 400 ms).</p>",
          legacy:
            "<p>The PreviewCard (max 280px, text.sm): the title in medium weight, then <code>git-branch</code> + the worktree branch (or <code>folder</code> + the folder name, with the full path as its title), then the model and thinking level.</p>",
          now: "<p>No link, no card.</p>",
          proposed:
            "<p>Same card from <code>ChatsRow</code>: <code>folder</code> and <code>model</code>. <code>ChatsRow</code> has no thinking level and no branch; add them or leave them out.</p>",
        },
      },
      {
        title: "Click a link",
        do(s, v, h) {
          delete h.find(s, "sa9-ans").hover;
          if (v !== "now") openChild(s, "sa9-a", v);
        },
        notes: {
          legacy: "<p>Opens the agent next to its parent.</p>",
          now: "<p>Nothing to click.</p>",
          proposed: "<p>As legacy.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> agent citations render as plain text, with no state mark, no hover card and no way to open the agent.</li><li>Server: the <code>delegate</code> description lost “Link it in a reply as [short title](agent:&lt;id&gt;)”.</li><li>Data: <code>ChatsRow</code> lacks the thinking level and worktree branch the hover card showed.</li></ol>",
    refs: [
      "L: apps/app/src/chat/tools/subagent-call.tsx:510-612",
      "L: apps/app/src/chat/chat-scope.tsx:4-16",
      "L: packages/plugin/src/subagents.ts:158 (1794a418d1^)",
      "apps/desktop/src/renderer/shared/prose.tsx:157-164,285-295",
      "server/broker/broker.go:127",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });

  // ═════════ SA10: opening agents and getting back ═════════

  const SA10 = [
    {
      id: "sa10-a",
      short: "Map legacy tokens",
      task: "Map every StyleX token the legacy sidebar used to the new schema.stylex.ts names, and list the ones with no match.",
    },
    {
      id: "sa10-b",
      short: "Dark-mode contrast",
      task: "Check contrast of the sidebar's text and marks in dark mode against WCAG AA, with the failing pairs and their ratios.",
    },
  ];
  const sa10Menu = (v) => ({
    tab: "sa10-b-c",
    items:
      v === "now"
        ? [
            { icon: "pin", label: "Pin Chat", flag: "bad", annot: "Offered for a subagent chat" },
            { icon: "pencil", label: "Rename Chat…" },
            { icon: "fork", label: "Fork Chat" },
            { icon: "copy", label: "Copy", meta: "›" },
            "sep",
            { icon: "close", label: "Close Tab", meta: "⌘W" },
            { icon: "x", label: "Close Other Tabs" },
          ]
        : [
            {
              icon: "pin",
              label: "Pin Chat",
              disabled: true,
              tip: "Subagent chats can't be pinned",
              showTip: true,
              ...(v === "proposed"
                ? { flag: "good", annot: "Disabled for a chat with a parent" }
                : {}),
            },
            { icon: "pencil", label: "Rename Chat…" },
            { icon: "fork", label: "Fork Chat" },
            { icon: "split-right", label: "Open Chat to the Side" },
            { icon: "copy", label: "Copy Chat Title" },
            {
              icon: "archive",
              label: "Archive Chat",
              disabled: true,
              tip: "Subagent chats can't be archived",
              showTip: true,
            },
            "sep",
            {
              icon: "trash",
              label: "Delete Chat…",
              danger: true,
              disabled: true,
              tip: "Subagent chats can't be deleted",
              showTip: true,
            },
          ],
  });

  Mock.scenario({
    id: "sa-open",
    area: AREA,
    code: "SA10",
    title: "Opening agents and getting back",
    blurb:
      "Open one agent, go back, open the other. Legacy reused one preview tab next to the parent; now each agent leaves a permanent tab. Click the cards and the ← in the titlebar yourself.",
    labels: LABELS,
    initial(v, h) {
      const s = base(h, "Port StyleX sidebar tokens");
      s.sidebar = s.sidebar.filter((r) => r.id !== "s2");
      s.chats.main.turns = [
        {
          id: "sa10-t",
          rows: [
            {
              id: "sa10-u",
              type: "user",
              text: "Port the sidebar to the new StyleX tokens. Have two agents map the old tokens and check dark-mode contrast first.",
            },
            {
              id: "sa10-ag",
              type: "sa-agents",
              cards: SA10.map((a) =>
                card(v, {
                  id: `${a.id}-k`,
                  task: a.task,
                  short: a.short,
                  child: `${a.id}-c`,
                  known: true,
                  state: "done",
                  unread: true,
                }),
              ),
            },
            {
              id: "sa10-g",
              type: "group",
              verb: "Edited",
              headline: "3 files",
              items: [
                tool("Edited", "sidebar.stylex.ts", { add: 48, del: 52, icon: "pencil" }),
                tool("Edited", "chat-list.stylex.ts", { add: 12, del: 15, icon: "pencil" }),
                tool("Edited", "tokens.stylex.ts", { add: 6, del: 0, icon: "pencil" }),
              ],
            },
            worked("4m 12s"),
            {
              id: "sa10-a",
              type: "answer",
              md: "The sidebar now reads only `schema.stylex.ts` tokens. Two pairs failed AA in dark mode (tertiary meta text on the selected row, and the quaternary chevron); both moved up one stair.",
            },
            { id: "sa10-act", type: "actions", time: "Just now" },
          ],
        },
      ];
      child(s, "sa10-a-c", v === "now" ? clip60(SA10[0].task) : SA10[0].short, SA10[0].task, [
        {
          type: "answer",
          md: "38 tokens map one-to-one. Three have no match: `--sidebar-row-hover`, `--sidebar-section-gap`, `--sidebar-badge-ring`.",
        },
      ]);
      child(s, "sa10-b-c", v === "now" ? clip60(SA10[1].task) : SA10[1].short, SA10[1].task, [
        {
          type: "answer",
          md: "Two pairs fail AA in dark mode: tertiary on the selected row (3.9:1) and the quaternary chevron (2.6:1).",
        },
      ]);
      return s;
    },
    steps: [
      {
        title: "Two finished agents",
        do() {},
        notes: {
          all: "<p>Both agents are done and unread (dot). The parent's tab is a preview (italic), as a chat opened from the sidebar is.</p>",
        },
      },
      {
        title: "Open the first agent",
        do(s, v) {
          openChild(s, "sa10-a-c", v);
        },
        notes: {
          all: "<p>The titlebar gets ← “Back to parent chat”.</p>",
          legacy:
            "<p>The parent's tab is kept (no longer italic), and the agent opens as an italic preview tab right after it.</p>",
          now: "<p>The agent opens as a permanent tab after the active one. The parent stays a preview, so the next chat you open from the sidebar replaces the parent, not the agent.</p>",
          proposed: "<p>As legacy.</p>",
        },
      },
      {
        title: "Back, then open the second",
        do(s, v) {
          s.active = "main";
          openChild(s, "sa10-b-c", v);
        },
        notes: {
          legacy:
            "<p>The second agent replaces the first in the one preview tab. Peeking at agents costs no tabs.</p>",
          now: "<p>A third tab. Every agent you look at stays open.</p>",
          proposed:
            "<p>A <code>next-to-parent</code> intent in <code>tab-ops.ts</code>: keep the active tab, open or replace one preview after it.</p>",
        },
      },
      {
        title: "Right-click the agent's tab",
        do(s, v) {
          s.saMenu = sa10Menu(v);
        },
        notes: {
          legacy:
            "<p>Pin, Archive and Delete are disabled for subagents, each with a title saying why (“Subagent chats can't be pinned”). Shown inline here; the app used a tooltip.</p>",
          now: "<p>The tab menu offers <i>Pin Chat</i>. Subagents aren't in the sidebar, so a pin has nowhere to show.</p>",
          proposed: "<p>Disable Pin for a chat with <code>parent</code>, with legacy's title.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Regression:</b> each agent you open stays open as a permanent tab; legacy reused one preview tab next to the parent.</li><li><b>Regression:</b> subagent chats can be pinned from the tab menu.</li><li>The ← back link works the same in both.</li></ol>",
    refs: [
      "L: apps/app/src/tabs/model.ts:315-366",
      "L: apps/app/src/components/chat-menu.tsx:27-80",
      "L: apps/app/src/shell/titlebar.tsx:51-78",
      "apps/desktop/src/renderer/app.tsx:319-326",
      "apps/desktop/src/renderer/shell/tab-ops.ts:234-318",
      "apps/desktop/src/renderer/shell/tab-strip.tsx:70-133",
      "apps/desktop/src/renderer/shell/titlebar.tsx:31-46",
    ],
    actions: { ...common },
    onSend(s, text, v, h, { chatId }) {
      steerOrSend(s, text, chatId, h);
    },
  });
})();
