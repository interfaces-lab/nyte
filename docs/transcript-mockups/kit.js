// Transcript mockups: a scenario player around a faux Nyte window.
//
// A scenario is a list of steps. Each step mutates a plain state object; the player rebuilds
// state from `initial(variant)` through the chosen step, then the reader can keep interacting
// (type in the composer, open groups, click cards) on top of it. Variants are "legacy" (before
// the port), "now" (apps/desktop today) and "proposed" (the fix we agree on).
//
// Area files register scenarios with Mock.scenario({...}) and their own row renderers with
// Mock.rows.<type> = (row, ctx) => html. See README.md for the full contract.

(() => {
  const VARIANTS = [
    ["legacy", "Legacy"],
    ["now", "Now"],
    ["proposed", "Proposed"],
  ];

  const esc = (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");

  const icon = (name, size = 16, extra = "") => {
    const body = window.ICONS?.[name];
    if (!body)
      return `<span class="i" title="missing icon ${esc(name)}" style="display:inline-block;width:${size}px;height:${size}px"></span>`;
    return `<svg class="i ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${body}</svg>`;
  };

  // Just enough markdown for transcript fixtures: paragraphs, lists, fenced code, `code`, **bold**, *em*, [links](x).
  const inline = (text) =>
    esc(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="#" title="$2">$1</a>');
  const md = (source) => {
    const out = [];
    const lines = String(source)
      .replace(/^\n+|\n+$/g, "")
      .split("\n");
    for (let i = 0; i < lines.length;) {
      const line = lines[i];
      if (line.startsWith("```")) {
        const body = [];
        for (i++; i < lines.length && !lines[i].startsWith("```"); i++) body.push(lines[i]);
        i++;
        out.push(`<pre><code>${esc(body.join("\n"))}</code></pre>`);
      } else if (/^\s*[-*] /.test(line) || /^\s*\d+\. /.test(line)) {
        const ordered = /^\s*\d+\. /.test(line);
        const items = [];
        while (i < lines.length && (/^\s*[-*] /.test(lines[i]) || /^\s*\d+\. /.test(lines[i]))) {
          items.push(`<li>${inline(lines[i].replace(/^\s*([-*]|\d+\.) /, ""))}</li>`);
          i++;
        }
        out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
      } else if (/^#{1,4} /.test(line)) {
        out.push(`<h3>${inline(line.replace(/^#+ /, ""))}</h3>`);
        i++;
      } else if (line.trim() === "") {
        i++;
      } else {
        const para = [];
        while (
          i < lines.length &&
          lines[i].trim() !== "" &&
          !lines[i].startsWith("```") &&
          !/^\s*([-*]|\d+\.) /.test(lines[i])
        )
          para.push(lines[i++]);
        out.push(`<p>${inline(para.join(" "))}</p>`);
      }
    }
    return out.join("");
  };

  const clone = (value) => structuredClone(value);
  let seq = 0;
  const uid = (prefix = "r") => `${prefix}${++seq}`;

  // ───────── Row renderers ─────────

  const rows = {};

  const renderRow = (row, ctx) => {
    if (!row || row.hidden) return "";
    const fn = rows[row.type];
    let html = fn ? fn(row, ctx) : `<div class="annot">unknown row type ${esc(row.type)}</div>`;
    if ((row.annot || row.flag) && row.type !== "user") {
      const cls = row.flag === "good" ? "flag-good" : row.flag ? "flag" : "";
      html = `<div class="${cls}" data-row="${esc(row.id ?? "")}">${html}${row.annot ? `<div class="annot ${row.flag === "good" ? "good" : ""}">${esc(row.annot)}</div>` : ""}</div>`;
    }
    return html;
  };
  const renderRows = (list, ctx) => (list ?? []).map((row) => renderRow(row, ctx)).join("");

  rows.user = (row, ctx) => {
    const flag = row.flag === "good" ? "flag-good" : row.flag ? "flag" : "";
    const annot = row.annot
      ? `<div class="annot ${row.flag === "good" ? "good" : ""}">${esc(row.annot)}</div>`
      : "";
    const bubble = `<div class="bubble ${flag} ${row.pending ? "pending" : ""}" data-action="${row.action ?? ""}" data-arg="${esc(row.arg ?? row.id ?? "")}">${esc(row.text)}</div>`;
    if (row.steered) return `<div class="steered">${bubble}${annot}</div>`;
    if (row.sticky === false) return `<div class="user-row">${bubble}${annot}</div>`;
    return `<div class="user-sticky ${row.stuck ? "stuck" : ""}"><div class="user-row">${bubble}${annot}</div></div>`;
  };

  rows.answer = (row) =>
    `<div class="prose">${row.html ?? md(row.md ?? "")}${row.streaming ? ' <span class="caret"></span>' : ""}</div>`;

  rows.thinking = (row) =>
    `<div class="thinking">${row.heading ? `<span class="h">${esc(row.heading)}</span> ` : ""}${inline(row.text ?? "")}</div>`;

  rows.tool = (row, ctx) => {
    const running = row.status === "running";
    const cls = [
      "tline",
      row.status === "failed" ? "failed" : "",
      row.action ? "clickable" : "",
    ].join(" ");
    const lead = row.icon
      ? `<span class="ic">${running && row.spin ? icon("loader", 14, "spin") : icon(row.icon, 14)}</span>`
      : "";
    const verb = `<span class="verb ${running && row.shimmer !== false ? "shimmer" : ""}">${esc(row.verb)}</span>`;
    const target = row.target
      ? `<span class="target ${row.code ? "code" : ""}">${esc(row.target)}</span>`
      : "";
    const diff =
      row.add != null
        ? `<span class="add">+${row.add}</span><span class="del">-${row.del ?? 0}</span>`
        : "";
    const meta = row.meta ? `<span class="meta">${esc(row.meta)}</span>` : "";
    const body =
      row.open && row.body
        ? `<div class="card" style="margin:4px 0 2px"><div class="card-body mono" style="padding-top:10px">${esc(row.body)}</div></div>`
        : "";
    return `<div><div class="${cls}" ${row.action ? `data-action="${row.action}" data-arg="${esc(row.arg ?? row.id)}"` : ""}>${lead}${verb}${target}${diff}${meta}</div>${body}</div>`;
  };

  rows.group = (row, ctx) => {
    const open = !!row.open;
    const verb = row.live
      ? `<span class="verb shimmer">${esc(row.verb ?? "Working")}</span>`
      : `<span class="verb">${esc(row.verb ?? "Worked")}</span>`;
    const summary = row.headline ? `<span class="summary">${esc(row.headline)}</span>` : "";
    const chev = row.items?.length ? `<span class="chev">${icon("chevron-right", 12)}</span>` : "";
    const toggle = `<button class="group-toggle" aria-expanded="${open}" data-action="toggle" data-arg="${esc(row.id)}">${verb}${summary}${chev}</button>`;
    let panel = "";
    if (open) panel = `<div class="group-calls">${renderRows(row.items, ctx)}</div>`;
    else if (row.live && row.preview !== false && row.items?.length)
      panel = `<div class="group-preview">${renderRows(row.items.slice(-(row.previewCount ?? 4)), ctx)}</div>`;
    return `<div class="group">${toggle}${panel}</div>`;
  };

  rows.actions = (row) =>
    `<div class="actions"><button aria-label="Copy">${icon("copy", 14)}</button><button aria-label="Fork">${icon("fork", 14)}</button>${row.time ? `<span class="time">${esc(row.time)}</span>` : ""}</div>`;

  rows.files = (row) =>
    `<div class="card"><div class="card-head"><span class="t" style="font-weight:500">${row.files.length} Files Changed</span></div>${row.files
      .map(
        (f) =>
          `<div class="card-row" style="padding-left:38px"><span>${esc(f.name)}</span><span class="spacer"></span><span class="tline"><span class="add">+${f.add}</span><span class="del">-${f.del}</span></span></div>`,
      )
      .join("")}<div style="height:6px"></div></div>`;

  rows.marker = (row) =>
    `<div class="marker ${row.tone ?? ""}">${row.icon ? icon(row.icon, 14) : ""}<span class="${row.shimmer ? "shimmer" : ""}">${esc(row.text)}</span>${row.trail ?? ""}</div>`;

  rows.raw = (row) => row.html;

  rows.queued = (row) =>
    `<div class="tray"><div class="tray-head"><span>${row.items.length} queued message${row.items.length === 1 ? "" : "s"}</span></div>${row.items
      .map((item) => `<div class="tray-row"><span class="t">${esc(item.text)}</span></div>`)
      .join("")}</div>`;

  // ───────── Window ─────────

  const sidebarRow = (item, ctx) => {
    const status =
      item.status === "running"
        ? icon("loader", 14, "spin")
        : item.status === "unread"
          ? '<span class="dot"></span>'
          : item.status === "question"
            ? icon("bubble-question", 14)
            : item.status === "failed"
              ? `<span style="color:var(--danger)">${icon("triangle-alert", 14)}</span>`
              : item.icon
                ? icon(item.icon, 14)
                : "";
    const current = ctx.state.active === item.id;
    const title = item.sub
      ? `<span class="two"><span class="t">${esc(item.title)}</span><span class="sub">${esc(item.sub)}</span></span>`
      : `<span class="t">${esc(item.title)}</span>`;
    return `<button class="sb-row ${item.child ? "child" : ""} ${item.sub ? "tall" : ""}" aria-current="${current}" data-action="open-chat" data-arg="${esc(item.id)}"><span class="slot">${status}</span>${title}<span class="meta">${esc(item.meta ?? "")}</span></button>`;
  };

  const renderComposer = (chat, ctx) => {
    const c = chat.composer ?? {};
    const kind = c.kind ?? (c.running ? "stop" : "send");
    const placeholder = c.placeholder ?? (c.running ? "Steer without stopping" : "Add a follow-up");
    const sendIcon = kind === "stop" ? icon("square", 14) : icon("arrow-up", 16);
    const trays = renderRows(c.trays, ctx);
    return `<div class="dock">${trays}
      <div class="composer">
        <button class="plus" aria-label="Add">${icon("plus", 14)}</button>
        <textarea rows="1" data-composer placeholder="${esc(placeholder)}">${esc(c.text ?? "")}</textarea>
        <span class="model">${esc(c.model ?? "Claude Sonnet 4.5 High")}${icon("chevron-down", 12)}</span>
        <button class="send" data-kind="${kind}" data-empty="${!(c.text ?? "")}" data-action="composer-button" aria-label="${kind === "stop" ? "Stop" : "Send"}">${sendIcon}</button>
      </div>
      <div class="dock-foot"><span>${icon("git-branch", 12)}${esc(c.branch ?? "big-refactor-2")}</span><span>${icon("laptop", 12)}This Mac${icon("chevron-down", 10)}</span>${c.meter ? `<span class="ctx-meter">${esc(c.meter)}</span>` : ""}</div>
    </div>`;
  };

  const renderTranscript = (chat, ctx) => {
    const turns = (chat.turns ?? [])
      .map(
        (turn) =>
          `<div class="turn" data-turn="${esc(turn.id ?? "")}">${renderRows(turn.rows, ctx)}</div>`,
      )
      .join("");
    const empty = chat.turns?.length
      ? ""
      : `<div style="padding:64px 0;text-align:center;color:var(--content-tertiary)">${esc(chat.empty ?? "")}</div>`;
    return `<div class="viewport" data-viewport><div class="column">${turns}${empty}</div></div>`;
  };

  const renderPane = (chatId, ctx) => {
    const chat = ctx.state.chats[chatId];
    return `<div class="pane" data-pane="${esc(chatId)}">${renderTranscript(chat, ctx)}${renderComposer(chat, ctx)}</div>`;
  };

  const renderWindow = (ctx) => {
    const { state } = ctx;
    const active = state.active;
    const tabs = (state.tabs ?? [{ id: active }])
      .map((t) => {
        const c = state.chats[t.id] ?? {};
        return `<button class="tab ${c.parent ? "child" : ""}" aria-selected="${t.id === active}" data-action="open-chat" data-arg="${esc(t.id)}">${icon(c.running ? "loader" : "bubble", 14, c.running ? "spin" : "")}<span class="t">${esc(c.title ?? t.id)}</span></button>`;
      })
      .join("");
    const sidebar = state.sidebar
      ? `<aside class="sidebar">
          <button class="sb-row"><span class="slot">${icon("new-chat", 14)}</span><span class="t">New Chat</span></button>
          <button class="sb-row"><span class="slot">${icon("search", 14)}</span><span class="t">Search</span></button>
          <button class="sb-row"><span class="slot">${icon("customize", 14)}</span><span class="t">Customize</span></button>
          <button class="sb-row"><span class="slot">${icon("settings", 14)}</span><span class="t">Settings</span><span class="meta">${icon("chevron-right", 12)}</span></button>
          <div class="sb-head"><span class="t">Chats</span>${icon("filters", 14)}&nbsp;&nbsp;${icon("folder-add", 14)}</div>
          ${state.sidebar.map((item) => sidebarRow(item, ctx)).join("")}
          <div class="sb-foot"><button class="sb-row"><span class="slot">${icon("laptop", 14)}</span><span class="t">Profile</span><span class="meta">${icon("settings", 14)}</span></button></div>
        </aside>`
      : "";
    return `<div class="win ${ctx.compact ? "compact" : ""}" data-win="${ctx.variant}" style="--win-h:${ctx.height}px">
      <div class="titlebar-side"><span class="lights"><i></i><i></i><i></i></span><span class="toggle">${icon("panel-left", 16)}</span></div>
      <div class="tabs">${tabs}<button class="btn" aria-label="New Tab">${icon("plus", 14)}</button><span class="spacer"></span><span class="bell">${icon("bell", 16)}${state.bell ? `<span class="badge">${state.bell}</span>` : ""}</span></div>
      ${sidebar}
      <main class="main">${renderPane(active, ctx)}</main>
    </div>`;
  };

  // ───────── Scenario registry and player ─────────

  const scenarios = [];
  const scenario = (def) => {
    def.variants ??= VARIANTS.map(([id]) => id);
    scenarios.push(def);
  };

  const helpers = {
    uid,
    md,
    esc,
    icon,
    inline,
    // Find a row anywhere in a state by id: in turns, nested group items and composer trays.
    find(state, id) {
      const walk = (list) => {
        for (const row of list ?? []) {
          if (row?.id === id) return row;
          const hit = walk(row?.items) ?? walk(row?.rows);
          if (hit) return hit;
        }
        return undefined;
      };
      for (const chat of Object.values(state.chats)) {
        for (const turn of chat.turns ?? []) {
          const hit = walk(turn.rows);
          if (hit) return hit;
        }
        const hit = walk(chat.composer?.trays);
        if (hit) return hit;
      }
      return undefined;
    },
    chat: (state, id) => state.chats[id ?? state.active],
    lastTurn: (state, id) => state.chats[id ?? state.active].turns.at(-1),
    push(state, row, chatId) {
      row.id ??= uid();
      helpers.lastTurn(state, chatId).rows.push(row);
      return row;
    },
    turn(state, rows, chatId) {
      const turn = { id: uid("t"), rows: rows.map((r) => ({ id: uid(), ...r })) };
      state.chats[chatId ?? state.active].turns.push(turn);
      return turn;
    },
    baseState(extra = {}) {
      return {
        active: "main",
        tabs: [{ id: "main" }],
        bell: 0,
        sidebar: [
          { id: "main", title: extra.title ?? "Keep pinned chats visible", meta: "now" },
          { id: "s2", title: "Port StyleX sidebar tokens", meta: "3h" },
          { id: "s3", title: "Review release approvals", meta: "4h", status: "question" },
          { id: "s4", title: "Fix WebSocket reconnect", meta: "6h" },
          { id: "s5", title: "Verify sidebar keyboard nav", meta: "1d", status: "unread" },
          { id: "s6", title: "Benchmark Electron cold start", meta: "3d" },
        ],
        chats: {
          main: {
            title: extra.title ?? "Keep pinned chats visible",
            turns: [],
            composer: { text: "", running: false },
          },
        },
        ...extra.state,
      };
    },
  };

  const player = {
    area: null,
    id: null,
    step: 0,
    variant: "now",
    compare: false,
    theme:
      new URLSearchParams(location.search).get("theme") ??
      localStorage.getItem("mock-theme") ??
      "light",
    annotations: true,
    states: {},
    playing: null,
  };

  const current = () => scenarios.find((s) => s.id === player.id) ?? scenarios[0];

  const build = (sc, variant, step) => {
    const state = clone(sc.initial(variant, helpers));
    for (let i = 0; i <= step && i < sc.steps.length; i++)
      sc.steps[i].do?.(state, variant, helpers);
    return state;
  };

  const rebuild = () => {
    const sc = current();
    player.states = {};
    for (const [id] of VARIANTS)
      if (sc.variants.includes(id)) player.states[id] = build(sc, id, player.step);
  };

  const notesFor = (sc, step, variant) => {
    const n = step?.notes;
    if (!n) return "";
    if (typeof n === "string") return n;
    const parts = [];
    if (n.all) parts.push(n.all);
    if (player.compare) {
      for (const [id, label] of VARIANTS)
        if (n[id])
          parts.push(
            `<p><span class="tag ${id === "now" ? "bad" : id === "proposed" ? "good" : ""}">${label}</span> ${n[id]}</p>`,
          );
    } else if (n[variant]) parts.push(n[variant]);
    return parts.join("");
  };

  const renderNav = () => {
    const areas = [...new Set(scenarios.map((s) => s.area))];
    return `<div class="bench-title">${icon("nyte", 16)} Transcript mockups</div>${areas
      .map(
        (area) =>
          `<div class="bench-area">${esc(area)}</div>${scenarios
            .filter((s) => s.area === area)
            .map(
              (s, i) =>
                `<button class="bench-link" aria-current="${s.id === player.id}" data-nav="${esc(s.id)}"><span class="n">${esc(s.code ?? i + 1)}</span><span>${esc(s.title)}</span></button>`,
            )
            .join("")}`,
      )
      .join("")}`;
  };

  const renderNotes = () => {
    const sc = current();
    const step = sc.steps[player.step];
    return `<div class="notes">
      <h2>${esc(sc.title)}</h2>
      ${sc.blurb ? `<p>${sc.blurb}</p>` : ""}
      <h3>Steps</h3>
      <ol class="steps">${sc.steps.map((s, i) => `<li><button aria-current="${i === player.step}" data-step="${i}">${esc(s.title)}</button></li>`).join("")}</ol>
      ${step ? `<h3>This step</h3>${notesFor(sc, step, player.variant) || '<p style="color:var(--content-tertiary)">No notes.</p>'}` : ""}
      ${sc.findings ? `<h3>Findings</h3>${sc.findings}` : ""}
      ${sc.refs ? `<h3>Code</h3><div class="refs">${sc.refs.map((r) => `<div>${esc(r)}</div>`).join("")}</div>` : ""}
    </div>`;
  };

  const renderStage = () => {
    const sc = current();
    const shown = player.compare
      ? VARIANTS.filter(([id]) => sc.variants.includes(id))
      : [[player.variant, VARIANTS.find(([id]) => id === player.variant)[1]]];
    const height = Math.max(560, Math.min(860, window.innerHeight - 110));
    return shown
      .map(([id, label]) => {
        const state = player.states[id];
        if (!state)
          return `<div class="stage-col"><div class="stage-label">${label}: not drawn for this scenario</div></div>`;
        const ctx = { state, variant: id, compact: player.compare || sc.compact, height, helpers };
        return `<div class="stage-col"><div class="stage-label"><b>${label}</b>${sc.labels?.[id] ? `· ${esc(sc.labels[id])}` : ""}</div>${renderWindow(ctx)}</div>`;
      })
      .join("");
  };

  const renderBar = () => {
    const sc = current();
    const n = sc.steps.length;
    return `
      <div class="seg" role="group" aria-label="Variant">${VARIANTS.map(([id, label]) => `<button aria-pressed="${!player.compare && player.variant === id}" ${sc.variants.includes(id) ? "" : "disabled"} data-variant="${id}">${label}</button>`).join("")}<button aria-pressed="${player.compare}" data-compare>Compare</button></div>
      <span class="stepper"><button class="btn" data-prev ${player.step === 0 ? "disabled" : ""}>${icon("arrow-left", 14)}</button>Step ${player.step + 1} of ${n}<button class="btn" data-next ${player.step >= n - 1 ? "disabled" : ""}>${icon("arrow-right", 14)}</button></span>
      <button class="btn" data-play>${player.playing ? "Pause" : "Play"}</button>
      <button class="btn" data-reset>Reset Step</button>
      <span class="spacer"></span>
      <button class="btn" data-annot aria-pressed="${player.annotations}">${player.annotations ? "Hide" : "Show"} Annotations</button>
      <div class="seg"><button aria-pressed="${player.theme === "light"}" data-theme-set="light">Light</button><button aria-pressed="${player.theme === "dark"}" data-theme-set="dark">Dark</button></div>`;
  };

  const root = () => document.getElementById("bench");

  const render = ({ keepScroll = false } = {}) => {
    document.documentElement.dataset.theme = player.theme;
    const sc = current();
    const scrolls = keepScroll
      ? [...document.querySelectorAll("[data-viewport]")].map((el) => el.scrollTop)
      : null;
    const prevFocus = document.activeElement?.matches?.("[data-composer]")
      ? document.activeElement.closest("[data-win]")?.dataset.win
      : null;
    root().innerHTML = `
      <nav class="bench-nav">${renderNav()}</nav>
      <section class="bench-main ${player.annotations ? "" : "hide-annot"}">
        <div class="bench-bar">${renderBar()}</div>
        <div class="stage">${renderStage()}</div>
      </section>
      <aside class="bench-notes">${renderNotes()}</aside>`;
    document.querySelectorAll("[data-viewport]").forEach((el, i) => {
      el.scrollTop = scrolls?.[i] ?? (sc.scrollTop ? 0 : el.scrollHeight);
    });
    if (prevFocus) document.querySelector(`[data-win="${prevFocus}"] [data-composer]`)?.focus();
    location.hash = `${sc.id}/${player.step + 1}/${player.compare ? "compare" : player.variant}`;
  };

  const go = (id, step = 0) => {
    player.id = id;
    const sc = current();
    player.step = Math.max(0, Math.min(sc.steps.length - 1, step));
    if (!sc.variants.includes(player.variant)) player.variant = sc.variants[0];
    rebuild();
    render();
  };

  const setStep = (step) => {
    const sc = current();
    player.step = Math.max(0, Math.min(sc.steps.length - 1, step));
    rebuild();
    render();
  };

  const stateOf = (el) => player.states[el.closest("[data-win]")?.dataset.win];
  const variantOf = (el) => el.closest("[data-win]")?.dataset.win;

  const builtinActions = {
    toggle(state, arg) {
      const row = helpers.find(state, arg);
      if (row) row.open = !row.open;
    },
    "open-chat"(state, arg) {
      if (!state.chats[arg]) return;
      state.active = arg;
      if (!state.tabs.some((t) => t.id === arg)) state.tabs.push({ id: arg });
    },
    stop(state) {
      const chat = state.chats[state.active];
      chat.composer.running = false;
      chat.running = false;
    },
  };

  const runAction = (el) => {
    const name = el.dataset.action;
    if (!name) return false;
    const state = stateOf(el);
    if (!state) return false;
    const sc = current();
    const variant = variantOf(el);
    const handler = sc.actions?.[name] ?? builtinActions[name];
    if (!handler) return false;
    const composer = el.closest(".pane")?.querySelector("[data-composer]");
    if (composer)
      helpers.chat(state, el.closest(".pane").dataset.pane).composer.text = composer.value;
    handler(state, el.dataset.arg, variant, helpers, el);
    render({ keepScroll: name === "toggle" });
    return true;
  };

  const send = (textarea, event) => {
    const state = stateOf(textarea);
    const variant = variantOf(textarea);
    const chatId = textarea.closest(".pane").dataset.pane;
    const chat = helpers.chat(state, chatId);
    const text = textarea.value.trim();
    chat.composer.text = "";
    const sc = current();
    if (sc.onSend)
      sc.onSend(state, text, variant, helpers, {
        chatId,
        alt: event.altKey || event.metaKey,
        empty: !text,
      });
    else if (text) {
      if (chat.composer.running) {
        chat.composer.trays ??= [];
        let tray = chat.composer.trays.find((t) => t.type === "queued");
        if (!tray) chat.composer.trays.unshift((tray = { type: "queued", id: uid(), items: [] }));
        tray.items.push({ id: uid("q"), text });
      } else helpers.turn(state, [{ type: "user", text }], chatId);
    }
    render();
    document
      .querySelector(`[data-win="${variant}"] [data-pane="${chatId}"] [data-composer]`)
      ?.focus();
  };

  document.addEventListener("click", (event) => {
    const t = event.target.closest("button, [data-action], [data-nav], [data-step]");
    if (!t) return;
    if (t.dataset.nav) return go(t.dataset.nav);
    if (t.dataset.step) return setStep(Number(t.dataset.step));
    if (t.dataset.variant) {
      player.variant = t.dataset.variant;
      player.compare = false;
      return render();
    }
    if ("compare" in t.dataset) {
      player.compare = !player.compare;
      return render();
    }
    if ("prev" in t.dataset) return setStep(player.step - 1);
    if ("next" in t.dataset) return setStep(player.step + 1);
    if ("reset" in t.dataset) return setStep(player.step);
    if ("annot" in t.dataset) {
      player.annotations = !player.annotations;
      return render({ keepScroll: true });
    }
    if (t.dataset.themeSet) {
      player.theme = t.dataset.themeSet;
      localStorage.setItem("mock-theme", player.theme);
      return render({ keepScroll: true });
    }
    if ("play" in t.dataset) {
      if (player.playing) {
        clearInterval(player.playing);
        player.playing = null;
        return render({ keepScroll: true });
      }
      player.playing = setInterval(() => {
        if (player.step >= current().steps.length - 1) {
          clearInterval(player.playing);
          player.playing = null;
          return render({ keepScroll: true });
        }
        setStep(player.step + 1);
      }, 1700);
      return render({ keepScroll: true });
    }
    if (t.dataset.action === "composer-button") {
      const ta = t.closest(".composer").querySelector("[data-composer]");
      const state = stateOf(t);
      const chat = helpers.chat(state, t.closest(".pane").dataset.pane);
      if (chat.composer.running && !ta.value.trim()) {
        (current().actions?.stop ?? builtinActions.stop)(
          state,
          t.closest(".pane").dataset.pane,
          variantOf(t),
          helpers,
          t,
        );
        return render();
      }
      return send(ta, event);
    }
    runAction(t);
  });

  document.addEventListener("keydown", (event) => {
    const ta = event.target.closest?.("[data-composer]");
    if (ta) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        send(ta, event);
      } else if (event.key === "Escape" && current().onEscape) {
        const state = stateOf(ta);
        current().onEscape(state, variantOf(ta), helpers, {
          chatId: ta.closest(".pane").dataset.pane,
          text: ta.value,
        });
        render();
      }
      return;
    }
    if (event.target.closest("input, textarea, [contenteditable]")) return;
    if (event.key === "ArrowRight") setStep(player.step + 1);
    if (event.key === "ArrowLeft") setStep(player.step - 1);
  });

  document.addEventListener("input", (event) => {
    const ta = event.target.closest?.("[data-composer]");
    if (!ta) return;
    const chat = helpers.chat(stateOf(ta), ta.closest(".pane").dataset.pane);
    chat.composer.text = ta.value;
    const btn = ta.closest(".composer").querySelector(".send");
    btn.dataset.empty = String(!ta.value);
  });

  window.addEventListener("resize", () => render({ keepScroll: true }));

  const start = () => {
    const [id, step, mode] = decodeURIComponent(location.hash.slice(1)).split("/");
    if (mode === "compare") player.compare = true;
    else if (VARIANTS.some(([v]) => v === mode)) player.variant = mode;
    const sc = scenarios.find((s) => s.id === id) ?? scenarios[0];
    if (!sc) {
      root().innerHTML = '<p style="padding:24px">No scenarios registered.</p>';
      return;
    }
    go(sc.id, Math.max(0, (Number(step) || 1) - 1));
  };

  // Area files add their own CSS with Mock.style(`...`), using the variables in kit.css.
  const style = (css) => {
    const el = document.createElement("style");
    el.textContent = css;
    document.head.append(el);
  };

  window.Mock = {
    style,
    rows,
    scenario,
    scenarios,
    helpers,
    md,
    esc,
    icon,
    inline,
    renderRows,
    renderRow,
    start,
    player,
    render,
    uid,
  };
})();
