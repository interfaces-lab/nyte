// Area: queue and steer. Messages the owner sends while a turn runs: steered into the run, or
// queued for after it. Research and file:line refs: notes/queue.md.
//
// Each chat that takes part carries `chat.qs`, a small model of the server's inbox and the run:
//   { running, stopping, held, live, retry, pref, inbox: [{ id, text, delivery, from?, rs?, msg?, flags? }],
//     edit, stash, notice, question, dock: [rows] }
// `sync(state, variant)` projects it into kit rows after every step and action: the queued tray
// and question cards above the composer, pending steers and the live row at the transcript's tail.
// The kit's composer has one button, so `decorate()` swaps in the real Stop and Send pair, the
// "Editing queued message" strip and the composer notice after each render.

(() => {
  const AREA = "Queue and steer";
  const { esc, icon } = Mock;
  const MOD = "⌘";
  const isNow = (v) => v === "now";
  const old = (v) => v === "legacy";
  const PLANNING = "Planning next moves";

  Mock.style(`
    .qs-tray { border-radius: var(--r-card); color: var(--content-secondary); font-size: var(--fs-base); line-height: var(--lh-base); letter-spacing: 0; overflow: clip; }
    .qs-tray.now { border-radius: var(--tray-radius); }
    .qs-thead { display: flex; align-items: center; gap: 12px; min-height: var(--tray-head); padding: 8px var(--tray-pad); flex-shrink: 0; }
    .qs-thead .qs-ttitle { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qs-thead.now { gap: 0; min-height: 0; padding: 10px var(--tray-pad) 0; }
    .qs-thead.now .qs-ttitle { flex: 0 1 auto; }
    .qs-hint { font-size: var(--fs-sm); white-space: pre; }
    .qs-hint[hidden] { display: none; }
    .qs-scroll { max-height: 260px; overflow-y: auto; overscroll-behavior: contain; min-height: 0; }
    .qs-list { display: flex; flex-direction: column; gap: 1px; padding: 6px; }
    .qs-list.now { padding: 15px 6px 5px; }
    .qs-qrow { display: flex; align-items: center; gap: 6px; min-height: var(--control-md); border-radius: var(--r-control); transition: background-color var(--dur-fast) var(--ease-out); }
    .qs-qrow:hover, .qs-qrow.qs-hover { background: var(--fill-tertiary); }
    .qs-qrow.qs-sel { background: var(--fill-secondary); }
    .qs-qprimary { flex: 1; min-width: 0; align-self: stretch; display: flex; align-items: center; padding-inline: 6px; color: var(--content-secondary); cursor: default; border-radius: var(--r-control); outline: none; }
    .qs-qprimary:focus-visible, .qs-focus .qs-qprimary { outline: 1px solid var(--focus); outline-offset: -1px; }
    .qs-qbody { display: block; min-width: 0; margin-block: 4px; }
    .qs-qpreview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
    .qs-qactions { display: none; align-items: center; align-self: stretch; gap: 2px; margin-inline-end: 2px; z-index: 1; }
    .qs-qrow:hover .qs-qactions, .qs-qrow:focus-within .qs-qactions, .qs-hover .qs-qactions, .qs-focus .qs-qactions, .qs-failed .qs-qactions { display: flex; }
    .qs-ghost { width: var(--control-md); height: var(--control-md); display: grid; place-items: center; border-radius: 6px; color: var(--content-secondary); transition: color var(--dur-fast) var(--ease-out); }
    .qs-ghost:hover { color: var(--content-primary); }
    .qs-ghost[aria-disabled] { color: var(--content-disabled); cursor: default; }
    .qs-status { margin: 0; display: block; font-size: var(--fs-sm); line-height: var(--lh-sm); }
    .qs-status.alert { color: var(--danger); }
    .qs-more { padding: 4px 6px; color: var(--content-tertiary); font-size: var(--fs-sm); }
    @keyframes qs-tray-in { from { transform: translateY(4px) scale(0.99); } to { transform: none; } }
    @keyframes qs-tray-out { to { opacity: 0; transform: translateY(4px) scale(0.99); } }
    .qs-enter { animation: qs-tray-in var(--dur-normal) var(--ease-out-quint); transform-origin: 50% 100%; }
    .qs-leave { animation: qs-tray-out var(--dur-normal) var(--ease-out-quint) forwards; transform-origin: 50% 100%; }
    @media (prefers-reduced-motion: reduce) { .qs-enter, .qs-leave { animation-duration: 0s; } }

    .qs-on .composer .send.qs-hide { display: none; }
    .qs-acts { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
    .qs-solid { width: var(--control-md); height: var(--control-md); border-radius: 50%; display: grid; place-items: center; flex-shrink: 0; background: var(--accent-blue); color: var(--content-on-strong); }
    .qs-solid[hidden] { display: none; }
    .qs-solid.qs-dis { background: color-mix(in oklab, var(--accent-blue) 18%, transparent); color: var(--accent-blue); opacity: 0.45; cursor: default; }
    .composer.qs-card { flex-wrap: wrap; row-gap: 4px; border-radius: var(--r-surface); padding-top: 4px; }
    .composer.qs-card textarea { flex: 1 1 0; min-width: 120px; }
    .qs-editing { flex-basis: 100%; display: flex; align-items: center; gap: 6px; margin-inline: 2px 0; font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--content-secondary); letter-spacing: 0; }
    .qs-editing [role="status"] { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .qs-xs { width: 20px; height: 20px; display: grid; place-items: center; border-radius: var(--r-indicator); color: var(--content-secondary); }
    .qs-xs:hover { background: var(--fill-tertiary); color: var(--content-primary); }
    .qs-note { flex-basis: 100%; font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--danger); padding: 2px 2px 0; letter-spacing: 0; }
    .qs-cflag { outline: 1.5px dashed color-mix(in oklab, var(--danger) 70%, transparent); outline-offset: 3px; }
    .qs-cflag-good { outline: 1.5px dashed color-mix(in oklab, var(--added) 70%, transparent); outline-offset: 3px; }
    .hide-annot .qs-cflag, .hide-annot .qs-cflag-good { outline: none; }

    .qs-steered-now { padding-top: 10px; }
    .qs-warn { color: oklch(from var(--danger) l c 75); }
    .qs-heldline { display: flex; align-items: center; gap: 4px; margin-top: 6px; font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--content-secondary); letter-spacing: 0; }
    .qs-heldline .qs-warn { margin-inline-end: 6px; }
    .qs-link { padding: 2px 6px; border-radius: 6px; color: var(--content-secondary); font-weight: var(--w-medium); white-space: nowrap; }
    .qs-link:hover { background: var(--fill-tertiary); color: var(--content-primary); }
    .qs-report .qs-agentlink { display: inline-flex; align-items: center; gap: 4px; min-width: 0; color: var(--content-primary); text-decoration: underline transparent; transition: text-decoration-color var(--dur-fast) var(--ease-out); }
    .qs-report:hover .qs-agentlink { text-decoration-color: currentColor; }
    .qs-report .qs-failed-verb { color: var(--danger); }

    .qs-agent { display: flex; align-items: flex-start; gap: 8px; width: 100%; text-align: start; min-height: var(--control-sm); border-radius: 6px; }
    .qs-agent .ind { display: flex; align-items: center; justify-content: center; width: 20px; height: var(--lh-lg); color: var(--content-secondary); flex-shrink: 0; }
    .qs-agent .tx { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
    .qs-agent .tx .t { color: var(--content-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: var(--lh-lg); }
    .qs-agent .tx .s { color: var(--content-secondary); width: fit-content; }
    .qs-agent .m { color: var(--content-tertiary); font-variant-numeric: tabular-nums; line-height: var(--lh-lg); }
    .qs-agent:hover .tx .t { text-decoration: underline; }

    .qs-cq .qs-cq-in { display: flex; flex-direction: column; gap: 8px; padding: 12px var(--tray-pad); }
    .qs-cq-kicker { font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--content-tertiary); }
    .qs-cq-text { color: var(--content-primary); font-weight: var(--w-medium); }
    .qs-cq-opt { display: flex; align-items: center; gap: 8px; min-height: var(--control-md); padding: 0 6px; margin-inline: -6px; border-radius: var(--r-control); text-align: start; color: var(--content-primary); }
    .qs-cq-opt:hover { background: var(--fill-tertiary); }
    .qs-cq-opt .d { color: var(--content-tertiary); margin-inline-start: 6px; }
    .qs-radio { width: 14px; height: 14px; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--stroke-secondary); flex-shrink: 0; }
    .qs-cq-actions { display: flex; gap: 8px; justify-content: flex-end; }
    .qs-pill { height: var(--control-md); padding: 0 12px; border-radius: 999px; font-weight: var(--w-medium); color: var(--content-primary); background: var(--fill-tertiary); }
    .qs-pill.primary { background: var(--accent-blue); color: var(--content-on-strong); }
  `);

  // ───────── Row builders ─────────

  const tool = (verb, target, extra = {}) => ({
    type: "tool",
    verb,
    target,
    icon: "file",
    ...extra,
  });
  const run = (target, extra = {}) => ({
    type: "tool",
    verb: "Ran",
    target,
    code: true,
    icon: "console",
    ...extra,
  });
  const group = (id, headline, items, extra = {}) => ({
    id,
    type: "group",
    live: true,
    verb: "Working",
    headline,
    items,
    ...extra,
  });
  const answer = (md, extra = {}) => ({ type: "answer", md, ...extra });
  const settle = (g, verb) => {
    if (!g) return;
    Object.assign(g, { live: false, verb, headline: "" });
    for (const item of g.items ?? []) if (item.status === "running") item.status = "done";
  };
  // `flags` is { now?: text, proposed?: text }: a regression in Now, the change in Proposed.
  const flagRow = (flags, v) => {
    const text = flags?.[v];
    if (!text) return {};
    return { flag: v === "proposed" ? "good" : "bad", annot: text };
  };

  // ───────── Model and projection ─────────

  const setup = (
    h,
    {
      title,
      running = true,
      pref = "steer",
      inbox = [],
      live = null,
      elapsed = "Worked for 52s",
      extraChats = {},
      sidebar = [],
    },
  ) => {
    const s = h.baseState({ title });
    s.sidebar.splice(1, 0, ...sidebar);
    Object.assign(s.chats, extraChats);
    s.chats.main.qs = {
      running,
      stopping: false,
      held: false,
      live,
      retry: null,
      failure: null,
      pref,
      elapsed,
      inbox: inbox.map((item) => ({ id: h.uid("m"), delivery: "queue", ...item })),
      edit: null,
      stash: "",
      notice: null,
      question: false,
      dock: [],
    };
    return s;
  };

  const userRowFor = (item, v, flags) => {
    const f = flagRow(flags, v);
    if (item.from && !isNow(v))
      return {
        type: "qsReport",
        id: `r-${item.id}`,
        title: item.fromTitle,
        child: item.from,
        state: item.fromState ?? "done",
        ...f,
      };
    return { type: "user", id: `u-${item.id}`, text: item.text, ...f };
  };

  function syncChat(s, chatId, chat, v) {
    const q = chat.qs;
    const c = chat.composer;
    for (const turn of chat.turns) turn.rows = turn.rows.filter((r) => !r._qs);
    c.running = q.running;
    chat.running = q.running;
    const sb = s.sidebar?.find((row) => row.id === chatId);
    if (sb) sb.status = q.running ? "running" : undefined;
    const pref = isNow(v) ? "steer" : q.pref;
    const edit = q.edit;
    c.placeholder = q.running
      ? pref === "queue"
        ? "Queue for next turn"
        : "Steer without stopping"
      : "Add a follow-up";
    chat.qsc = {
      running: q.running,
      stopping: q.stopping,
      editing: !!edit,
      notice: q.notice,
      flag: q.composerFlag?.[v],
      flagGood: v === "proposed",
      sendLabel: old(v) ? "Send message" : "Send Message",
      sendTitle: edit
        ? edit.delivery === "steer"
          ? `Update (Enter) · Queue Instead (${MOD}Enter)`
          : `Update (Enter) · Steer Instead (${MOD}Enter)`
        : q.running
          ? pref === "queue"
            ? `Queue (Enter) · Steer (${MOD}Enter)`
            : `Steer (Enter) · Queue (${MOD}Enter)`
          : "Send Message (Enter)",
      stopLabel: old(v) ? "Stop response" : "Stop Response",
      cancelLabel: old(v) ? "Cancel editing" : "Cancel Editing",
    };

    // Dock: cards, then the queued tray (chat-screen.tsx:609-652). The watch sends the first 10
    // inbox items (watch.go:151-161); legacy had the whole queue.
    const shownInbox = old(v) ? q.inbox : q.inbox.slice(0, 10);
    const queued = shownInbox.filter((item) => item.delivery === "queue");
    const trays = (q.dock ?? []).map((row) => ({ ...row }));
    if (queued.length > 0) {
      const draftEmpty = !(c.text ?? "").trim();
      const hint = isNow(v)
        ? q.running
        : !q.question && !edit && draftEmpty && queued.some((item) => !item.rs);
      const total = q.inbox.filter((item) => item.delivery === "queue").length;
      trays.push({
        type: "qsTray",
        id: "qs-tray",
        items: queued,
        count: v === "proposed" ? total : queued.length,
        more: v === "proposed" && total > queued.length ? `${total - queued.length} more` : null,
        hint: hint && !(q.held && v === "proposed"),
        held: q.held && v === "proposed",
        editingId: edit?.id,
        editBlock: q.question ? "asking" : edit ? "editing" : null,
        leaving: q.trayLeaving,
        ...flagRow(q.trayFlags, v),
      });
    }
    c.trays = trays;

    // Transcript tail: pending steers, then retry, then the live row (transcript.tsx:375-387).
    const last = chat.turns.at(-1);
    if (!last) return;
    const tail = [];
    for (const item of q.inbox) {
      if (item.delivery !== "steer") continue;
      const f = flagRow(item.flags, v);
      if (item.from && !isNow(v)) {
        tail.push({
          _qs: true,
          type: "qsReport",
          id: `p-${item.id}`,
          title: item.fromTitle,
          child: item.from,
          state: item.fromState ?? "done",
          held: q.held,
          ...f,
        });
      } else {
        tail.push({
          _qs: true,
          type: "qsUser",
          id: `p-${item.id}`,
          item: item.id,
          text: item.text,
          pending: isNow(v) || q.running,
          sticky: isNow(v),
          held: q.held && v === "proposed",
          ...f,
        });
      }
    }
    if (q.retry)
      tail.push({
        _qs: true,
        type: "qsLive",
        id: "qs-retry",
        text: q.retry[v],
        title: q.retry.reason,
      });
    if (q.running && q.live) tail.push({ _qs: true, type: "qsLive", id: "qs-live", text: q.live });
    if (q.failure && !q.running)
      tail.push({ _qs: true, type: "marker", id: "qs-fail", tone: "danger", text: q.failure });
    last.rows.push(...tail);
  }

  function sync(s, v) {
    for (const [id, chat] of Object.entries(s.chats)) if (chat.qs) syncChat(s, id, chat, v);
  }

  // A transition the real app shows for a moment (a row sending, cancelling, a tray leaving).
  const later = (s, v, ms, fn) =>
    setTimeout(() => {
      if (Mock.player.states[v] !== s) return;
      fn();
      sync(s, v);
      Mock.render({ keepScroll: true });
    }, ms);

  // ───────── Operations (server semantics per variant) ─────────

  // Steers join a live run at its next step: one user entry each (inbox.go:236-255). Now: each
  // entry is its own Turn, so its own section (turns.go:228-233). Legacy and proposed: it joins.
  function landSteers(s, v, h, flags, chatId = "main") {
    const q = s.chats[chatId].qs;
    const landing = q.inbox.filter((item) => item.delivery === "steer");
    q.inbox = q.inbox.filter((item) => item.delivery !== "steer");
    for (const item of landing) {
      const row = userRowFor(item, v, flags);
      if (isNow(v)) h.turn(s, [row], chatId);
      else h.push(s, row, chatId);
    }
    return landing.length;
  }

  // The end of a run, or inbox.deliver: the steers together, else the first queued (inbox.go:198-212).
  function dispatch(s, v, h, chatId = "main", flags) {
    const q = s.chats[chatId].qs;
    q.held = false;
    const steering = q.inbox.filter((item) => item.delivery === "steer");
    const next =
      steering.length > 0
        ? steering
        : q.inbox.filter((item) => item.delivery === "queue").slice(0, 1);
    if (next.length === 0) return false;
    q.inbox = q.inbox.filter((item) => !next.includes(item));
    if (isNow(v))
      next.forEach((item, i) =>
        h.turn(s, [userRowFor(item, v, i === 0 ? flags : undefined)], chatId),
      );
    else
      h.turn(
        s,
        next.map((item, i) => userRowFor(item, v, i === 0 ? flags : undefined)),
        chatId,
      );
    q.running = true;
    q.live = PLANNING;
    q.failure = null;
    return true;
  }

  function endRun(s, chatId = "main") {
    const q = s.chats[chatId].qs;
    q.running = false;
    q.stopping = false;
    q.live = null;
    q.retry = null;
    for (const turn of s.chats[chatId].turns) {
      for (const row of turn.rows) {
        if (row.type === "group" && row.live) settle(row, q.elapsed);
        if (row.type === "answer") row.streaming = false;
      }
    }
  }

  function finishStop(s, v, h) {
    const q = s.chats.main.qs;
    for (const turn of s.chats.main.turns) {
      for (const row of turn.rows) {
        for (const item of row.items ?? []) {
          if (item.status === "running") Object.assign(item, { status: "done", meta: "stopped" });
        }
      }
    }
    endRun(s);
    // Legacy: run.stop left the inbox and woke the chat (LH core/src/engine/runs.ts:231).
    // Now: runs.stop holds the inbox (runs.go:1054) until inbox.deliver or another send.
    if (old(v)) dispatch(s, v, h);
    else q.held = q.inbox.length > 0;
  }

  const queuedOf = (q) => q.inbox.filter((item) => item.delivery === "queue");

  const ops = {
    steer(s, v, h, id, instant = false) {
      const q = s.chats.main.qs;
      const item = q.inbox.find((i) => i.id === id);
      if (!item || item.rs) return;
      if (isNow(v)) {
        // The tray's Steer calls inbox.deliver: nothing starts while a run is live (inbox.go:73-87).
        if (q.running) {
          item.hover = true;
          item.flags = {
            now: "Steer called inbox.deliver, which starts nothing while the run is live: nothing happened",
          };
          return;
        }
        dispatch(s, v, h, "main", {
          now: "inbox.deliver started the waiting steers or the first message, not necessarily this one",
        });
        return;
      }
      if (!q.running) {
        item.delivery = "steer";
        dispatch(s, v, h);
        return;
      }
      if (instant) {
        item.delivery = "steer";
        return;
      }
      item.rs = "sending";
      later(s, v, 450, () => {
        delete item.rs;
        delete item.hover;
        item.delivery = "steer";
      });
    },
    remove(s, v, h, id) {
      const q = s.chats.main.qs;
      const item = q.inbox.find((i) => i.id === id);
      if (!item) return;
      const drop = () => {
        q.inbox = q.inbox.filter((i) => i !== item);
        if (q.edit?.id === id) q.edit = null;
        if (q.held && q.inbox.length === 0) q.held = false;
      };
      if (isNow(v) || item.delivery === "steer") return drop();
      item.rs = "cancelling";
      later(s, v, 600, () => {
        if (queuedOf(q).length === 1) {
          q.trayLeaving = true;
          later(s, v, 160, () => {
            q.trayLeaving = false;
            drop();
          });
        } else drop();
      });
    },
    move(s, v, h, id, step) {
      const q = s.chats.main.qs;
      const list = queuedOf(q);
      const at = list.findIndex((i) => i.id === id);
      const other = list[at + step];
      if (at < 0 || !other) return;
      list[at].rs = isNow(v) ? "moving" : "sending";
      later(s, v, 350, () => {
        const a = q.inbox.indexOf(list[at]);
        const b = q.inbox.indexOf(other);
        [q.inbox[a], q.inbox[b]] = [q.inbox[b], q.inbox[a]];
        delete list[at].rs;
      });
    },
    edit(s, v, h, id) {
      const q = s.chats.main.qs;
      const item = q.inbox.find((i) => i.id === id);
      if (!item || q.edit) return;
      const c = s.chats.main.composer;
      q.stash = c.text ?? "";
      q.notice = null;
      q.edit = { id, delivery: item.delivery };
      // No hold on the new server, and the watch clips each waiting text at 1 KB (watch.go:151-161).
      c.text = isNow(v) && item.clipped ? item.text.slice(0, 1024) : item.text;
    },
    cancelEdit(s) {
      const q = s.chats.main.qs;
      if (!q.edit) return;
      s.chats.main.composer.text = q.stash;
      q.edit = null;
      q.stash = "";
      q.composerFlag = null;
    },
    saveEdit(s, v, h, text, alt) {
      const q = s.chats.main.qs;
      const item = q.inbox.find((i) => i.id === q.edit.id);
      if (!item)
        q.notice = isNow(v)
          ? "That message was already sent."
          : "That message is no longer queued.";
      else {
        if (isNow(v) && item.clipped)
          item.flags = { now: "Saved the clipped 1 KB text: the rest of the message is gone" };
        item.text = text;
        delete item.clipped;
        if (alt) item.delivery = item.delivery === "steer" ? "queue" : "steer";
      }
      s.chats.main.composer.text = q.stash;
      q.stash = "";
      q.edit = null;
      q.composerFlag = null;
    },
    stop(s, v, h) {
      const q = s.chats.main.qs;
      if (!q.running || q.stopping) return;
      q.stopping = true;
      later(s, v, 900, () => finishStop(s, v, h));
    },
  };

  // Enter in the composer (key-bindings.ts:137-185; legacy composer-keys.ts:44-184).
  function send(s, text, v, h, { chatId, alt, empty }) {
    const q = s.chats[chatId].qs;
    if (!q) {
      if (text) h.turn(s, [{ type: "user", text }], chatId);
      return;
    }
    if (q.edit) {
      if (text) ops.saveEdit(s, v, h, text, alt);
      return;
    }
    if (empty) {
      // Legacy steered the first queued message from an empty composer; now steerQueued is false (composer.tsx:341).
      const first = queuedOf(q).find((item) => !item.rs);
      if (!isNow(v) && !q.question && first) ops.steer(s, v, h, first.id);
      return;
    }
    q.notice = null;
    const pref = isNow(v) ? "steer" : q.pref;
    const delivery = alt ? (pref === "steer" ? "queue" : "steer") : pref;
    q.inbox.push({ id: h.uid("m"), text, delivery: q.running ? delivery : "steer" });
    // Idle or held: sending lifts the hold and starts with every waiting steer (inbox.go:143-174).
    if (!q.running) dispatch(s, v, h, chatId);
  }

  function escape(s, v, h) {
    const q = s.chats.main.qs;
    if (q.edit) ops.cancelEdit(s);
    else ops.stop(s, v, h);
  }

  // ───────── Scenario wrapper ─────────

  const withSync =
    (fn, at) =>
    (...args) => {
      fn(...args);
      sync(args[0], args[at]);
    };

  const scenario = (def) => {
    const actions = {
      "qs-steer": (s, arg, v, h) => ops.steer(s, v, h, arg),
      "qs-deliver": (s, arg, v, h) => ops.steer(s, v, h, arg),
      "qs-remove": (s, arg, v, h) => ops.remove(s, v, h, arg),
      "qs-up": (s, arg, v, h) => ops.move(s, v, h, arg, -1),
      "qs-down": (s, arg, v, h) => ops.move(s, v, h, arg, 1),
      "qs-edit": (s, arg, v, h) => ops.edit(s, v, h, arg),
      "qs-cancel-edit": (s) => ops.cancelEdit(s),
      "qs-stop": (s, arg, v, h) => ops.stop(s, v, h),
      stop: (s, arg, v, h) => ops.stop(s, v, h),
      "qs-send-now": (s, arg, v, h) => dispatch(s, v, h),
      ...def.actions,
    };
    Mock.scenario({
      ...def,
      area: AREA,
      initial: (v, h) => {
        const s = def.initial(v, h);
        sync(s, v);
        return s;
      },
      steps: def.steps.map((step) => ({
        ...step,
        do(s, v, h) {
          step.do?.(s, v, h);
          sync(s, v);
        },
      })),
      actions: Object.fromEntries(
        Object.entries(actions).map(([name, fn]) => [name, withSync(fn, 2)]),
      ),
      onSend: withSync(def.onSend ?? send, 2),
      onEscape: withSync(escape, 1),
    });
  };

  // ───────── Row renderers ─────────

  const queueRow = (item, index, items, tray, v) => {
    const now = isNow(v);
    const editing = tray.editingId === item.id;
    const busy = item.rs === "sending" || item.rs === "cancelling" || item.rs === "moving";
    const failed = item.rs === "failed";
    let status = "";
    if (item.rs === "cancelling") status = '<p class="qs-status" role="status">Cancelling…</p>';
    if (failed)
      status = `<p class="qs-status ${now ? "" : "alert"}" role="alert">${esc(item.msg)}</p>`;
    const button = (glyph, label, action, title, disabledReason, disabled = false) =>
      `<button class="qs-ghost" ${disabled ? 'aria-disabled="true"' : `data-action="${action}" data-arg="${esc(item.id)}"`} aria-label="${esc(label)}" title="${esc(disabledReason ?? title ?? label)}">${icon(glyph, 16)}</button>`;
    let actions = "";
    if (!editing && !busy) {
      const reason =
        tray.editBlock === "editing" ? "Finish editing the queued message first." : undefined;
      actions += button(
        "pencil",
        old(v) ? "Edit queued message" : "Edit Queued Message",
        "qs-edit",
        undefined,
        reason,
        tray.editBlock != null,
      );
      if (tray.held)
        actions += button(
          "arrow-up",
          "Send Now",
          "qs-send-now",
          "Starts the next turn with what's waiting",
        );
      else if (old(v))
        actions += button("arrow-up", "Steer", "qs-steer", "Sends without stopping the agent");
      else
        actions += button(
          "return",
          "Steer",
          now ? "qs-deliver" : "qs-steer",
          "Sends without stopping the agent",
        );
      if (index > 0) actions += button("arrow-up", "Move Up", "qs-up");
      if (index < items.length - 1) actions += button("arrow-down", "Move Down", "qs-down");
      actions += button(
        "trash",
        old(v) ? "Remove queued message" : "Remove Queued Message",
        "qs-remove",
      );
    }
    const primary = now
      ? '<div class="qs-qprimary" data-slot="row-primary">'
      : `<div class="qs-qprimary" data-slot="row-primary" data-item="${esc(item.id)}" tabindex="${index === 0 ? 0 : -1}" aria-keyshortcuts="ArrowUp ArrowDown Alt+ArrowUp Alt+ArrowDown Enter Space ArrowRight Escape Meta+Backspace" aria-description="Enter steers. Space or Right Arrow edits. Option+Up Arrow or Option+Down Arrow moves. Command+Backspace removes. Escape returns to the composer.">`;
    const cls = [
      "qs-qrow",
      editing && "qs-sel",
      item.hover && "qs-hover",
      failed && "qs-failed",
      !now && item.focus && "qs-focus",
    ]
      .filter(Boolean)
      .join(" ");
    let html = `<div class="${cls}" role="listitem" data-queue-row="${esc(item.id)}">${primary}<span class="qs-qbody" data-slot="row-body"><span class="qs-qpreview" title="${esc(item.text)}">${esc(item.text)}</span>${status}</span></div>${actions ? `<span class="qs-qactions" data-slot="row-actions">${actions}</span>` : ""}</div>`;
    const f = item.flags?.[v];
    if (f)
      html = `<div class="${v === "proposed" ? "flag-good" : "flag"}">${html}<div class="annot ${v === "proposed" ? "good" : ""}" style="padding:0 6px 4px">${esc(f)}</div></div>`;
    return html;
  };

  Mock.rows.qsTray = (row, ctx) => {
    const v = ctx.variant;
    const now = isNow(v);
    const n = row.count;
    const title = `${n} queued ${n === 1 ? "message" : "messages"}`;
    const hint = row.held
      ? '<span class="qs-hint qs-warn"> · Held until your next message</span>'
      : row.hint
        ? `<span class="qs-hint" ${now ? "" : "data-needs-empty"}> · Enter to steer</span>`
        : "";
    const head = now
      ? `<div class="qs-thead now"><span class="qs-ttitle">${title}</span>${hint}</div>`
      : `<div class="qs-thead"><span class="qs-ttitle">${title}${hint}</span></div>`;
    const list =
      row.items.map((item, i) => queueRow(item, i, row.items, row, v)).join("") +
      (row.more ? `<div class="qs-more">${esc(row.more)}</div>` : "");
    return `<section class="tray qs-tray ${now ? "now" : ""} ${row.leaving ? "qs-leave" : ""}" data-slot="tray" data-queued aria-label="Queued messages">${head}<div class="qs-scroll" data-nyte-scrollport><div role="list" aria-label="Queued messages" class="qs-list ${now ? "now" : ""}">${list}</div></div></section>`;
  };

  Mock.rows.qsUser = (row) => {
    const title = row.pending ? ' title="Lands at the next response"' : "";
    const held = row.held
      ? `<div class="qs-heldline"><span class="qs-warn">Held until your next message</span><button class="qs-link" data-action="qs-send-now">Send Now</button><button class="qs-link" data-action="qs-remove" data-arg="${esc(row.item)}">Remove</button></div>`
      : "";
    const inner = `<div class="user-row" data-sticky-user-message${title}><div class="bubble ${row.pending ? "pending" : ""}">${esc(row.text)}</div>${held}</div>`;
    return row.sticky ? `<div class="user-sticky qs-steered-now">${inner}</div>` : inner;
  };

  Mock.rows.qsReport = (row) =>
    `<div class="tline clickable qs-report" data-action="open-chat" data-arg="${esc(row.child)}"><span class="verb ${row.state === "failed" ? "qs-failed-verb" : ""}">${row.state === "failed" ? "Failed" : "Done"}</span><span class="qs-agentlink">${icon("agent", 14)}${esc(row.title)}</span>${row.held ? '<span class="meta qs-warn">· Held until your next message</span>' : ""}</div>`;

  Mock.rows.qsAnswered = (row) =>
    `<div class="tline"><span class="verb">Answered</span><span class="target">${esc(row.label)}</span><span class="meta">· after the agent moved on</span></div>`;

  Mock.rows.qsLive = (row) =>
    `<div class="marker" role="status" ${row.title ? `title="${esc(row.title)}"` : ""}><span class="shimmer">${esc(row.text)}</span></div>`;

  Mock.rows.qsAgent = (row) =>
    `<button class="qs-agent" data-action="open-chat" data-arg="${esc(row.child)}" data-subagent-row="${esc(row.child)}"><span class="ind">${row.state === "working" ? icon("loader", 14, "spin") : icon("circle-check", 14)}</span><span class="tx"><span class="t">${esc(row.title)}</span><span class="s ${row.state === "working" ? "shimmer" : ""}">${esc(row.words)}</span></span>${row.meta ? `<span class="m">${esc(row.meta)}</span>` : ""}</button>`;

  Mock.rows.qsCard = (row) =>
    `<section class="tray qs-tray now qs-cq" aria-label="${esc(row.label ?? "Questions")}"><div class="qs-cq-in"><div class="qs-cq-kicker">${esc(row.kicker)}</div><div class="qs-cq-text">${esc(row.text)}</div>${(
      row.options ?? []
    )
      .map(
        (o) =>
          `<button class="qs-cq-opt" data-action="qs-answer" data-arg="${esc(o.value)}"><span class="qs-radio"></span><span><span class="l">${esc(o.label)}</span>${o.detail ? `<span class="d">${esc(o.detail)}</span>` : ""}</span></button>`,
      )
      .join(
        "",
      )}<div class="qs-cq-actions">${(row.buttons ?? []).map((b) => `<button class="qs-pill ${b.primary ? "primary" : ""}" data-action="${esc(b.action)}" data-arg="${esc(b.arg ?? "")}">${esc(b.label)}</button>`).join("")}</div></div></section>`;

  // ───────── Composer decoration and tray keyboard ─────────

  const trayShown = new Map();

  function decorate() {
    const sc = Mock.scenarios.find((x) => x.id === Mock.player.id);
    if (!sc || sc.area !== AREA) return;
    for (const win of document.querySelectorAll("[data-win]")) {
      if (win.dataset.qsDone) continue;
      win.dataset.qsDone = "1";
      win.classList.add("qs-on");
      const v = win.dataset.win;
      const s = Mock.player.states[v];
      if (!s) continue;
      for (const pane of win.querySelectorAll("[data-pane]")) {
        const qc = s.chats[pane.dataset.pane]?.qsc;
        const comp = pane.querySelector(".composer");
        if (!qc || !comp) continue;
        const text = comp.querySelector("[data-composer]").value.trim();
        comp.dataset.running = String(qc.running);
        comp.querySelector(".send")?.classList.add("qs-hide"); // kept: kit.js reads it on input
        const acts = document.createElement("span");
        acts.className = "qs-acts";
        const stop = qc.running
          ? `<button type="button" class="qs-solid qs-stop" data-action="qs-stop" data-testid="stop-button" aria-label="${qc.stopLabel}" title="${qc.stopLabel} (Esc)" ${qc.stopping ? 'aria-busy="true"' : ""}>${qc.stopping ? icon("loader", 16, "spin") : icon("square", 16)}</button>`
          : "";
        const send = `<button type="submit" class="qs-solid qs-send ${text ? "" : "qs-dis"}" data-action="composer-button" data-testid="send-button" aria-label="${esc(qc.sendLabel)}" title="${esc(text ? qc.sendTitle : "Write a message first")}" data-title="${esc(qc.sendTitle)}" ${qc.running && !text ? "hidden" : ""}>${icon("arrow-up", 16)}</button>`;
        acts.innerHTML = stop + send;
        comp.append(acts);
        if (qc.editing || qc.notice) comp.classList.add("qs-card");
        if (qc.notice)
          comp.insertAdjacentHTML(
            "afterbegin",
            `<div class="qs-note" role="alert">${esc(qc.notice)}</div>`,
          );
        if (qc.editing) {
          comp.insertAdjacentHTML(
            "afterbegin",
            `<div class="qs-editing">${icon("pencil", 14)}<span role="status">Editing queued message</span><button type="button" class="qs-xs" data-action="qs-cancel-edit" aria-label="${qc.cancelLabel}" title="Cancel Editing (Esc)">${icon("x", 12)}</button></div>`,
          );
        }
        if (qc.flag) {
          comp.classList.add(qc.flagGood ? "qs-cflag-good" : "qs-cflag");
          comp.insertAdjacentHTML(
            "afterend",
            `<div class="annot ${qc.flagGood ? "good" : ""}">${esc(qc.flag)}</div>`,
          );
        }
      }
      const key = `${Mock.player.id}:${v}`;
      const tray = win.querySelector(".qs-tray[data-queued]");
      if (tray && trayShown.get(key) === false && !isNow(v)) tray.classList.add("qs-enter");
      trayShown.set(key, !!tray);
    }
  }
  new MutationObserver(decorate).observe(document.getElementById("bench"), {
    childList: true,
    subtree: true,
  });

  document.addEventListener("input", (event) => {
    const ta = event.target.closest?.("[data-composer]");
    const win = ta?.closest(".qs-on");
    if (!win) return;
    const comp = ta.closest(".composer");
    const send = comp.querySelector(".qs-send");
    const text = ta.value.trim();
    if (send) {
      send.hidden = comp.dataset.running === "true" && !text;
      send.classList.toggle("qs-dis", !text);
      send.title = text ? send.dataset.title : "Write a message first";
    }
    for (const hint of win.querySelectorAll(".qs-hint[data-needs-empty]")) hint.hidden = !!text;
  });

  // Legacy tray rows: roving focus, Option+Up/Down, Enter, Space or Right, Command+Backspace, Escape
  // (legacy composer-queue.tsx:190-268). Now's rows take no focus at all.
  window.addEventListener(
    "keydown",
    (event) => {
      const primary = event.target.closest?.(".qs-qprimary[data-item]");
      if (!primary) return;
      const win = primary.closest("[data-win]");
      const v = win.dataset.win;
      const s = Mock.player.states[v];
      const h = Mock.helpers;
      const id = primary.dataset.item;
      const rows = [...win.querySelectorAll(".qs-qprimary[data-item]")];
      const at = rows.indexOf(primary);
      let refocus = id;
      if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        rows[at + (event.key === "ArrowUp" ? -1 : 1)]?.focus();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        win.querySelector("[data-composer]")?.focus();
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown")
        ops.move(s, v, h, id, event.key === "ArrowUp" ? -1 : 1);
      else if (event.key === "Enter" && !event.repeat) ops.steer(s, v, h, id);
      else if (event.key === " " || event.key === "ArrowRight") {
        ops.edit(s, v, h, id);
        refocus = null;
      } else if (
        (event.key === "Backspace" && event.metaKey) ||
        (event.key === "Delete" && event.ctrlKey)
      )
        ops.remove(s, v, h, id);
      else return;
      event.preventDefault();
      event.stopPropagation();
      sync(s, v);
      Mock.render({ keepScroll: true });
      if (refocus)
        setTimeout(
          () =>
            document
              .querySelector(`[data-win="${v}"] .qs-qprimary[data-item="${refocus}"]`)
              ?.focus(),
          380,
        );
      else document.querySelector(`[data-win="${v}"] [data-composer]`)?.focus();
    },
    true,
  );

  // ───────── Scenarios ─────────

  // QS1 ─ Steer while the reply streams
  scenario({
    id: "qs-steer-streaming",
    code: "QS1",
    title: "Steer while the reply streams",
    blurb:
      "The agent is mid-step, streaming text. The owner types a correction and presses Enter. The steer waits as a grey bubble and joins the run when the step ends. Type in the composer: Enter steers, ⌘/Alt+Enter queues, Esc stops.",
    initial: (v, h) => {
      const s = setup(h, { title: "Keep pinned chats visible", elapsed: "Worked for 41s" });
      h.turn(s, [
        { type: "user", text: "Check the archive and search results too." },
        group("g1", "Checking archived chats", [
          tool("Read", "chat-pages.ts"),
          tool("Searched", '"dedupeById"', { icon: "search", meta: "3 results" }),
        ]),
        answer("I’ll check how search results and archived chats handle duplicate IDs.", {
          id: "a1",
          streaming: true,
        }),
      ]);
      return s;
    },
    steps: [
      {
        title: "Reply streams, composer empty",
        notes: {
          all: "<p>While the draft is empty only <b>Stop</b> shows. The placeholder says what Enter will do: <i>Steer without stopping</i>.</p>",
          legacy:
            "<p>Stop: <code>square</code>, aria “Stop response”, title “Stop response (Esc)” (legacy composer-frame.tsx:650-679).</p>",
          now: "<p>Same structure, title-cased: “Stop Response (Esc)” (composer.tsx:681-695).</p>",
          proposed: "<p>Keep the current controls.</p>",
        },
      },
      {
        title: "Type a correction",
        do(s) {
          s.chats.main.composer.text = "Skip pinned chats, those already dedupe.";
        },
        notes: {
          all: "<p>Send appears beside Stop, 8px apart (<code>!running || hasSubmission</code>). Hover it: “Steer (Enter) · Queue (⌘Enter)”. Shift+Enter is a newline.</p>",
        },
      },
      {
        title: "Press Enter: the steer waits",
        do(s, v, h) {
          s.chats.main.composer.text = "";
          s.chats.main.qs.inbox.push({
            id: h.uid("m"),
            delivery: "steer",
            text: "Skip pinned chats, those already dedupe.",
            flags: {
              now: "Pending steer is sticky (userSticky): it scrolls over the turn's prompt",
              proposed: "Tail row, never sticks (legacy transcript-rows.ts:459-469)",
            },
          });
        },
        notes: {
          all: "<p>The bubble rises in (4px, 200ms ease-out) with its text in tertiary. Hover: “Lands at the next response”. It sits before the live row.</p>",
          legacy:
            "<p>A tail <code>prompt</code> row, grouped OUTSIDE any turn, so it never sticks.</p>",
          now: "<p>Wrapped in <code>steeredItem</code> + <code>userSticky</code> (transcript.tsx:190-198): 10px extra padding, and it sticks to the top over the turn's own prompt when you scroll.</p>",
          proposed:
            "<p>Not sticky, one 10px inset like legacy. Reports and held messages are not drawn as this bubble (QS4, QS9).</p>",
        },
      },
      {
        title: "Step ends, the steer lands",
        do(s, v, h) {
          h.find(s, "a1").streaming = false;
          settle(h.find(s, "g1"), "Worked for 9s");
          landSteers(s, v, h, {
            now: "Opens a new turn section: remounts (steer:→prompt:), 14px gap, the live row and Files Changed move to it",
            proposed: "Joins the running turn in place: same row, 8px gap",
          });
          h.push(
            s,
            group("g2", "Skipping pinned chats", [
              tool("Edited", "chat-pages.ts", {
                icon: "pencil",
                add: 6,
                del: 2,
                status: "running",
              }),
            ]),
            "main",
          );
        },
        notes: {
          all: "<p>The native loop takes steers once per step, after the step's calls resolve (packages/agent/src/api/loop.ts:134-146).</p>",
          legacy:
            "<p>The same row turns primary and stays in the running turn, between its step groups. Row identity kept (transcript.md rule 19).</p>",
          now: "<p>The server makes every user entry its own <code>Turn</code> (turns.go:228-233), so the steer becomes a new <code>&lt;section&gt;</code>: the grey row unmounts and a new one mounts, the gap grows from 8 to 14px.</p>",
          proposed:
            "<p>Fold a turn whose <code>run</code> equals the previous turn's into that turn as a mid-turn prompt (transcriptTurns); keep the key <code>prompt:{id}</code> for pending and landed alike; hand the sticky prompt over.</p>",
        },
      },
      {
        title: "Turn ends",
        do(s, v, h) {
          endRun(s);
          h.push(
            s,
            answer(
              "Done. `displayChats` now skips pinned chats when it merges archive and search pages, since `pinnedById` already dedupes them.\n\n- Archived duplicates no longer overwrite newer titles.\n- Search results keep their rank order.",
            ),
            "main",
          );
          h.push(s, { type: "actions", time: "now" }, "main");
          h.push(
            s,
            {
              type: "files",
              files: [
                { name: "chat-pages.ts", add: 18, del: 6 },
                { name: "chat-pages.test.ts", add: 24, del: 3 },
              ],
            },
            "main",
          );
        },
        notes: {
          legacy:
            "<p>The Files Changed row belongs to the turn's opening prompt; a joining prompt doesn't move it.</p>",
          now: "<p>The answer, actions and Files Changed hang off the steer's section; the opening prompt's section ends at “Worked for 9s”.</p>",
          proposed: "<p>One turn, one Files Changed card, under the whole run.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Pending steer sticks</b> to the top in Now (transcript.tsx:194). Legacy tail rows never stuck.</li><li><b>A landed steer opens a new section</b> (a server Turn per user entry + transcript-turns.ts:131), so it remounts, the gap jumps 8→14px and the live row and changes card move.</li><li>Copy and controls (placeholder, Stop + Send, tooltips) match legacy apart from title case.</li></ol>",
    refs: [
      "apps/desktop/src/renderer/chat/transcript.tsx:188-198, 292-305, 375, 402",
      "apps/desktop/src/renderer/chat/user-message.stylex.ts:65-92",
      "apps/desktop/src/renderer/composer/key-bindings.ts:137-185",
      "apps/desktop/src/renderer/composer/composer.tsx:680-712",
      "packages/sdk/src/view/transcript-turns.ts:117-191",
      "server/chats/turns.go:228-233",
      "server/chats/runs.go:1308-1322",
      "legacy apps/app/src/chat/transcript/transcript-rows.ts:215-226, 459-469",
    ],
  });

  // QS2 ─ Steer or queue while a tool runs
  scenario({
    id: "qs-steer-queue-tool",
    code: "QS2",
    title: "Steer or queue while a tool runs",
    blurb:
      "Tests are running. ⌘Enter queues a follow-up for the next turn; Enter steers. The steer waits for the open tool call to return, then joins; the queued message starts its own turn when the run ends.",
    initial: (v, h) => {
      const s = setup(h, { title: "Keep pinned chats visible", elapsed: "Worked for 1m 12s" });
      h.turn(s, [
        { type: "user", text: "Make the sidebar keep pinned chats visible when older pages load." },
        group("g1", "Running the sidebar tests", [
          tool("Read", "sidebar/pinned.ts"),
          tool("Edited", "sidebar/archive.ts", { icon: "pencil", add: 12, del: 4 }),
          run("pnpm test --filter sidebar", { id: "t1", status: "running", meta: "42s" }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "Tests are running",
        notes: {
          all: "<p>A tool call is open. Nothing the owner sends reaches the model until its result is in.</p>",
        },
      },
      {
        title: "⌘Enter queues a follow-up",
        do(s, v, h) {
          const q = s.chats.main.qs;
          q.inbox.push({
            id: h.uid("m"),
            delivery: "queue",
            text: "Once tests pass, also capture dark mode screenshots for the model picker popover.",
          });
          q.trayFlags = {
            now: "Pops in with no motion and no height spring (TraySurface, queued-tray.tsx:184)",
            proposed: "Ported Tray: 4px rise + scale .99, 150ms quint; spring height",
          };
        },
        notes: {
          all: "<p>Header “1 queued message · Enter to steer”. Row actions appear on hover.</p>",
          legacy:
            "<p>The tray enters with y 4→0, scale .99→1, 150ms <code>cubic-bezier(.16,1,.3,1)</code>, anchored at the bottom (trays/tray.tsx:171-187). Step back and forward to see it.</p>",
          now: "<p>Drawn with <code>TraySurface</code>, outside any AnimatePresence: it appears and disappears in one frame.</p>",
        },
      },
      {
        title: "Enter steers",
        do(s, v, h) {
          s.chats.main.qs.trayFlags = null;
          s.chats.main.qs.inbox.push({
            id: h.uid("m"),
            delivery: "steer",
            text: "Use --reporter=dot, the output is huge.",
            flags: { now: "Sticky pending bubble" },
          });
        },
        notes: {
          all: "<p>The steer can't land while the call is open: <code>takeRead</code> lands steers only with no open call (runs.go:833-841). Legacy did the same (boundary after the tool batch).</p>",
        },
      },
      {
        title: "Tests finish, the steer joins",
        do(s, v, h) {
          Object.assign(h.find(s, "t1"), { status: "done", meta: "42s" });
          settle(h.find(s, "g1"), "Worked for 48s");
          landSteers(s, v, h, {
            now: "New turn section for a steer that joined the same run",
            proposed: "Joins the running turn",
          });
          h.push(
            s,
            group("g2", "Re-running with the dot reporter", [
              run("pnpm test --filter sidebar --reporter=dot", { status: "running", meta: "11s" }),
            ]),
            "main",
          );
        },
        notes: {
          all: "<p>The queued message stays in the tray: a queued message waits for the run to end.</p>",
        },
      },
      {
        title: "Run ends, the queued message starts",
        do(s, v, h) {
          endRun(s);
          h.push(
            s,
            answer(
              "All 38 sidebar tests pass. Pinned chats now stay at the top when pages 2 and 3 load.",
            ),
            "main",
          );
          h.push(s, { type: "actions", time: "now" }, "main");
          dispatch(s, v, h);
        },
        notes: {
          all: "<p>One queued message per run: it lands as the next turn's prompt and sticks. The tray empties.</p>",
          legacy: "<p>The tray plays its exit (opacity 0, y 4, scale .99).</p>",
          now: "<p>The tray vanishes at once.</p>",
        },
      },
    ],
    findings:
      "<ol><li>Steer timing matches legacy: after the open tool returns, never mid-call.</li><li>The queued tray has no enter/exit motion or height spring in Now.</li><li>A landed steer splits the turn (see QS1).</li></ol>",
    refs: [
      "server/chats/runs.go:833-841, 878-884",
      "server/chats/inbox.go:143-212",
      "apps/desktop/src/renderer/composer/queued-tray.tsx:183-268",
      "apps/desktop/src/renderer/shared/tray-surface.tsx:44-56",
      "legacy apps/app/src/chat/trays/tray.tsx:171-201, 243-271",
    ],
  });

  // QS3 ─ Steer while waiting on a subagent
  const childChat = (h, title, task, rows, running = true) => ({
    title,
    parent: "main",
    running,
    turns: [
      { id: h.uid("t"), rows: [{ id: h.uid(), type: "user", text: task, sticky: false }, ...rows] },
    ],
    composer: { text: "", running },
  });

  scenario({
    id: "qs-steer-subagent-wait",
    code: "QS3",
    title: "Steer while waiting on a subagent",
    blurb:
      "The parent delegated an audit and waits for it. The owner steers. Legacy ended the wait on owner input, so the steer landed within a second; now it waits out the subagent's whole run. Click the agent row to follow the child.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Make archived chats searchable",
        elapsed: "Worked for 3m 40s",
        sidebar: [
          {
            id: "child",
            title: "Audit archive search",
            child: true,
            status: "running",
            meta: "now",
          },
        ],
        extraChats: {
          child: childChat(
            h,
            "Audit archive search",
            "Find every place archived chats are filtered out of search and list them with file:line.",
            [
              group("cg1", "Searching for archive filters", [
                tool("Searched", '"archived" in packages/sdk/src', {
                  icon: "search",
                  meta: "11 results",
                }),
                tool("Read", "chat-list/filters.ts"),
                tool("Read", "search/search-index.ts", { status: "running" }),
              ]),
            ],
          ),
        },
      });
      h.turn(s, [
        {
          type: "user",
          text: "Make archived chats searchable, but keep pinned chats out of archive results.",
        },
        group("g1", "", [tool("Read", "search/search-index.ts")], {
          live: false,
          verb: "Worked for 6s",
        }),
        {
          id: "ag",
          type: "qsAgent",
          child: "child",
          title: "Audit archive search",
          state: "working",
          words: "Working",
          meta: "1m 12s",
        },
      ]);
      return s;
    },
    steps: [
      {
        title: "Parent waits on the subagent",
        notes: {
          all: "<p>A waited <code>delegate</code> call is open until the child's run ends. The live row stays quiet because the running agent row already says what it waits on (waitingLabel, transcript-turns.ts:72-86). Click the row to open the child. (The agent row is drawn simply; the Subagents area has the full card.)</p>",
        },
      },
      {
        title: "Owner steers",
        do(s, v, h) {
          s.chats.main.qs.inbox.push({
            id: h.uid("m"),
            delivery: "steer",
            text: "Also check the command palette, it filters archived chats on its own.",
            flags: {
              now: "Waits out the subagent's whole run: the open delegate call blocks runs.take, and Await watches only the child",
              proposed: "Server ends the wait on an owner steer, as legacy untilInput did",
            },
          });
        },
        notes: {
          legacy:
            "<p>Admitting an owner message called <code>waits.inputAdmitted</code>, which ended the subagent wait with “is still working” (LH plugin/src/subagents.ts:143-147, 491-497).</p>",
          now: "<p><code>Await</code> waits on <code>store.WatchChat(delegated.Chat)</code> only (delegate.go:62-84); <code>takeRead</code> refuses to land with a call open (runs.go:833-841).</p>",
          proposed:
            "<p>In <code>Await</code>/<code>AwaitSubagent</code>, also watch the parent: on an owner steer (<code>From == nil</code>) answer like the timeout branch (subagents.go:107-121). The child carries on in the background and reports later.</p>",
        },
      },
      {
        title: "A second later",
        do(s, v, h) {
          const ag = h.find(s, "ag");
          ag.meta = "1m 13s";
          if (isNow(v)) return;
          ag.words = "Working · reports when done";
          landSteers(s, v, h, { proposed: "Landed a second after it was sent" });
          h.push(
            s,
            group("g2", "Checking the command palette", [
              tool("Read", "command-palette/filter.ts", { status: "running" }),
            ]),
            "main",
          );
        },
        notes: {
          legacy:
            "<p>The delegate call answered “still working”, the batch closed, and the boundary landed the steer. The parent kept working beside its child.</p>",
          now: "<p>Nothing moves. The bubble keeps saying “Lands at the next response” while the next response is minutes away.</p>",
          proposed: "<p>As legacy. The agent row says the child carries on and will report.</p>",
        },
      },
      {
        title: "Subagent finishes (3m 10s)",
        do(s, v, h) {
          Object.assign(h.find(s, "ag"), { state: "done", words: "Done", meta: "3m 10s" });
          const child = s.chats.child;
          child.running = false;
          child.composer.running = false;
          settle(h.find(s, "cg1"), "Worked for 3m 10s");
          child.turns[0].rows.push({
            id: h.uid(),
            type: "answer",
            md: "Found 4 places that drop archived chats from search:\n\n1. `search/search-index.ts:88` skips `archived` rows when indexing.\n2. `chat-list/filters.ts:41` filters them before ranking.\n3. `command-palette/filter.ts:23` has its own `!chat.archived`.\n4. `sidebar/lists.tsx:299` hides them from the count.",
          });
          s.sidebar.find((r) => r.id === "child").status = undefined;
          if (isNow(v)) {
            landSteers(s, v, h, {
              now: "Lands 3 minutes late, after the delegate result, as a new turn section",
            });
            h.push(
              s,
              group("g2", "Checking the command palette", [
                tool("Read", "command-palette/filter.ts", { status: "running" }),
              ]),
              "main",
            );
          } else {
            h.push(
              s,
              {
                type: "qsReport",
                child: "child",
                title: "Audit archive search",
                state: "done",
                ...flagRow(
                  { proposed: "The report arrives as its own line and opens the child" },
                  v,
                ),
              },
              "main",
            );
          }
        },
        notes: {
          legacy:
            "<p>The backgrounded child's report arrived later as a message and drew as <code>SubagentReportLine</code>: “Done ⟨agent⟩ Audit archive search”.</p>",
          now: "<p>The delegate call returns with the report as its result, and only then does <code>runs.take</code> land the steer.</p>",
        },
      },
    ],
    findings:
      "<ol><li><b>Server root cause:</b> a waited delegate/await keeps its call open; steers land only with no open call, and the wait never watches the parent's inbox. Legacy ended the wait on owner input.</li><li>While it waits, Now's bubble promises “Lands at the next response”.</li><li>Not drawn: if a background child already reported, a later <code>await</code> returns the report again (subagents.go:59-80).</li></ol>",
    refs: [
      "server/chats/delegate.go:62-84",
      "server/chats/subagents.go:52-123",
      "server/chats/runs.go:833-841, 878-884",
      "packages/agent/src/api/loop.ts:134-146",
      "legacy LH plugin/src/subagents.ts:143-147, 250-259, 491-497",
      "legacy LH core/src/engine/admission.ts:825-834",
    ],
  });

  // QS4 ─ A background subagent's report arrives
  const REPORT =
    "Cold start median is 1.84 s over 20 runs. 62% of it is the preload of the terminal engine (ghostty-vt, 1.1 s). Lazy-loading it on first terminal open should save about 0.7 s; nothing else in the preload is over 80 ms.";
  scenario({
    id: "qs-report",
    code: "QS4",
    title: "A background subagent's report arrives",
    blurb:
      "The parent delegated a benchmark in the background and kept working. The child's report reaches the parent's inbox as a steer with <code>from</code> set. Legacy drew it as a report line; now draws it as the owner's own message.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Profile cold start",
        elapsed: "Worked for 2m 58s",
        sidebar: [
          {
            id: "bench",
            title: "Benchmark Electron cold start",
            child: true,
            status: "running",
            meta: "now",
          },
        ],
        extraChats: {
          bench: childChat(
            h,
            "Benchmark Electron cold start",
            "Measure cold start over 20 runs and break it down by phase.",
            [
              group("bg1", "Timing 20 launches", [
                run("node scripts/cold-start.mjs --runs 20", { status: "running", meta: "1m 40s" }),
              ]),
            ],
          ),
        },
      });
      h.turn(s, [
        { type: "user", text: "Profile cold start and fix the slowest part." },
        {
          id: "ag",
          type: "qsAgent",
          child: "bench",
          title: "Benchmark Electron cold start",
          state: "working",
          words: "Working",
          meta: "background",
        },
        group("g1", "Reading the preload", [
          tool("Read", "apps/desktop/src/main/preload.ts"),
          tool("Searched", '"ghostty"', {
            id: "srch",
            icon: "search",
            meta: "7 results",
            status: "running",
          }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "Parent works, child benchmarks",
        notes: {
          all: "<p>The delegate call returned at once (background), so the parent keeps going. Click the agent row to follow the child.</p>",
        },
      },
      {
        title: "Child finishes, its report waits",
        do(s, v, h) {
          Object.assign(h.find(s, "ag"), { state: "done", words: "Done", meta: "2m 31s" });
          s.chats.bench.running = false;
          s.chats.bench.composer.running = false;
          settle(h.find(s, "bg1"), "Worked for 2m 31s");
          s.chats.bench.turns[0].rows.push({ id: h.uid(), type: "answer", md: REPORT });
          s.sidebar.find((r) => r.id === "bench").status = undefined;
          s.chats.main.qs.inbox.push({
            id: h.uid("m"),
            delivery: "steer",
            from: "bench",
            fromTitle: "Benchmark Electron cold start",
            text: REPORT,
            flags: {
              now: "The child's report drawn as MY pending message, sticky, “Lands at the next response” (chat-screen.tsx:247 ignores from)",
              proposed: "Report line: Done ⟨agent⟩ title, opens the child",
            },
          });
        },
        notes: {
          all: "<p><code>reportToParent</code> enqueues <code>{delivery: steer, text: report, from: child}</code> in the parent's inbox (delegate.go:123-144).</p>",
          legacy:
            "<p>Reports were <code>attach</code> items with <code>source: child</code> and drew as <code>SubagentReportLine</code> (legacy subagent-call.tsx:451-508).</p>",
          now: "<p>The desktop filters the inbox on <code>delivery</code> only, so the report's full text shows as the owner's grey bubble.</p>",
          proposed:
            "<p>Leave <code>from</code> items out of <code>steered</code>; draw them as the report line.</p>",
        },
      },
      {
        title: "Report lands at the next step",
        do(s, v, h) {
          h.find(s, "srch").status = "done";
          settle(h.find(s, "g1"), "Worked for 14s");
          landSteers(s, v, h, {
            now: "Landed report: a sticky, non-editable user bubble in a new turn section (transcript.tsx:297, 303)",
            proposed: "Never sticks; the prompt above stays stuck",
          });
          h.push(
            s,
            group("g2", "Lazy-loading the terminal engine", [
              tool("Edited", "renderer/terminal/terminal-runtime.ts", {
                icon: "pencil",
                add: 21,
                del: 9,
                status: "running",
              }),
            ]),
            "main",
          );
        },
        notes: {
          all: "<p>The model reads it prefixed “Report from the chat you delegated to” (packages/agent/src/api/transcript.ts:248-260).</p>",
          legacy:
            "<p>Reports never stick (<code>sticksToTop</code>, transcript-rows.ts:215-217).</p>",
        },
      },
      {
        title: "Turn ends",
        do(s, v, h) {
          endRun(s);
          h.push(
            s,
            answer(
              "Cold start went from 1.84 s to 1.12 s median. The terminal engine now loads the first time a terminal opens instead of in the preload.",
            ),
            "main",
          );
          h.push(s, { type: "actions", time: "now" }, "main");
          h.push(
            s,
            {
              type: "files",
              files: [
                { name: "terminal-runtime.ts", add: 21, del: 9 },
                { name: "preload.ts", add: 2, del: 6 },
              ],
            },
            "main",
          );
        },
      },
    ],
    findings:
      "<ol><li>Reports and owner steers share one lane (<code>DeliverySteer</code>), and the client never checks <code>StoreItem.from</code> / <code>ChatsTurn.from</code>.</li><li>Pending: the report's whole text as the owner's grey bubble. Landed: a sticky user bubble.</li><li>On an idle parent the report starts a run that also sweeps up waiting owner steers (inbox.go:198-212).</li></ol>",
    refs: [
      "server/chats/delegate.go:119-144",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:246-248",
      "apps/desktop/src/renderer/chat/transcript.tsx:297, 303",
      "packages/sdk/src/server/api.gen.ts:885-893 (StoreItem.from)",
      "legacy apps/app/src/chat/tools/subagent-call.tsx:451-508",
    ],
  });

  // QS5 ─ Queued tray: reorder, remove, keyboard
  const LONG_RENAME =
    "Keep the old name as a deprecated re-export for one release, add a changeset entry that mentions it, and note the rename in the sidebar README so plugin authors see it before they upgrade.";
  scenario({
    id: "qs-tray",
    code: "QS5",
    title: "Queued tray: reorder, remove, keyboard",
    blurb:
      "Three queued follow-ups. Hover a row for its actions; Move Up/Down reorders, trash removes. In Legacy and Proposed, click a row's text and use ↑/↓, Option+↑/↓, Enter, Space and ⌘Backspace.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Rename usePinned",
        inbox: [{ text: "Then run the tests." }, { text: "And open a PR." }, { text: LONG_RENAME }],
      });
      h.turn(s, [
        { type: "user", text: "Rename `usePinned` to `usePinnedChats` and update the sidebar." },
        group("g1", "Updating imports", [
          tool("Searched", '"usePinned"', { icon: "search", meta: "14 results" }),
          tool("Edited", "sidebar/pinned.ts", {
            icon: "pencil",
            add: 3,
            del: 3,
            status: "running",
          }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "Three queued messages",
        notes: {
          all: "<p>“3 queued messages · Enter to steer”. Rows clamp at two lines; the full text is the native title.</p>",
          legacy:
            "<p>Header: min-height 36, padding 8px 12px; list padding 6px, rows 1px apart (legacy trays/tray.tsx:33-60).</p>",
          now: "<p>Header padding-top 10; list padding 15/6/5 (queued-tray.tsx:17-46). Lands within 1px of legacy.</p>",
        },
      },
      {
        title: "Hover the middle row",
        do(s) {
          const item = s.chats.main.qs.inbox[1];
          item.hover = true;
          item.flags = {
            now: "Steer uses return (ArrowCornerDownLeft); legacy used arrow-up, the same glyph as Move Up",
            proposed: "Keep return: it can't be mistaken for Move Up",
          };
        },
        notes: {
          legacy:
            "<p>pencil “Edit queued message”, arrow-up “Steer” (title “Sends without stopping the agent”), arrow-up “Move Up”, arrow-down “Move Down”, trash “Remove queued message”. Ghost 28×28, no hover fill.</p>",
          now: "<p>pencil “Edit Queued Message”, return “Steer”, arrow-up, arrow-down, trash “Remove Queued Message”.</p>",
        },
      },
      {
        title: "Move “And open a PR.” up",
        do(s) {
          const q = s.chats.main.qs;
          [q.inbox[0], q.inbox[1]] = [q.inbox[1], q.inbox[0]];
        },
        notes: {
          all: "<p><code>inbox.move{item, before}</code> places it before the queued one above (placement, queued-tray.tsx:100-121).</p>",
          legacy:
            "<p>Option+↑ on a focused row does the same, and focus follows the row. While the server moves it the row hides its actions.</p>",
          now: "<p>Buttons only.</p>",
        },
      },
      {
        title: "A move fails",
        do(s, v) {
          const item = s.chats.main.qs.inbox[2];
          item.rs = "failed";
          item.msg = isNow(v)
            ? "Couldn’t move the message: message entry_7f3c isn't waiting in chat chat_91ab"
            : "Couldn't move the message: the queue changed.";
          item.flags = {
            now: "Error text renders grey: intent.danger sets no colour on this span (queued-tray.tsx:214)",
            proposed: "TrayStatus role=alert in danger, legacy wording",
          };
        },
        notes: {
          all: "<p>A failed row shows its actions all the time (<code>revealActions</code> off).</p>",
        },
      },
      {
        title: "Remove “Then run the tests.”",
        do(s, v) {
          const q = s.chats.main.qs;
          const item = q.inbox.find((i) => i.text === "Then run the tests.");
          q.inbox[1].hover = false;
          delete q.inbox[1].flags;
          if (isNow(v)) {
            q.inbox = q.inbox.filter((i) => i !== item);
            q.trayFlags = {
              now: "Gone at once; no Cancelling…, and a failed remove is swallowed (fire, chat-screen.tsx:644)",
            };
          } else {
            item.rs = "cancelling";
            q.trayFlags = {
              proposed: "Cancelling… until the server drops it; failures show on the row",
            };
          }
        },
        notes: {
          legacy:
            "<p>“Cancelling…” (role=status) until the server drops it. Removing the last row plays the tray's exit.</p>",
          now: "<p><code>inbox.remove</code> is fired and forgotten; the row disappears with the next snapshot.</p>",
        },
      },
      {
        title: "Keyboard",
        do(s) {
          const q = s.chats.main.qs;
          q.inbox = q.inbox.filter((i) => i.rs !== "cancelling");
          q.inbox.forEach((i) => {
            delete i.hover;
            delete i.flags;
            delete i.rs;
          });
          q.inbox[0].focus = true;
          q.trayFlags = {
            now: "Rows take no focus: no tabindex, no shortcuts; actions only appear on hover",
            proposed: "Roving focus and the legacy shortcuts",
          };
        },
        notes: {
          all: "<p>Click a row's text, then use the keys.</p>",
          legacy:
            "<p>Roving tabindex. ↑/↓ move, Option+↑/↓ reorder, Enter steers, Space or → edits, ⌘Backspace removes, Esc returns to the composer. aria-description: “Enter steers. Space or Right Arrow edits. Option+Up Arrow or Option+Down Arrow moves. Command+Backspace removes. Escape returns to the composer.”</p>",
          now: "<p><code>Row.Primary render={&lt;div/&gt;}</code> with no tabindex: keyboard users can't reach Edit, Steer, Move or Remove.</p>",
        },
      },
    ],
    findings:
      "<ol><li>No keyboard model in Now.</li><li>No Cancelling…/sending states; remove and steer failures are swallowed; failure text is grey.</li><li>Steer icon changed to <code>return</code> (Proposed keeps it).</li></ol>",
    refs: [
      "apps/desktop/src/renderer/composer/queued-tray.tsx:86-121, 166-261",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:629-652",
      "legacy apps/app/src/chat/composer/composer-queue.tsx:45-93, 167-175, 190-268, 276-401",
    ],
  });

  // QS6 ─ Steer a queued message
  scenario({
    id: "qs-steer-queued",
    code: "QS6",
    title: "Steer a queued message",
    blurb:
      "Two follow-ups were queued. The owner decides one shouldn't wait: Steer on its row, or Enter in an empty composer. In Now neither does anything while the run is live.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Model picker keyboard access",
        elapsed: "Worked for 2m 05s",
        inbox: [
          {
            text: "Once tests pass, also capture dark mode screenshots for the model picker popover.",
          },
          { text: "Then open a PR against main." },
        ],
      });
      h.turn(s, [
        { type: "user", text: "Make the model picker popover keyboard accessible." },
        group("g1", "Wiring arrow keys", [
          tool("Read", "composer/model-picker.tsx"),
          tool("Edited", "composer/model-picker.tsx", { icon: "pencil", add: 34, del: 8 }),
          run("pnpm exec oxlint --type-check composer/model-picker.tsx", { status: "running" }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "Two queued messages",
        notes: {
          all: "<p>Header “2 queued messages · Enter to steer”. Click a row's Steer button, or press Enter in the empty composer.</p>",
        },
      },
      {
        title: "Click Steer on the first",
        do(s, v, h) {
          const item = s.chats.main.qs.inbox[0];
          if (isNow(v)) ops.steer(s, v, h, item.id);
          else item.rs = "sending";
        },
        notes: {
          legacy:
            '<p><code>session.revise(id, content, {delivery: "steer"})</code>. The row hides its actions until the server answers.</p>',
          now: "<p>The button calls <code>inbox.deliver({chat})</code> and ignores the item (chat-screen.tsx:643). <code>inbox.deliver</code>: “Nothing starts when a run is live” (inbox.go:73-87).</p>",
          proposed:
            '<p>Call <code>inbox.edit{item, delivery: "steer"}</code>, as the phone does (apps/ios/src/chat/chat-actions.ts:101-108).</p>',
        },
      },
      {
        title: "It becomes a steer",
        do(s, v) {
          if (isNow(v)) return;
          const item = s.chats.main.qs.inbox[0];
          delete item.rs;
          item.delivery = "steer";
          item.flags = { proposed: "Leaves the tray and waits at the tail as a steer" };
        },
        notes: {
          legacy:
            "<p>It leaves the tray and appears greyed at the transcript's tail. No scroll.</p>",
          now: "<p>Still queued.</p>",
        },
      },
      {
        title: "Enter in the empty composer",
        do(s, v) {
          const q = s.chats.main.qs;
          if (isNow(v)) {
            q.trayFlags = {
              now: "“· Enter to steer”, but Enter in an empty composer does nothing: steerQueued is hard-coded false (composer.tsx:341)",
            };
            return;
          }
          const next = queuedOf(q)[0];
          if (next) next.delivery = "steer";
        },
        notes: {
          legacy:
            "<p>Enter with an empty draft steers the first queued message (composer-keys.ts:66-73; commit 0e6c01ffc9). The hint only shows when that will work: no question, no edit, empty draft.</p>",
          now: "<p>The header says Enter steers; the key binding exists but its input is always false.</p>",
        },
      },
      {
        title: "The step ends",
        do(s, v, h) {
          settle(h.find(s, "g1"), "Worked for 52s");
          if (isNow(v)) {
            endRun(s);
            h.push(
              s,
              answer(
                "Arrow keys, Home and End now move through the model list, and Escape returns focus to the composer.",
              ),
              "main",
            );
            dispatch(s, v, h, "main", {
              now: "The first queued message only starts after the whole run ended",
            });
            return;
          }
          landSteers(s, v, h, { proposed: "Both steers joined the running turn" });
          h.push(
            s,
            group("g2", "Capturing screenshots", [
              run("pnpm --dir apps/desktop shots model-picker --dark", { status: "running" }),
            ]),
            "main",
          );
        },
        notes: {
          legacy:
            "<p>Both steers land together at the boundary, and the agent picks them up in the same run.</p>",
          now: "<p>The run finishes without them; the first queued message opens the next run and the second waits again.</p>",
        },
      },
    ],
    findings:
      '<ol><li><b>The Steer button is a no-op while running</b>: it calls <code>inbox.deliver</code>. Use <code>inbox.edit{delivery: "steer"}</code>.</li><li><b>“Enter to steer” is false</b>: <code>steerQueued: false</code>. Legacy computed it from no question, no edit, an empty draft and a steerable item.</li></ol>',
    refs: [
      "apps/desktop/src/renderer/screens/chat-screen.tsx:642-643",
      "apps/desktop/src/renderer/composer/composer.tsx:330-348",
      "apps/desktop/src/renderer/composer/queued-tray.tsx:189",
      "server/chats/inbox.go:73-112",
      "legacy apps/app/src/chat/composer/composer.tsx:322-326",
      "legacy apps/app/src/chat/composer/composer-queue.tsx:63-77",
    ],
  });

  // QS7 ─ Edit a queued message
  const LONG_NOTES =
    "When you write the changeset for the token port, describe it for people who theme Nyte, not for us. Say that every sidebar colour now reads from the role tokens in theme/schema.stylex.ts, that the old --nyte-sidebar-* custom properties still resolve for one release and log a deprecation warning in development, and that a custom theme which set --nyte-sidebar-row-hover should move to fillTertiary. Then list the tokens that changed value: the ask row grew from 40 to 42px, the tab is a fixed 200px instead of a 280px maximum, and the shell card radius went from 6 to 8px. Mention that the tray radius now follows the hairline in light mode, so it reads 11.5px on Retina. Link the before and after screenshots from the PR, light and dark, and point at the parity fixtures in apps/desktop/parity so reviewers can diff them. Finish with one line on why: the old sidebar tokens drifted from the rest of the app and every new surface had to copy them by hand. Keep it under twenty lines, no headings, and don't mention the internal ticket numbers, the release notes pick those up on their own. If anything here turns out to be wrong once you've run pnpm check, fix the changeset rather than the code and tell me what you changed.";
  scenario({
    id: "qs-edit",
    code: "QS7",
    title: "Edit a queued message",
    blurb:
      "The pencil loads a queued message into the composer and sets the draft aside. Enter saves, ⌘Enter saves and flips steer/queue, Esc cancels. Long messages, and messages that leave the inbox while open, are where Now differs.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Port StyleX sidebar tokens",
        inbox: [
          { text: "Then run pnpm check and fix what it finds." },
          { text: LONG_NOTES, clipped: LONG_NOTES.length },
        ],
      });
      s.chats.main.composer.text = "Also bump the";
      h.turn(s, [
        { type: "user", text: "Port the StyleX sidebar tokens to the new theme schema." },
        group("g1", "Porting tokens", [
          tool("Read", "theme/tokens.stylex.ts"),
          tool("Edited", "sidebar/tokens.stylex.ts", {
            icon: "pencil",
            add: 40,
            del: 40,
            status: "running",
          }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "A draft and two queued messages",
        notes: {
          all: "<p>The owner has half a thought typed (“Also bump the”) and two queued follow-ups. The second is 1.4 KB.</p>",
          legacy: "<p>The hint is hidden while the draft isn't empty.</p>",
        },
      },
      {
        title: "Edit the first",
        do(s, v, h) {
          ops.edit(s, v, h, s.chats.main.qs.inbox[0].id);
        },
        notes: {
          all: "<p>The composer becomes the 16px card with “✎ Editing queued message ✕”. The row is selected (fillSecondary) and has no actions; the other pencil is disabled: “Finish editing the queued message first.” Send reads “Update (Enter) · Steer Instead (⌘Enter)”.</p>",
          legacy:
            "<p>The server also held the message (<code>head.hold</code>), so the run couldn't take it mid-edit.</p>",
          now: "<p>No hold: the run can take it while it's open.</p>",
        },
      },
      {
        title: "Save with Enter",
        do(s, v, h) {
          ops.saveEdit(
            s,
            v,
            h,
            "Then run pnpm check and pnpm --dir apps/desktop test, and fix what they find.",
            false,
          );
        },
        notes: {
          all: "<p>The row updates in place and the draft comes back.</p>",
          legacy: "<p>Saving follows the transcript to the end (movement rule 2).</p>",
          now: "<p>No <code>follow()</code> after <code>inbox.edit</code> (chat-screen.tsx:390-421).</p>",
        },
      },
      {
        title: "Edit the long one",
        do(s, v, h) {
          const q = s.chats.main.qs;
          ops.edit(s, v, h, q.inbox[1].id);
          q.composerFlag = {
            now: "Opens the watch's 1 KB clip, cut mid-sentence; Enter saves it truncated",
            proposed: "Reads chats.read{full_inbox:true} before opening",
          };
        },
        notes: {
          now: "<p>The watch clips each inbox text to 1 KB (watch.go:151-161), and the edit opens <code>item.text</code> (queued-edit.ts:117-128). The end, “…tell me what you changed.”, is missing.</p>",
          proposed:
            "<p>When <code>item.clipped</code> is set, read the whole text first (chats.go:235).</p>",
        },
      },
      {
        title: "Removed from the phone while open",
        do(s, v) {
          const q = s.chats.main.qs;
          q.inbox = q.inbox.filter((i) => i.id !== q.edit.id);
          q.edit = null;
          s.chats.main.composer.text = q.stash;
          q.stash = "";
          q.notice = isNow(v)
            ? "That message was already sent."
            : "That message is no longer queued.";
          q.composerFlag = {
            now: "Says “already sent” for any edit that vanished (chat-screen.tsx:255-256)",
            proposed: "Sent and removed told apart",
          };
        },
        notes: {
          all: "<p>The message left the inbox while it was open. The draft comes back.</p>",
          legacy:
            "<p>Notices: “That message was already sent.”, “That message is no longer queued.”, “Couldn't keep the message on hold.”</p>",
          now: "<p><code>editedGone</code> always sets <code>EDIT_ENDED_NOTICES.sent</code>; only a refused save can say “missing”.</p>",
          proposed:
            "<p>“Already sent” when its id shows up among the turns, otherwise “no longer queued”.</p>",
        },
      },
    ],
    findings:
      "<ol><li>Edits of messages over 1 KB save truncated in Now.</li><li>The lost-edit notice always says “already sent”.</li><li>No follow-to-end after saving.</li><li>The editing strip's structure and copy match legacy.</li></ol>",
    refs: [
      "packages/sdk/src/view/queued-edit.ts:47-50, 96-162",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:249-262, 390-421, 636-641",
      "apps/desktop/src/renderer/composer/composer.tsx:350-367",
      "server/chats/watch.go:151-161",
      "legacy apps/app/src/chat/composer/composer-session.ts:53-57, 289-306",
    ],
  });

  // QS8 ─ Steer while a question is pending
  const QUESTION = {
    type: "qsCard",
    id: "qcard",
    label: "Questions",
    kicker: "Question · Asked by this chat",
    text: "Which branch should I open the PR against?",
    options: [
      { value: "main", label: "main", detail: "default branch" },
      { value: "release/0.4", label: "release/0.4", detail: "the 0.4 hotfix line" },
    ],
    buttons: [{ label: "Submit", action: "qs-answer", arg: "main", primary: true }],
  };
  const answerQuestion = (s, arg, v, h) => {
    const q = s.chats.main.qs;
    if (!q.question) return;
    q.question = false;
    q.dock = [];
    q.trayFlags = null;
    q.live = null;
    Object.assign(h.find(s, "ask"), { status: "done", meta: arg });
    settle(h.find(s, "g1"), "Worked for 1m 20s");
    landSteers(s, v, h, { now: "New turn section", proposed: "Joins the turn" });
    h.push(
      s,
      group("g2", "Opening the PR", [
        run(`gh pr create --base ${arg} --template .github/pull_request_template.md`, {
          status: "running",
        }),
      ]),
      "main",
    );
  };
  scenario({
    id: "qs-question",
    code: "QS8",
    title: "Steer while a question is pending",
    blurb:
      "The agent asked which branch to target and waits. A queued message and a steer wait behind the question. Answer it by clicking an option. The last step shows a late answer.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Open the sidebar PR",
        live: "Waiting for your answer",
        inbox: [{ text: "After the PR is up, post the link in #desktop." }],
      });
      const q = s.chats.main.qs;
      q.question = true;
      q.dock = [QUESTION];
      q.trayFlags = {
        now: "Hint shows while a question is open; the pencil is disabled with no reason",
        proposed: "No hint while a question is open (legacy)",
      };
      h.turn(s, [
        { type: "user", text: "Open a PR for the sidebar fix." },
        group("g1", "Preparing the PR", [
          run("git push -u origin big-refactor-2", { meta: "2s" }),
          tool("Asked", "Which branch should I open the PR against?", {
            id: "ask",
            icon: "bubble-question",
            status: "running",
          }),
        ]),
      ]);
      return s;
    },
    actions: { "qs-answer": answerQuestion },
    steps: [
      {
        title: "The agent asks",
        notes: {
          all: "<p>Question card above the tray (drawn simply); live row “Waiting for your answer” (waitingLabel, owner).</p>",
          legacy: "<p>The tray hides “· Enter to steer” while a question is open.</p>",
          now: '<p><code>enterSteers={activeRun !== undefined}</code> shows the hint anyway; <code>editBlock="asking"</code> disables the pencil with no reason (queued-tray.tsx:180-181, 227-228).</p>',
        },
      },
      {
        title: "Steer while it waits",
        do(s, v, h) {
          s.chats.main.qs.inbox.push({
            id: h.uid("m"),
            delivery: "steer",
            text: "Use the PR template in .github, not a blank body.",
          });
        },
        notes: {
          all: "<p>The question is an open tool call, so the steer waits for the answer in every variant (legacy agent-loop.ts:275; runs.go:833-841).</p>",
        },
      },
      {
        title: "Answer “main”",
        do(s, v, h) {
          answerQuestion(s, "main", v, h);
        },
        notes: {
          all: "<p>The call returns “main”, and the steer lands right after it, before the agent's next step.</p>",
        },
      },
      {
        title: "A late answer arrives",
        do(s, v, h) {
          if (isNow(v))
            h.turn(s, [
              {
                type: "user",
                text: "Squash them into one commit.",
                flag: "bad",
                annot:
                  "A late answer arrives as a plain owner steer (activity.go:449-476): a sticky user bubble",
              },
            ]);
          else
            h.push(
              s,
              {
                type: "qsAnswered",
                label: "Should I squash the 6 commits?",
                ...flagRow(
                  { proposed: "Tag late answers with a source and draw the legacy line" },
                  v,
                ),
              },
              "main",
            );
        },
        notes: {
          all: "<p>An earlier question timed out and the agent moved on; the owner answered it afterwards.</p>",
          legacy:
            "<p>“Answered {question} · after the agent moved on” (legacy turn-view.tsx:491-499). Never sticks.</p>",
          now: "<p><code>activity.Steer</code> → <code>Chats.Steer</code> sends plain text with no source, so it can't be told apart from a message the owner typed.</p>",
        },
      },
    ],
    findings:
      "<ol><li>Steers wait behind an open question in every variant.</li><li>Now shows “Enter to steer” while a question is open and disables Edit without a reason.</li><li>Late answers render as user bubbles (no source on the message).</li></ol>",
    refs: [
      "apps/desktop/src/renderer/screens/chat-screen.tsx:372-376, 626-642",
      "apps/desktop/src/renderer/composer/queued-tray.tsx:179-189",
      "packages/sdk/src/view/transcript-turns.ts:72-86",
      "server/activity/activity.go:449-476",
      "legacy apps/app/src/chat/transcript/turn-view.tsx:488-509",
    ],
  });

  // QS9 ─ Stop with messages waiting
  scenario({
    id: "qs-stop",
    code: "QS9",
    title: "Stop with messages waiting",
    blurb:
      "Two queued follow-ups and a pending steer, then the owner presses Stop (or Esc). Legacy started the next run straight away; Now holds everything silently; Proposed holds and says so, with Send Now.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Fix WebSocket reconnect",
        elapsed: "Worked for 1m 4s",
        inbox: [
          { text: "Then add a test for the backoff cap." },
          { text: "And update the CHANGELOG." },
        ],
      });
      s.chats.main.qs.inbox.push({
        id: h.uid("m"),
        delivery: "steer",
        text: "Stop retrying after 5 attempts, not 10.",
      });
      h.turn(s, [
        { type: "user", text: "Fix the WebSocket reconnect loop." },
        group("g1", "Reproducing the drop", [
          tool("Read", "connect/connection.ts"),
          run("pnpm --dir packages/sdk test reconnect", { status: "running", meta: "1m 04s" }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "Waiting while the test runs",
        notes: { all: "<p>Press the Stop square, or Esc in the composer.</p>" },
      },
      {
        title: "Stop pressed",
        do(s) {
          s.chats.main.qs.stopping = true;
        },
        notes: {
          all: "<p>Stop shows its spinner (<code>loading</code>); a second Stop is ignored while one is pending.</p>",
          now: "<p>After 10 s it reads unresponsive and the next Stop sends <code>force</code> (chat-screen.tsx:477-486).</p>",
        },
      },
      {
        title: "Run stopped",
        do(s, v, h) {
          const q = s.chats.main.qs;
          finishStop(s, v, h);
          if (isNow(v)) {
            q.inbox.find((i) => i.delivery === "steer").flags = {
              now: "Held, yet still “Lands at the next response”: nothing reads chat.held, and a held steer can't be sent or removed",
            };
            q.trayFlags = {
              now: "No sign the queue is held; this tray's Steer button (inbox.deliver) is what releases it",
            };
          } else if (v === "proposed") {
            q.inbox.find((i) => i.delivery === "steer").flags = {
              proposed: "Held state, with Send Now and Remove",
            };
          }
        },
        notes: {
          all: "<p>The open test call gets the outcome “stopped”.</p>",
          legacy:
            "<p>Stop was <code>run.stop</code>: it left the inbox and woke the chat (LH core/src/engine/runs.ts:179-183, 231), so the steer started the next run at once. Stop didn't stay stopped.</p>",
          now: "<p><code>runs.stop</code> sets <code>chat.held</code> (runs.go:1054), and <code>dispatch</code> does nothing while held. The desktop never reads <code>held</code>.</p>",
          proposed:
            "<p>Keep the server's hold (Stop means stop) and show it: “Held until your next message” on the steer and in the tray header, with Send Now (<code>inbox.deliver</code>) and Remove.</p>",
        },
      },
      {
        title: "Deliver what's waiting",
        do(s, v, h) {
          const q = s.chats.main.qs;
          if (old(v)) return;
          q.trayFlags = null;
          q.inbox.forEach((i) => delete i.flags);
          if (isNow(v))
            dispatch(s, v, h, "main", {
              now: "Clicked Steer on “Then add a test…”, but inbox.deliver started the held steer",
            });
          else dispatch(s, v, h, "main", { proposed: "Send Now: the held steer starts the run" });
        },
        notes: {
          legacy: "<p>Already running since step 3.</p>",
          now: "<p>The only ways out are the tray's Steer button on a <i>queued</i> row, or sending a new message (<code>enqueue</code> lifts the hold).</p>",
        },
      },
    ],
    findings:
      "<ol><li>Now holds the inbox after Stop but shows nothing; held steers keep promising “Lands at the next response”.</li><li>A held steer has no Send or Remove control.</li><li>Legacy restarted at once, which Proposed doesn't copy.</li></ol>",
    refs: [
      "server/chats/runs.go:1054, 1227-1297",
      "server/chats/inbox.go:47-87, 143-149, 184-187",
      "packages/sdk/src/server/api.gen.ts:191-202 (ChatsChatHeader.held)",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:477-486",
      "legacy LH packages/sdk/src/live/chat.ts:220-240",
      "legacy LH packages/core/src/engine/runs.ts:179-183, 231",
    ],
  });

  // QS10 ─ Retry and failure while messages wait
  scenario({
    id: "qs-retry",
    code: "QS10",
    title: "Retry and failure while messages wait",
    blurb:
      "The provider is overloaded. A steer waits through the backoff and lands when the retry succeeds; then the run fails, and the queued message starts the next run on its own.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Review release approvals",
        elapsed: "Worked for 2m 30s",
        inbox: [{ text: "Then draft the 0.4.1 release notes from them." }],
      });
      const q = s.chats.main.qs;
      q.inbox.push({ id: h.uid("m"), delivery: "steer", text: "Group them by team." });
      q.retry = {
        legacy: "Retrying…",
        now: "Retrying in 12 s · attempt 2",
        proposed: "Retrying in 12 s · attempt 2",
        reason: "overloaded_error: Overloaded",
      };
      h.turn(s, [
        { type: "user", text: "Summarize the release approvals." },
        group("g1", "", [tool("Read", "release/approvals.md")], {
          live: false,
          verb: "Worked for 4s",
        }),
      ]);
      return s;
    },
    steps: [
      {
        title: "Provider overloaded, retrying",
        notes: {
          all: "<p>Nothing is taken during the backoff (loop.ts:60-78). The steer sits above the retry row.</p>",
          legacy: "<p>“Retrying…”, with the provider's reason as its title.</p>",
          now: "<p>A countdown from <code>run.retry</code> (live-turn.tsx:63-75). Hover for the reason.</p>",
        },
      },
      {
        title: "Retry succeeds, the steer lands",
        do(s, v, h) {
          s.chats.main.qs.retry = null;
          landSteers(s, v, h, { now: "New turn section", proposed: "Joins the turn" });
          h.push(
            s,
            group("g2", "Grouping by team", [
              tool("Read", "release/owners.json", { status: "running" }),
            ]),
            "main",
          );
        },
      },
      {
        title: "Run fails",
        do(s) {
          endRun(s);
          s.chats.main.qs.failure = "The model is temporarily unavailable. Try again shortly.";
        },
        notes: {
          all: "<p>The failure notice for an overloaded provider (failureNotice, tool-words.ts:396-420).</p>",
        },
      },
      {
        title: "The queued message starts on its own",
        do(s, v, h) {
          s.chats.main.qs.failure = null;
          h.push(
            s,
            {
              type: "marker",
              tone: "danger",
              text: "The model is temporarily unavailable. Try again shortly.",
            },
            "main",
          );
          dispatch(s, v, h);
        },
        notes: {
          all: "<p>Unlike Stop, a failed run doesn't hold the inbox (chats_test.go:546-555), so the next message starts at once.</p>",
        },
      },
    ],
    findings:
      "<ol><li>Matches legacy apart from the landed steer splitting the turn.</li><li>The retry row gained a countdown (an improvement).</li></ol>",
    refs: [
      "packages/agent/src/api/loop.ts:60-78",
      "apps/desktop/src/renderer/chat/live-turn.tsx:63-75",
      "packages/sdk/src/view/tool-words.ts:396-420",
      "server/chats/chats_test.go:546-555",
    ],
  });

  // QS11 ─ Turn ends with a long queue
  const FLAKY = [
    "sidebar keeps pinned chats on page 2",
    "composer restores draft after relaunch",
    "tray reorders with Option+Up",
    "transcript follows on send",
    "model picker remembers starred models",
    "terminal tab survives reload",
    "changes panel discards a hunk",
    "search finds archived chats",
    "question card submits with ⌘Enter",
    "jobs tray stops a background job",
    "browser tab blocks ads",
    "settings pins a folder",
  ];
  scenario({
    id: "qs-long-queue",
    code: "QS11",
    title: "Turn ends with a long queue",
    blurb:
      "Twelve queued fixes and two steers. When the run ends, the steers start the next run together; queued messages then go one per run. The watch only sends the first 10 inbox items.",
    initial: (v, h) => {
      const s = setup(h, {
        title: "Triage flaky CI tests",
        elapsed: "Worked for 3m 12s",
        inbox: FLAKY.map((name) => ({ text: `Then fix “${name}”.` })),
      });
      s.chats.main.qs.trayFlags = {
        now: "Shows at most 10 inbox items and counts only those: the watch clips the inbox to 10 (watch.go:151-161)",
        proposed: "Counts the whole queue; the rest as “N more”",
      };
      h.turn(s, [
        { type: "user", text: "Triage the 12 flaky tests in CI and tell me which share a cause." },
        group("g1", "Reading CI logs", [
          run("gh run view 9921 --log-failed", { meta: "3s" }),
          tool("Searched", '"Timed out"', {
            icon: "search",
            meta: "12 results",
            status: "running",
          }),
        ]),
      ]);
      return s;
    },
    steps: [
      {
        title: "12 queued",
        notes: {
          all: "<p>The tray scrolls past 260px.</p>",
          now: "<p><code>inbox</code> holds the first 10 items (<code>inboxItems</code>, watch.go:151-161); <code>waiting</code> has the true total but isn't read.</p>",
        },
      },
      {
        title: "Two steers sent",
        do(s, v, h) {
          s.chats.main.qs.inbox.unshift(
            { id: h.uid("m"), delivery: "steer", text: "Skip the ones under apps/web." },
            {
              id: h.uid("m"),
              delivery: "steer",
              text: "And ignore anything retried on main last week.",
            },
          );
        },
        notes: {
          now: "<p>Steers share the same 10-item window, so with two of them Now shows only 8 queued rows.</p>",
          proposed:
            "<p>The header needs the queued total; <code>waiting</code> counts steers too, so the server should send the queued count (or deliveries in <code>waiting_ids</code>).</p>",
        },
      },
      {
        title: "Run ends: the steers start the next run",
        do(s, v, h) {
          endRun(s);
          h.push(
            s,
            answer(
              "Nine of the twelve share one cause: the test harness reuses a port between files. The other three are real timing bugs.",
            ),
            "main",
          );
          dispatch(s, v, h, "main", {
            now: "Two steers → two turn sections, the first holding only its prompt",
            proposed: "Both prompts open one turn",
          });
        },
        notes: {
          all: "<p><code>dispatchFree</code>: all waiting steers land together as one run's input, ahead of older queued messages (inbox.go:198-212).</p>",
        },
      },
      {
        title: "That run ends: the first queued starts",
        do(s, v, h) {
          endRun(s);
          h.push(
            s,
            answer(
              "Skipped apps/web and last week's retries: 7 tests left, all from the port reuse.",
            ),
            "main",
          );
          dispatch(s, v, h);
        },
        notes: { all: "<p>One queued message per run; the tray count drops by one.</p>" },
      },
    ],
    findings:
      "<ol><li>Only 10 inbox items reach the client, and the header counts them, not the queue.</li><li>Several steers landing together become several turn sections in Now.</li></ol>",
    refs: [
      "server/chats/watch.go:151-167",
      "server/chats/turns.go:21, 38",
      "apps/desktop/src/renderer/composer/queued-tray.tsx:179-187",
      "server/chats/inbox.go:198-212",
    ],
  });
})();
