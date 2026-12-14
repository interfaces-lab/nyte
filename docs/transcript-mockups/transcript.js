// Area: transcript rendering. How a chat's turns draw: the prompt bubble and sticky prompt, step
// groups and thinking, tool lines and cards, the reply with its "Worked for" line and actions,
// Files Changed, markers (unread, retry, failure, compaction), loading, and scroll/follow.
//
// Legacy = 8bfed515f1^:apps/app (the old renderer), Now = apps/desktop/src/renderer today,
// Proposed = legacy's look fed from the new server's data, with fixes noted per scenario.
// Research: notes/transcript.md (file:line for every claim).

(() => {
  const { esc, icon, md, renderRows } = Mock;
  const LEG = "legacy";
  const NOW = "now";
  const PRO = "proposed";

  // ───────── CSS (only kit.css variables, plus a few area variables defined for both themes) ─────────

  Mock.style(`
[data-theme="light"] {
  --tx-warn: oklch(52% 0.12 70);
  --tx-sh-cmd: oklch(41.88% 0.1097 43.8); --tx-sh-flag: oklch(40.04% 0.0778 180.44);
  --tx-sh-str: oklch(40.27% 0.1313 355.57); --tx-sh-var: oklch(30.8% 0.043 154);
}
[data-theme="dark"] {
  --tx-warn: oklch(82% 0.11 80);
  --tx-sh-cmd: oklch(80.22% 0.0887 43.8); --tx-sh-flag: oklch(80.32% 0.0676 180.44);
  --tx-sh-str: oklch(79.58% 0.0874 355.57); --tx-sh-var: oklch(95% 0.019 154);
}
:root { --tx-mt: color-mix(in oklab, var(--content-primary) 3.5%, transparent); }

/* The transcript column is text.lg (15/24) in both apps; kit rows default to 13px. */
.tx { font-size: var(--fs-lg); line-height: var(--lh-lg); min-width: 0; }
.win[data-win="now"]:has(.tx) .dock::before { display: none; }
.win[data-win="now"] .tx-gtog, .win[data-win="now"] .tx-preview, .win[data-win="now"] .tx-line.click { cursor: pointer; }
.tx-gtog, .tx-preview, .tx-line.click { cursor: default; }
.viewport[data-tx-topfade] { mask-image: linear-gradient(to bottom, transparent, #000 32px); }

/* Prompt bubble (turn.stylex.ts / user-message.stylex.ts) */
.tx-urow { padding-top: 10px; margin-bottom: 4px; }
.tx-urow.tx-sticky { position: sticky; top: 0; z-index: 10; }
.tx-urow.tx-nostick { position: relative; }
.tx-urow.tx-stuck { background: var(--bg-base); }
.tx-urow.tx-stuck .tx-bubble { box-shadow: var(--shadow-sm); }
.tx-bubble {
  width: 100%; padding: 8px 10px; border: 1px solid var(--stroke-quaternary); border-radius: var(--r-card);
  background: var(--bg-muted); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--content-primary);
  transition: border-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out);
}
.tx-bubble.elev { background: var(--bg-elevated); }
.tx-bubble:hover { border-color: var(--stroke-tertiary); }
.tx-bubble.pending { color: var(--content-tertiary); animation: rise var(--dur-slow) var(--ease-out); }
.tx-bubble.clamp { max-height: 84px; overflow: hidden; mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent); }
.tx-urow .flagbox { outline: 1.5px dashed color-mix(in oklab, oklch(66.1% 0.2433 23.68) 70%, transparent); outline-offset: 3px; border-radius: 12px; }
.tx-urow .flagbox.good { outline-color: color-mix(in oklab, var(--added) 70%, transparent); }
.hide-annot .tx-urow .flagbox { outline: none; }
.tx-editor {
  border-radius: var(--r-surface); background: var(--bg-elevated); padding: 10px 12px 6px;
  box-shadow: 0 0 0 var(--hairline) var(--stroke-secondary), var(--shadow-sm); white-space: pre-wrap; overflow-wrap: anywhere;
}
.tx-editor .ed-text { font-family: var(--font-mono); font-size: var(--fs-code); line-height: var(--lh-code); letter-spacing: normal; }
.tx-editor .ed-bar { display: flex; align-items: center; gap: 8px; margin-top: 8px; color: var(--content-secondary); font-size: var(--fs-sm); line-height: var(--lh-sm); }
.tx-editor .ed-bar .sp { flex: 1; }
.tx-editor .ed-bar .send { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; background: var(--accent-blue); color: white; }
.tx-report { display: flex; align-items: center; gap: 4px; min-height: 24px; color: var(--content-secondary); }
.tx-report .d { color: var(--content-tertiary); }
.tx-report .warn { color: var(--tx-warn); }

/* Prose (markdown/prose.stylex.ts legacy, shared/prose.stylex.ts now) */
.tx-prose { color: var(--content-primary); user-select: text; }
.tx-prose > * { margin: 0; }
.tx-prose > * + * { margin-top: 16px; }
.tx-prose > p + ul, .tx-prose > p + ol { margin-top: 8px; }
.tx-prose ul, .tx-prose ol { padding-inline-start: 24px; display: flex; flex-direction: column; gap: 8px; }
.tx-prose li { margin: 0; }
.tx-prose.n ul { list-style: none; }
.tx-prose.n ul > li { position: relative; }
.tx-prose.n ul > li::before { content: ""; position: absolute; inset-inline-start: -17px; top: calc(0.5lh - 2.5px); width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.tx-prose code { font-family: var(--font-mono); font-size: var(--fs-code); letter-spacing: normal; }
.tx-prose.l code { line-height: var(--lh-sm); background: var(--tx-mt); padding: 1px 0; border-radius: 4px; }
.tx-prose.n code { line-height: var(--lh-code); background: var(--bg-muted); padding: 2px 2px; border-radius: 4px; }
.tx-prose .tx-cite { display: inline-flex; align-items: center; gap: 4px; padding: 0 4px; border-radius: 4px; font-family: var(--font-mono); font-size: var(--fs-code); letter-spacing: normal; color: var(--content-accent); background: color-mix(in oklab, var(--content-primary) 6%, transparent); vertical-align: 1px; }
.tx-prose .tx-cite-l { color: var(--content-secondary); font-weight: var(--w-medium); }
.tx-prose strong { font-weight: var(--w-semibold); }
.tx-prose pre { background: var(--bg-base); border: 1px solid var(--stroke-quaternary); border-radius: var(--r-card); padding: 10px 12px; overflow: auto; }
.tx-prose pre code { background: none; padding: 0; }
.tx-prose .tail { opacity: 0.35; }

/* Step groups (steps/group.stylex.ts) */
.tx-group { display: flex; flex-direction: column; min-width: 0; contain: layout; }
.tx-gstatus { display: inline-flex; align-items: center; gap: 4px; width: fit-content; max-width: 100%; min-height: var(--row-min); color: var(--content-secondary); }
.tx-gtog { display: inline-flex; align-items: center; gap: 4px; width: 100%; max-width: 100%; min-height: var(--control-sm); color: var(--content-secondary); user-select: none; text-align: start; letter-spacing: inherit; }
.tx-gtog .tx-v { flex-shrink: 0; }
.tx-sum { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--content-secondary); }
.tx-chev { display: inline-flex; margin-inline-start: 2px; color: var(--content-quaternary); transition: transform var(--dur-normal) var(--ease-out-quint), color var(--dur-fast), opacity var(--dur-fast); }
.tx-group.hov > .tx-gtog .tx-chev { opacity: 0; }
.tx-group.hov:hover > .tx-gtog .tx-chev, .tx-group.hov:focus-within > .tx-gtog .tx-chev, .tx-group.hov.peek > .tx-gtog .tx-chev { opacity: 1; }
.tx-gtog:hover .tx-chev, .tx-gtog[aria-expanded="true"] .tx-chev { color: var(--content-tertiary); opacity: 1 !important; }
.tx-gtog[aria-expanded="true"] .tx-chev, .tx-think .tx-gtog[aria-expanded="true"] .tx-chev { transform: rotate(90deg); }
.tx-calls { display: flex; flex-direction: column; gap: 6px; padding-top: 6px; }
.tx-preview { max-height: 144px; overflow-y: auto; overflow-x: hidden; position: relative; scrollbar-width: none; }
.tx-preview[data-overflow] { mask-image: linear-gradient(to bottom, rgba(0,0,0,.15) 0, #000 32px); }
.tx-thought { color: var(--content-tertiary); }
.tx-thought strong { color: currentColor; }
.tx-think { display: flex; flex-direction: column; }
.tx-think .tx-gtog { width: fit-content; }
.tx-think .lbl { display: inline-flex; align-items: center; min-height: var(--row-min); color: var(--content-secondary); }
.tx-think .tx-thought { padding-top: 6px; }
.tx-earlier { align-self: flex-start; }

/* Tool line (tools/tool-line.tsx) */
.tx-line {
  display: flex; align-items: center; gap: 4px; min-height: var(--control-sm); white-space: nowrap; overflow: hidden; user-select: none;
  --_a: var(--content-secondary); --_d: var(--content-tertiary); color: var(--_d); text-decoration: none; letter-spacing: inherit; width: 100%;
}
.tx-line .a { flex-shrink: 0; color: var(--_a); transition: color var(--dur-fast) var(--ease-out); }
.tx-line .d { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--_d); font-variant-numeric: tabular-nums; transition: color var(--dur-fast) var(--ease-out); }
.tx-line .d b { font-weight: var(--w-medium); color: var(--content-secondary); }
.tx-line .ic { display: inline-flex; color: var(--content-tertiary); margin-inline-end: 2px; }
.tx-line .tx-chev { opacity: 0; }
.tx-line.click:hover, a.tx-line:hover { --_a: var(--content-primary); --_d: var(--content-secondary); }
.tx-line.click:hover .tx-chev, .tx-line[aria-expanded="true"] .tx-chev { opacity: 1; color: var(--content-tertiary); }
.tx-line[aria-expanded="true"] .tx-chev { transform: rotate(90deg); }
.tx-line.dim { --_a: var(--content-tertiary); --_d: var(--content-tertiary); }
.tx-line .tx-file { color: inherit; text-decoration: none; }
.tx-line .tx-file:hover { text-decoration: underline; color: var(--content-secondary); }
.tx-out { flex-shrink: 0; color: var(--content-secondary); }
.tx-out.danger { color: var(--danger); }
.tx-out.warn { color: var(--tx-warn); }
.tx-line.dim .tx-out { color: var(--content-tertiary); }
.tx-stats { display: inline-flex; gap: 6px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.tx-stats .add { color: var(--added); } .tx-stats .del { color: var(--removed); }
.tx-line .tx-stats { margin-inline-start: 4px; }
.tx-outbox { margin: 2px 0; padding: 4px 8px; max-height: 280px; overflow-y: auto; border-radius: var(--r-control); background: var(--tx-mt); color: var(--content-secondary); font: var(--fs-xs)/var(--lh-sm) var(--font-mono); white-space: pre-wrap; word-break: break-word; letter-spacing: normal; user-select: text; }
.tx-outbox .more { display: inline-flex; margin: 4px 0; height: 24px; align-items: center; padding: 0 8px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--stroke-tertiary); font-family: var(--font-sans); font-size: var(--fs-sm); color: var(--content-primary); background: var(--bg-elevated); }
.tx-shell { padding-top: 4px; }
.tx-shell-body { position: relative; overflow: clip; border: 1px solid var(--stroke-quaternary); border-radius: var(--r-control); background: var(--bg-base); font: var(--fs-code)/var(--lh-sm) var(--font-mono); letter-spacing: normal; }
.tx-shell-body .cmd { display: block; padding: 6px 32px 6px 10px; color: var(--content-primary); white-space: pre-wrap; }
.tx-shell-body .cmd .p { user-select: none; color: var(--content-tertiary); }
.tx-shell-body .k-cmd { color: var(--tx-sh-cmd); } .tx-shell-body .k-flag { color: var(--tx-sh-flag); } .tx-shell-body .k-str { color: var(--tx-sh-str); } .tx-shell-body .k-var { color: var(--tx-sh-var); }
.tx-shell-body .menu { position: absolute; top: 6px; right: 6px; width: 20px; height: 20px; display: grid; place-items: center; border-radius: 6px; color: var(--content-tertiary); }
.tx-shell-body pre { margin: 0; padding: 0 8px 6px; color: var(--content-secondary); white-space: pre-wrap; font: inherit; max-height: 200px; overflow: auto; }
.tx-shell-body .dur { display: block; padding: 0 8px 6px; font-size: var(--fs-xs); color: var(--content-secondary); font-variant-numeric: tabular-nums; }
.tx-diff { margin: 4px 0 2px; border: 1px solid var(--stroke-quaternary); border-radius: var(--r-control); overflow: hidden; font: var(--fs-code)/20px var(--font-mono); letter-spacing: normal; background: var(--bg-base); }
.tx-diff div { padding: 0 10px; white-space: pre; color: var(--content-secondary); overflow: hidden; text-overflow: ellipsis; }
.tx-diff .h { color: var(--content-tertiary); background: var(--tx-mt); }
.tx-diff .add { background: color-mix(in oklab, var(--added) 12%, transparent); color: var(--content-primary); }
.tx-diff .del { background: color-mix(in oklab, var(--removed) 12%, transparent); color: var(--content-primary); }
.tx-note { padding: 4px 0; color: var(--content-tertiary); }
.tx-imgs { display: flex; gap: 4px; padding-block: 4px; }
.tx-thumb { width: 64px; height: 64px; border-radius: 8px; box-shadow: inset 0 0 0 var(--hairline) var(--stroke-tertiary); background: linear-gradient(160deg, var(--fill-secondary), var(--tx-mt) 60%), var(--bg-muted); position: relative; overflow: hidden; }
.tx-thumb::before { content: ""; position: absolute; left: 6px; top: 8px; width: 18px; height: 48px; border-radius: 3px; background: var(--fill-secondary); }
.tx-thumb::after { content: ""; position: absolute; left: 28px; top: 10px; right: 6px; height: 4px; border-radius: 2px; background: var(--fill-primary); box-shadow: 0 9px 0 var(--fill-secondary), 0 18px 0 var(--fill-secondary), 0 27px 0 var(--fill-secondary); }

/* Tool cards (tools/tool-card.tsx, script/mcp/web/browser/question/secret) */
.tx-tcard { display: flex; flex-direction: column; margin-block: 2px; overflow: clip; border-radius: var(--r-control); background: var(--bg-base); box-shadow: inset 0 0 0 1px var(--stroke-quaternary); }
.tx-tcard > .hd { display: flex; align-items: center; gap: 6px; min-height: var(--control-md); padding: 4px 8px; color: var(--content-secondary); white-space: nowrap; }
.tx-tcard > .hd:hover { background: var(--fill-tertiary); }
.tx-tcard .mk { display: inline-flex; width: 14px; justify-content: center; color: var(--content-secondary); flex-shrink: 0; }
.tx-tcard .sub { color: var(--content-primary); overflow: hidden; text-overflow: ellipsis; }
.tx-tcard .muted { color: var(--content-tertiary); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.tx-tcard .aside { margin-inline-start: auto; color: var(--content-tertiary); font-variant-numeric: tabular-nums; }
.tx-tcard .ud { color: var(--content-quaternary); display: inline-flex; }
.tx-tcard > .hd .aside + .ud { margin-inline-start: 0; }
.tx-tcard > .hd .ud:first-of-type:last-child { margin-inline-start: auto; }
.tx-tcard .pv { display: flex; flex-direction: column; padding: 0 8px 4px; }
.tx-tcard .pv .r { display: flex; align-items: center; gap: 6px; min-height: 24px; color: var(--content-secondary); white-space: nowrap; overflow: hidden; }
.tx-tcard .pv .r .mk { color: var(--content-tertiary); }
.tx-tcard .hang { padding-inline-start: 20px; color: var(--danger); font: var(--fs-xs)/var(--lh-sm) var(--font-mono); letter-spacing: normal; padding-bottom: 4px; }
.tx-tcard .body { box-shadow: inset 0 1px 0 var(--stroke-quaternary); padding: 8px; display: flex; flex-direction: column; gap: 8px; }
.tx-tcard .body h4 { margin: 0; font-size: var(--fs-sm); line-height: var(--lh-sm); font-weight: var(--w-medium); color: var(--content-tertiary); letter-spacing: 0; }
.tx-tcard .body dl { margin: 0; display: grid; grid-template-columns: max-content 1fr; column-gap: 12px; row-gap: 2px; font: var(--fs-code)/var(--lh-sm) var(--font-mono); letter-spacing: normal; }
.tx-tcard .body dt { color: var(--content-tertiary); } .tx-tcard .body dd { margin: 0; color: var(--content-secondary); }
.tx-tcard .body .box { padding: 6px 8px; border-radius: 4px; background: var(--tx-mt); max-height: 160px; overflow: auto; font: var(--fs-xs)/var(--lh-sm) var(--font-mono); white-space: pre-wrap; color: var(--content-secondary); letter-spacing: normal; }
.tx-tcard .body pre { margin: 0; font: var(--fs-code)/var(--lh-code) var(--font-mono); letter-spacing: normal; color: var(--content-secondary); overflow-x: auto; }
.tx-tcard .facts { font-size: var(--fs-xs); line-height: var(--lh-xs); color: var(--content-tertiary); }
.tx-shot { margin: 0 8px 8px; height: 132px; border-radius: 6px; box-shadow: inset 0 0 0 var(--hairline) var(--stroke-tertiary); background: var(--bg-muted); display: grid; grid-template-columns: 70px 1fr; gap: 8px; padding: 10px; }
.tx-shot i { display: block; border-radius: 4px; background: var(--fill-secondary); }
.tx-shot b { display: flex; flex-direction: column; gap: 7px; }
.tx-shot b::before, .tx-shot b::after { content: ""; display: block; height: 8px; border-radius: 3px; background: var(--fill-primary); width: 70%; }
.tx-shot b::after { width: 45%; background: var(--fill-secondary); }
.tx-chips { display: flex; flex-wrap: wrap; gap: 4px; padding: 2px 0 2px 20px; }
.tx-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px 2px 6px; border-radius: 999px; background: var(--fill-tertiary); color: var(--content-secondary); font-size: var(--fs-sm); line-height: var(--lh-sm); letter-spacing: 0; }
.tx-chip:hover { background: var(--fill-secondary); color: var(--content-primary); }
.tx-chip .p { color: var(--content-tertiary); }
.tx-chips .more { color: var(--content-tertiary); font-size: var(--fs-sm); align-self: center; }
.tx-qrec { display: flex; flex-direction: column; gap: 12px; padding: 12px 12px 10px; border: 1px solid var(--stroke-quaternary); border-radius: var(--r-control); background: var(--bg-base); font-size: var(--fs-base); line-height: var(--lh-base); letter-spacing: 0; }
.tx-qrec dl { margin: 0; } .tx-qrec dt { color: var(--content-secondary); font-weight: var(--w-medium); }
.tx-qrec dd { margin: 2px 0 0; color: var(--content-primary); } .tx-qrec dd.none { font-style: italic; color: var(--content-secondary); }
.tx-qrec hr { border: 0; height: 1px; background: var(--stroke-quaternary); margin: 0; }
.tx-qrec .foot { color: var(--content-tertiary); font-size: var(--fs-sm); line-height: var(--lh-sm); }

/* Reply (reply-view.tsx / markdown-answer.tsx) */
.tx-reply { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.tx-worked { display: inline-flex; align-items: center; min-height: var(--row-min); color: var(--content-secondary); width: fit-content; }
.tx-acts { display: flex; align-items: center; gap: 4px; font-size: var(--fs-sm); line-height: var(--lh-sm); letter-spacing: 0; }
.tx-acts button { width: 20px; height: 20px; display: grid; place-items: center; border-radius: 6px; color: var(--content-secondary); }
.tx-acts.n button { color: var(--content-tertiary); }
.tx-acts button:hover { background: var(--fill-tertiary); }
.tx-acts time { color: var(--content-tertiary); opacity: 0; transition: opacity var(--dur-fast) var(--ease-out); }
.tx-reply:hover .tx-acts time, .tx-reply:focus-within .tx-acts time, .tx-acts.latest time { opacity: 1; }
.tx-flash { animation: tx-flash 1.2s ease-out 2; border-radius: 6px; }
@keyframes tx-flash { 0%, 8% { opacity: 0.4; background: color-mix(in oklab, var(--danger) 12%, transparent); } 40%, 100% { opacity: 1; background: transparent; } }
@media (prefers-reduced-motion: reduce) { .tx-flash { animation: none; } }

/* Files Changed (changes-footer.tsx / files-changed-card.tsx) */
.tx-files { display: flex; flex-direction: column; width: 100%; padding: 8px 12px 6px; border: 1px solid var(--stroke-tertiary); border-radius: var(--r-card); background: var(--bg-elevated); font-size: var(--fs-base); line-height: var(--lh-base); letter-spacing: 0; color: var(--content-primary); }
.tx-files.l { border-color: var(--stroke-quaternary); padding: 8px 12px; gap: 2px; }
.tx-files .hd { display: flex; align-items: center; gap: 12px; min-height: 20px; }
.tx-files .hd .t { flex: 1; }
.tx-files .hd .rv { margin-block: -2px; height: 24px; padding: 0 8px; border-radius: 8px; color: var(--content-primary); font-weight: var(--w-medium); }
.tx-files .hd .rv:hover { background: var(--fill-tertiary); }
.tx-files .fr { display: flex; align-items: center; gap: 8px; padding: 6px 6px; margin-inline: -6px; border-radius: 8px; color: var(--content-secondary); }
.tx-files.l .fr { min-height: 28px; padding-block: 0; }
.tx-files .fr:hover { background: var(--fill-tertiary); }
.tx-files .fr .ic { width: 16px; display: inline-flex; justify-content: center; position: relative; top: 1px; color: var(--content-tertiary); }
.tx-files .fr .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; letter-spacing: 0.005em; }
.tx-resv { min-height: clamp(0px, calc(100cqb - 320px), 188px); border-radius: var(--r-card); outline: 1px dashed var(--stroke-tertiary); outline-offset: -1px; display: grid; place-items: center; color: var(--content-quaternary); font-size: var(--fs-xs); letter-spacing: 0; }
.hide-annot .tx-resv { outline: none; color: transparent; }

/* Markers (activity.stylex.ts StatusMarker, timeline.tsx, live-turn.tsx) */
.tx-mark { display: flex; align-items: center; gap: 8px; width: 100%; min-height: var(--row-min); padding-block: 2px; color: var(--content-secondary); }
.tx-mark.danger { color: var(--danger); }
.tx-mark.hidden { visibility: hidden; }
.tx-mark .chip { display: inline-flex; align-items: center; gap: 2px; height: 24px; padding: 0 8px; border-radius: 8px; color: var(--content-primary); font-weight: var(--w-medium); font-size: var(--fs-base); }
.tx-mark .chip:hover { background: var(--fill-tertiary); }
.tx-unread { display: flex; align-items: center; gap: 8px; padding-block: 4px; font-size: var(--fs-sm); line-height: var(--lh-sm); color: var(--content-primary); letter-spacing: 0; }
.tx-unread i { flex: 1; height: 1px; background: var(--stroke-quaternary); }
.tx-unread b { font-weight: var(--w-medium); }
.tx-disc .tx-gtog { width: fit-content; min-height: var(--row-min); }
.tx-disc .panel { margin-top: 4px; padding-inline-start: 12px; border-inline-start: 1px solid var(--stroke-tertiary); color: var(--content-secondary); }
.tx-ghost { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; border-radius: var(--r-control); font-size: var(--fs-base); line-height: var(--lh-base); color: var(--content-primary); font-weight: var(--w-medium); letter-spacing: 0; }
.tx-ghost.xs { height: 20px; padding: 0 6px; font-size: var(--fs-sm); margin-top: 4px; color: var(--content-secondary); }
.tx-ghost:hover { background: var(--fill-tertiary); }
.tx-loading { padding-block: 16px; color: var(--content-tertiary); font-size: var(--fs-base); line-height: var(--lh-base); }
.tx-placeholder { height: 24px; display: flex; align-items: center; }
.tx-placeholder i { display: block; width: 220px; height: 12px; border-radius: 999px; background: var(--tx-mt); animation: tx-skel 1.6s ease-in-out infinite; }

/* Skeleton (transcript-skeleton.tsx) */
.tx-skel { display: flex; flex-direction: column; gap: 14px; animation: tx-skel 1.6s ease-in-out infinite; }
.tx-skel .c { height: 58px; margin-top: 10px; border-radius: var(--r-card); background: var(--tx-mt); }
.tx-skel .ls { display: flex; flex-direction: column; gap: 10px; padding-block: 6px; }
.tx-skel .ls i { display: block; height: 12px; border-radius: 999px; background: var(--tx-mt); }
@keyframes tx-skel { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .tx-skel, .tx-placeholder i { animation: none; } }

/* Docked question tray (question-card.tsx, Paper chat-06) */
.tx-qtray { padding: 0 12px 12px; }
.tx-qtray .qh { display: flex; align-items: center; min-height: 36px; color: var(--content-secondary); }
.tx-qtray .qh .sp { flex: 1; }
.tx-qtray .qh button { width: 20px; height: 20px; display: grid; place-items: center; border-radius: 6px; box-shadow: inset 0 0 0 1px var(--stroke-tertiary); }
.tx-qtray .q { font-weight: var(--w-semibold); color: var(--content-primary); }
.tx-qtray .by { color: var(--content-secondary); margin: 6px 0 8px; font-size: var(--fs-sm); }
.tx-qtray .opt { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 8px; border-radius: 8px; background: var(--tx-mt); box-shadow: inset 0 0 0 1px var(--stroke-quaternary); margin-top: 6px; }
.tx-qtray .opt .r { width: 13px; height: 13px; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--content-secondary); }
.tx-qtray .ft { display: flex; align-items: center; margin-top: 8px; }
.tx-qtray .ft .sp { flex: 1; }
.tx-qtray .ft .solid { height: 24px; padding: 0 8px; border-radius: 6px; background: var(--bg-interactive-strong); color: var(--content-on-strong); font-weight: var(--w-medium); }

/* Injected chrome: scroll-to-bottom button, mode badge, flag boxes */
.tx-sb { position: absolute; z-index: 20; width: 28px; height: 28px; border-radius: 999px; display: grid; place-items: center; background: var(--bg-elevated); color: var(--content-secondary); box-shadow: 0 0 0 var(--hairline) var(--stroke-tertiary), var(--shadow-sm); opacity: 0; visibility: hidden; transition: opacity var(--dur-fast) var(--ease-out), visibility var(--dur-fast); translate: -50% 0; }
.tx-sb[data-shown] { opacity: 1; visibility: visible; }
.tx-sb:hover { color: var(--content-primary); }
.tx-badge { position: absolute; z-index: 20; top: 8px; right: 12px; font-size: var(--fs-xs); line-height: 18px; padding: 0 8px; border-radius: 999px; background: var(--fill-secondary); color: var(--content-secondary); pointer-events: none; }
.tx-badge[data-mode="Reading"] { color: var(--tx-warn); }
.tx-flagbox { position: absolute; z-index: 19; pointer-events: none; outline: 1.5px dashed color-mix(in oklab, oklch(66.1% 0.2433 23.68) 70%, transparent); outline-offset: -2px; border-radius: 6px; }
.tx-flagbox span { position: absolute; left: 8px; top: 4px; font-size: var(--fs-xs); line-height: var(--lh-xs); color: var(--danger); background: var(--bg-base); padding: 0 4px; border-radius: 4px; }
.hide-annot .tx-flagbox { display: none; }
`);

  // ───────── Small builders ─────────

  const stats = (add, del) =>
    `<span class="tx-stats">${add != null ? `<span class="add">+${add}</span>` : ""}${del ? `<span class="del">-${del}</span>` : ""}</span>`;
  const chev = (size = 10) => `<span class="tx-chev">${icon("chevron-right", size)}</span>`;
  const leaf = (path) => path.split("/").at(-1);

  // Markdown with file citations written as @@path@@: legacy draws them as cited code, now as a chip.
  const proseHtml = (v, source, tail) => {
    let html = md(source);
    html = html.replace(/@@([^@]+)@@/g, (_, name) =>
      v === LEG
        ? `<code class="tx-cite-l">${name}</code>`
        : `<span class="tx-cite">${icon("file-text", 12)}${name}</span>`,
    );
    if (tail)
      html = html.replace(
        /(<\/(p|li)>)(?![\s\S]*<\/(p|li)>)/,
        `<span class="tail">${esc(tail)}</span>$1`,
      );
    return html;
  };

  // Shell tokens, as shell-call.tsx colours them in the command line of the open panel.
  const shellHtml = (command) => {
    let expect = true;
    return (
      command.match(
        /"(?:[^"\\]|\\.)*"|'[^']*'|\$\{[^}]+\}|\$\w+|&&|\|\||>>|[|;><]|--?\w[\w-]*|\s+|\S+/g,
      ) ?? []
    )
      .map((t) => {
        if (/^\s+$/.test(t)) return t;
        let k = "";
        if (/^(&&|\|\||[|;])$/.test(t)) {
          expect = true;
          return esc(t);
        }
        if (expect) {
          k = "k-cmd";
          expect = false;
        } else if (/^--?\w/.test(t)) k = "k-flag";
        else if (/^["']/.test(t)) k = "k-str";
        else if (/^\$/.test(t)) k = "k-var";
        return k ? `<span class="${k}">${esc(t)}</span>` : esc(t);
      })
      .join("");
  };

  // ───────── Row renderers ─────────

  // The prompt bubble and its sticky wrapper. Sticky rows can't take kit flags (the wrapper would
  // become their containing block), so they draw their own outline through `mark`/`note`.
  Mock.rows["tx-user"] = (r) => {
    const cls = [
      "tx-bubble",
      r.elevated ? "elev" : "",
      r.pending ? "pending" : "",
      r.clamp ? "clamp" : "",
    ].join(" ");
    const inner = r.editing
      ? `<div class="tx-editor"><div class="ed-text">${esc(r.text)}</div><div class="ed-bar">${icon("plus", 14)}<span class="sp"></span><span>${esc(r.model ?? "Claude Sonnet 4.5 High")}</span>${icon("chevron-down", 12)}<span class="send">${icon("arrow-up", 16)}</span></div></div>`
      : `<div class="${cls}" ${r.pending ? 'title="Lands at the next response"' : ""} ${r.editable ? 'role="button" aria-keyshortcuts="F2"' : ""}>${esc(r.text)}</div>`;
    const more = r.more
      ? `<button class="tx-ghost xs" aria-expanded="${!!r.expanded}">${r.expanded ? "Show Less" : "Show More"}</button>`
      : "";
    const box = r.mark
      ? `<div class="flagbox ${r.mark === "good" ? "good" : ""}">${inner}</div>${r.note ? `<div class="annot ${r.mark === "good" ? "good" : ""}" style="background:var(--bg-base)">${esc(r.note)}</div>` : ""}`
      : inner;
    const stick = r.sticky ? `tx-sticky" data-tx-stick="${r.sticky}` : "";
    return `<div class="tx tx-urow ${stick}" data-tx-id="${esc(r.id)}" ${r.guard ? "data-tx-guard" : ""}>${box}${more}</div>`;
  };

  // A report from a subagent or job, as legacy drew it (subagent-call.tsx SubagentReportLine).
  Mock.rows["tx-report"] = (r) =>
    `<div class="tx tx-report" data-tx-id="${esc(r.id)}"><span>${esc(r.state ?? "Done")}</span><span class="ic" style="display:inline-flex;color:var(--content-tertiary)">${icon("agent", 14)}</span><span>${esc(r.title)}</span>${r.held ? '<span class="warn">· Held until your next message</span>' : ""}</div>`;

  Mock.rows["tx-prose"] = (r) =>
    `<div class="tx tx-prose ${r.v === LEG ? "l" : "n"} ${r.flash ? "tx-flash" : ""}" data-tx-id="${esc(r.id)}">${proseHtml(r.v, r.md, r.tail)}</div>`;

  // The reply: "Worked for", the prose, then the action row once the turn has ended.
  Mock.rows["tx-reply"] = (r) => {
    const acts = r.ended
      ? `<div class="tx-acts ${r.v === LEG ? "" : "n"} ${r.latest ? "latest" : ""}"><button aria-label="Copy reply" title="Copy reply">${icon("copy", 14)}</button>${r.fork === false ? "" : `<button aria-label="Fork chat from here" title="Fork chat from here">${icon("fork", 14)}</button>`}<time title="${esc(r.full ?? "Dec 11, 2026, 2:00 PM")}${r.worked ? `\n${esc(r.worked)}` : ""}">${esc(r.time ?? "")}</time></div>`
      : "";
    return `<div class="tx tx-reply ${r.flash ? "tx-flash" : ""}" data-tx-id="${esc(r.id)}">${r.worked && r.ended ? `<span class="tx-worked">${esc(r.worked)}</span>` : ""}<div class="tx-prose ${r.v === LEG ? "l" : "n"}">${proseHtml(r.v, r.md, r.tail)}</div>${acts}</div>`;
  };

  // A step group (step-group.tsx / steps/group.tsx). chev: "hover" (legacy) or "always" (now).
  Mock.rows["tx-group"] = (r, ctx) => {
    const running = !!r.running;
    const items = r.items ?? [];
    const head = `<span class="tx-v ${running ? "pulse" : ""}">${esc(r.verb)}</span>${r.detail ? `<span class="tx-sum">${esc(r.detail)}</span>` : ""}${r.add != null ? stats(r.add, r.del) : ""}`;
    if (!items.length || r.static)
      return `<div class="tx tx-group" data-tx-id="${esc(r.id)}"><div class="tx-gstatus" aria-busy="${running}">${head}</div></div>`;
    const open = !!r.open;
    const preview = !open && running;
    const toggle = `<button class="tx-gtog" aria-expanded="${open}" data-action="toggle" data-arg="${esc(r.id)}">${head}${chev()}</button>`;
    const earlier = r.earlier
      ? `<button class="tx-ghost tx-earlier" style="font-size:var(--fs-sm)">Show ${r.earlier} earlier steps</button>`
      : "";
    const list = `<div class="tx-calls">${earlier}${renderRows(items, ctx)}</div>`;
    const panel = open
      ? list
      : preview
        ? `<div class="tx-preview" data-tx-tail data-step-preview data-action="toggle" data-arg="${esc(r.id)}">${list}</div>`
        : "";
    return `<div class="tx tx-group ${r.chev === "hover" ? "hov" : ""} ${r.peek ? "peek" : ""}" data-tx-id="${esc(r.id)}" ${running ? 'aria-busy="true"' : ""}>${toggle}${panel}</div>`;
  };

  // Prose of a thought in a thinking-only group.
  Mock.rows["tx-thought"] = (r) =>
    `<div class="tx tx-thought tx-prose ${r.v === LEG ? "l" : "n"}">${proseHtml(r.v, r.md, r.tail)}</div>`;

  // ThinkingLine inside a mixed group: folded (title + chevron), unfolded (seen live) or label-only.
  Mock.rows["tx-think"] = (r) => {
    const body = `<div class="tx-thought tx-prose ${r.v === LEG ? "l" : "n"}">${proseHtml(r.v, r.md ?? "", r.tail)}</div>`;
    if (r.form === "unfolded")
      return `<div class="tx tx-think"><span class="lbl ${r.streaming ? "pulse" : ""}">${esc(r.label)}</span>${body}</div>`;
    if (r.form === "label")
      return `<div class="tx tx-think"><span class="lbl">${esc(r.label)}</span></div>`;
    return `<div class="tx tx-think"><button class="tx-gtog" aria-expanded="${!!r.open}" data-action="toggle" data-arg="${esc(r.id)}"><span class="tx-v ${r.streaming ? "pulse" : ""}">${esc(r.label)}</span>${chev()}</button>${r.open ? body : ""}</div>`;
  };

  // One tool line (tool-line.tsx, shell-call.tsx, edit-call.tsx).
  Mock.rows["tx-line"] = (r, ctx) => {
    const running = r.state === "running";
    const expandable = !r.link && !!(r.shell || r.diff || r.loading || r.out);
    const tone = { Failed: "danger", Blocked: "danger", "Needs input": "warn" }[r.outcome] ?? "";
    const dim = r.outcome === "Stopped" || r.outcome === "Interrupted";
    const lead = r.icon
      ? `<span class="ic">${running && r.spin ? icon("loader", 14, "spin") : icon(r.icon, 14)}</span>`
      : "";
    const verb = r.verb ? `<span class="a ${running ? "pulse" : ""}">${esc(r.verb)}</span>` : "";
    const detail = r.file
      ? `<span class="d"><a class="tx-file" href="#" title="${esc(r.title ?? r.file)}">${esc(r.file)}</a>${r.noun ? ` ${esc(r.noun)}` : ""}</span>`
      : (r.detailHtml ?? (r.detail ? `<span class="d">${esc(r.detail)}</span>` : ""));
    const out = r.outcome ? `<span class="tx-out ${tone}">· ${esc(r.outcome)}</span>` : "";
    const body = `${lead}${verb}${detail}${r.add != null ? stats(r.add, r.del) : ""}${out}${expandable ? chev(r.diff || r.loading ? 10 : 12) : ""}`;
    const head = r.link
      ? `<a class="tx-line" href="#" title="${esc(r.title ?? "")}">${body}</a>`
      : expandable
        ? `<div class="tx-line click ${dim ? "dim" : ""}" role="button" aria-expanded="${!!r.open}" data-action="toggle" data-arg="${esc(r.id)}">${body}</div>`
        : `<div class="tx-line ${dim ? "dim" : ""}">${body}</div>`;
    let panel = "";
    if (r.open && r.shell)
      panel = `<div class="tx-shell" role="region" aria-label="Command output"><div class="tx-shell-body"><span class="menu" title="Copy command">${icon("copy", 12)}</span><code class="cmd"><span class="p">$ </span>${shellHtml(r.shell.cmd)}</code>${r.shell.out ? `<pre>${esc(r.shell.out)}${r.shell.moreKb ? `\n<span class="tx-outbox" style="all:unset"><span class="more" style="display:inline-flex;margin:4px 0;height:24px;align-items:center;padding:0 8px;border-radius:8px;box-shadow:inset 0 0 0 1px var(--stroke-tertiary);font-family:var(--font-sans);font-size:var(--fs-sm);color:var(--content-primary);background:var(--bg-elevated)">Show ${esc(r.shell.moreKb)} more</span></span>\n${esc(r.shell.tail ?? "")}` : ""}</pre>` : ""}${r.shell.dur ? `<span class="dur">${esc(r.shell.dur)}</span>` : ""}</div></div>`;
    else if (r.open && r.loading)
      panel = `<p class="tx-note" style="margin:0">${esc(r.loading)}</p>`;
    else if (r.open && r.diff)
      panel = `<div class="tx-diff">${r.diff.map((l) => `<div class="${l[0] === "+" ? "add" : l[0] === "-" ? "del" : l[0] === "@" ? "h" : ""}">${esc(l)}</div>`).join("")}</div>`;
    else if (r.open && r.out)
      panel = `<div class="tx-outbox" role="region" aria-label="Tool output">${esc(r.out)}${r.moreKb ? `\n<span class="more">Show ${esc(r.moreKb)} more</span>\n${esc(r.outTail ?? "")}` : ""}</div>`;
    const imgs = r.images
      ? `<div class="tx-imgs">${Array.from({ length: r.images }, () => '<span class="tx-thumb"></span>').join("")}</div>`
      : "";
    return `<div class="tx" data-tx-id="${esc(r.id)}">${head}${panel}${imgs}</div>`;
  };

  // Shared tool card (tool-card.tsx): header, always-visible preview, panel.
  Mock.rows["tx-card"] = (r, ctx) => {
    const head = `<div class="hd" role="button" data-action="toggle" data-arg="${esc(r.id)}"><span class="mk">${r.running ? icon("loader", 14, "spin") : icon(r.mark, 14)}</span><span>${esc(r.verb)}</span>${r.sub ? `<span class="sub">${esc(r.sub)}</span>` : ""}${r.muted ? `<span class="muted">${esc(r.muted)}</span>` : ""}${r.outcome ? `<span class="tx-out danger">· ${esc(r.outcome)}</span>` : ""}${r.aside ? `<span class="aside">${esc(r.aside)}</span>` : ""}<span class="ud" ${r.aside ? "" : 'style="margin-inline-start:auto"'}>${icon("chevron-up-down", 12)}</span></div>`;
    return `<div class="tx tx-tcard" role="group" aria-label="${esc(r.label ?? r.verb)}" data-tx-id="${esc(r.id)}">${head}${r.preview ?? ""}${r.open ? `<div class="body">${r.body ?? ""}</div>` : ""}</div>`;
  };

  Mock.rows["tx-web"] = (r) =>
    `<div class="tx" data-tx-id="${esc(r.id)}"><div class="tx-line"><span class="ic">${r.running ? icon("loader", 14, "spin") : icon(r.icon ?? "search", 14)}</span><span class="a ${r.running ? "pulse" : ""}">${esc(r.verb)}</span>${r.detailHtml ?? `<span class="d">${esc(r.query ?? "")}</span>`}</div>${r.chips ? `<div class="tx-chips">${r.chips.map((c) => `<a class="tx-chip" href="#">${icon(c.icon ?? "globe", 12)}${esc(c.site)}</a>`).join("")}${r.moreChips ? `<span class="more">+${r.moreChips} more</span>` : ""}</div>` : ""}</div>`;

  Mock.rows["tx-qrec"] = (r) =>
    `<div class="tx tx-qrec" role="group" aria-label="Questions" data-tx-id="${esc(r.id)}">${r.items.map((q, i) => `${i ? "<hr>" : ""}<dl><dt>${esc(q.q)}</dt><dd class="${q.a ? "" : "none"}">${esc(q.a ?? q.none ?? "Waiting for your answer")}</dd></dl>`).join("")}${r.late ? '<div class="foot">Answered after the agent moved on</div>' : ""}</div>`;

  Mock.rows["tx-files"] = (r) => {
    const list = r.files;
    const total = list.length + (r.more ?? 0);
    const title = total === 1 ? "1 File Changed" : `${total} Files Changed`;
    const collapsed = !r.open && list.length > 5;
    const shown = collapsed ? list.slice(0, 4) : list;
    const row = (f) =>
      `<div class="fr" title="${esc(f.path)}" aria-label="Open ${esc(f.path)} in Changes"><span class="ic">${icon(f.path.endsWith(".ts") || f.path.endsWith(".tsx") ? "typescript" : "file-text", 16)}</span><span class="nm">${esc(leaf(f.path))}</span>${stats(f.add, f.del)}</div>`;
    const tail = collapsed
      ? `<div class="fr" role="button" aria-expanded="false" data-action="toggle" data-arg="${esc(r.id)}"><span class="ic">${icon("more-horizontal", 14)}</span><span class="nm">Show ${r.showMore ?? list.length - shown.length} more</span></div>`
      : r.more && r.v !== LEG
        ? `<div class="fr"><span class="ic">${icon("more-horizontal", 14)}</span><span class="nm">+${r.more} more ${r.more === 1 ? "file" : "files"}</span></div>`
        : "";
    return `<section class="tx tx-files ${r.v === LEG ? "l" : ""}" aria-label="${title}" data-tx-id="${esc(r.id)}"><div class="hd"><span class="t">${title}</span><button class="rv">Review</button></div>${shown.map(row).join("")}${tail}</section>`;
  };

  Mock.rows["tx-resv"] = (r) =>
    `<div class="tx tx-resv" data-tx-id="${esc(r.id)}">${esc(r.label ?? "reserved for Files Changed (invisible)")}</div>`;

  Mock.rows["tx-mark"] = (r) =>
    `<div class="tx tx-mark ${r.tone ?? ""} ${r.hidden ? "hidden" : ""}" role="${r.tone === "danger" ? "alert" : "status"}" ${r.title ? `title="${esc(r.title)}"` : ""} data-tx-id="${esc(r.id)}">${r.icon ? icon(r.icon, 14) : ""}<span class="${r.pulse ? "pulse" : ""}">${esc(r.text)}${r.recovery ? ` <button class="chip">${esc(r.recovery)}${r.chipIcon ? icon("chevron-down", 12) : ""}</button>` : ""}</span></div>`;

  // The live row: a label, or the hidden "Planning next moves" that keeps its 22px.
  Mock.rows["tx-live"] = (r) =>
    `<div class="tx tx-mark ${r.label ? "" : "hidden"}" aria-busy="true" data-tx-id="${esc(r.id)}"><span class="${r.label && r.pulse !== false ? "pulse" : ""}">${esc(r.label ?? "Planning next moves")}</span></div>`;

  Mock.rows["tx-unread"] = () =>
    `<div class="tx-unread" data-unread-divider><i aria-hidden="true"></i><b>New</b><i aria-hidden="true"></i></div>`;

  Mock.rows["tx-compact"] = (r) =>
    `<div class="tx tx-disc" data-tx-id="${esc(r.id)}"><button class="tx-gtog" aria-expanded="${!!r.open}" data-action="toggle" data-arg="${esc(r.id)}"><span>Chat context summarized</span>${chev()}</button>${r.open ? `<div class="panel tx-prose l">${md(r.summary)}</div>` : ""}</div>`;

  Mock.rows["tx-skeleton"] = () => {
    const turn = (widths) =>
      `<div><div class="c"></div><div class="ls">${widths.map((w) => `<i style="width:${w}%"></i>`).join("")}</div></div>`;
    return `<div class="tx tx-skel" role="status" aria-label="Loading chat">${turn([28, 92, 84, 61])}${turn([36, 88, 47])}</div>`;
  };

  Mock.rows["tx-loading"] = (r) => `<div class="tx-loading">${esc(r.text)}</div>`;
  Mock.rows["tx-placeholder"] = () =>
    `<div class="tx tx-placeholder" aria-hidden="true"><i></i></div>`;

  // The docked question card (Paper chat-06; question-card.tsx). Used as a composer tray.
  Mock.rows["tx-qtray"] = (r) =>
    `<div class="tray tx-qtray"><div class="qh"><span>Question</span><span class="sp"></span><button aria-label="Collapse">${icon("chevron-down", 12)}</button></div><div class="q">${esc(r.q)}</div><div class="by">Asked by this chat</div>${r.options.map((o) => `<div class="opt"><span class="r"></span>${esc(o)}</div>`).join("")}<div class="ft"><button class="tx-ghost">Dismiss</button><span class="sp"></span><button class="solid">Submit</button></div></div>`;

  // ───────── Layout: turns into kit turns, the legacy way or the ported way ─────────

  // Legacy: a prompt's span holds only its turn's rows; pending prompts, retry, live and the
  // Files Changed summary are rows outside any span (transcript-rows.ts:459-501), each 14px apart.
  // Now: one <section> per server turn holds all of them (chat/transcript.tsx:292-397).
  const layout = (v, turns) => {
    const out = [];
    turns.forEach((t, i) => {
      const latest = i === turns.length - 1;
      const rows = [];
      if (t.prompt) rows.push(t.prompt);
      rows.push(...(t.rows ?? []).filter(Boolean));
      const tail = [];
      if (t.working) for (const s of t.steers ?? []) tail.push(s);
      if (t.retry) tail.push(t.retry);
      if (t.live) tail.push(t.live);
      if (latest && t.changes) tail.push(t.changes);
      if (v === NOW) out.push({ id: t.id ?? Mock.uid("t"), rows: [...rows, ...tail] });
      else {
        out.push({ id: t.id ?? Mock.uid("t"), rows });
        for (const row of tail) out.push({ id: Mock.uid("t"), rows: [row] });
      }
    });
    return out;
  };

  const prompt = (v, text, x = {}) => ({
    type: "tx-user",
    id: x.id ?? Mock.uid("p"),
    text,
    sticky: v === NOW ? "all" : "one",
    guard: v !== NOW,
    elevated: v !== NOW,
    editable: true,
    ...x,
  });
  const steer = (v, text, x = {}) =>
    prompt(v, text, { pending: true, editable: false, sticky: v === NOW ? "all" : false, ...x });

  const shell = (x) => ({
    type: "tx-line",
    id: x.id ?? Mock.uid("sh"),
    verb: x.outcome ? undefined : x.state === "running" ? "Running" : "Ran",
    detail: x.cmd,
    shell: { cmd: x.cmd, out: x.out, dur: x.dur },
    ...x,
  });
  const read = (path, x = {}) => ({
    type: "tx-line",
    id: Mock.uid("rd"),
    verb: x.state === "running" ? "Reading" : "Read",
    detail: leaf(path),
    link: x.state !== "running",
    title: path,
    ...x,
  });
  const edit = (path, add, del, x = {}) => ({
    type: "tx-line",
    id: x.id ?? Mock.uid("ed"),
    verb: x.state === "running" ? "Editing" : "Edited",
    file: leaf(path),
    title: path,
    add,
    del,
    ...x,
  });
  const group = (v, x) => ({
    type: "tx-group",
    id: x.id ?? Mock.uid("g"),
    chev: v === LEG ? "hover" : "always",
    ...x,
  });
  const reply = (v, x) => ({ type: "tx-reply", id: x.id ?? Mock.uid("a"), v, ...x });
  const live = (label, x = {}) => ({ type: "tx-live", id: Mock.uid("lv"), label, ...x });
  const files = (v, list, x = {}) => ({
    type: "tx-files",
    id: x.id ?? Mock.uid("fc"),
    v,
    files: list,
    ...x,
  });
  const resv = (x = {}) => ({ type: "tx-resv", id: Mock.uid("rs"), ...x });
  const prose = (v, src, x = {}) => ({
    type: "tx-prose",
    id: x.id ?? Mock.uid("pr"),
    v,
    md: src,
    ...x,
  });
  const flagNow = (v, row, annot) => (v === NOW ? Object.assign(row, { flag: "bad", annot }) : row);
  const flagPro = (v, row, annot) =>
    v === PRO ? Object.assign(row, { flag: "good", annot }) : row;
  const by = (v, legacy, now, proposed = legacy) =>
    v === LEG ? legacy : v === NOW ? now : proposed;

  // Writes one frame into the state: turns, composer, sidebar and the extras the post-render hook reads.
  const apply = (s, v, f) => {
    const c = s.chats.main;
    c.turns = f.raw ?? layout(v, f.turns ?? []);
    c.running = !!f.running;
    c.composer = {
      ...c.composer,
      running: !!f.running,
      kind: f.running ? "stop" : "send",
      trays: f.trays ?? [],
      text: f.text ?? "",
    };
    if (f.title) {
      c.title = f.title;
      s.sidebar[0].title = f.title;
    }
    s.sidebar[0].status = f.running ? "running" : undefined;
    s.sidebar[0].meta = f.running ? "" : "now";
    c.empty = f.empty;
    c.txScroll = f.scroll;
    c.txButton = f.button ? v : undefined;
    c.txBadge = f.badge;
    c.txTopFade = v !== NOW;
    c.txFlagFade =
      v === NOW && f.flagFade
        ? "No fade above the composer: the dock is a flex sibling, the mask is gone"
        : undefined;
    c.txFocus = f.focus;
  };

  const steps = (titles, frame, notes = []) =>
    titles.map((title, k) => ({ title, do: (s, v) => apply(s, v, frame(v, k)), notes: notes[k] }));

  const LABELS = {
    legacy: "8bfed515f1^:apps/app",
    now: "apps/desktop today",
    proposed: "legacy's look on the new server's data",
  };
  const base = (title) => (v, h) => h.baseState({ title });

  // ───────── Post-render: sticky prompts, preview tails, scroll anchors, injected chrome ─────────

  const applied = new Set();
  const forget = (event) => {
    if (event.target.closest?.(".win")) return;
    applied.clear();
  };
  document.addEventListener("click", forget, true);
  document.addEventListener("keydown", forget, true);

  const chatFor = (vp) => {
    const v = vp.closest("[data-win]")?.dataset.win;
    const pane = vp.closest(".pane");
    return { v, pane, chat: Mock.player.states[v]?.chats?.[pane?.dataset.pane] };
  };

  const update = (vp) => {
    const { pane, chat } = chatFor(vp);
    if (!chat) return;
    const top = vp.getBoundingClientRect().top;
    const all = [...vp.querySelectorAll("[data-tx-stick]")];
    for (const el of all)
      el.classList.toggle(
        "tx-nostick",
        el.hasAttribute("data-tx-guard") && el.offsetHeight >= vp.clientHeight,
      );
    const stuck = all.filter(
      (el) =>
        !el.classList.contains("tx-nostick") &&
        vp.scrollTop > 0 &&
        Math.abs(el.getBoundingClientRect().top - top) < 1,
    );
    for (const el of all) el.classList.remove("tx-stuck");
    for (const el of stuck) if (el.dataset.txStick === "all") el.classList.add("tx-stuck");
    stuck
      .filter((el) => el.dataset.txStick === "one")
      .at(-1)
      ?.classList.add("tx-stuck");
    vp.toggleAttribute(
      "data-tx-topfade",
      !!chat.txTopFade && vp.scrollTop > 0 && stuck.length === 0 && !!vp.querySelector(".tx"),
    );
    const dist = vp.scrollHeight - vp.clientHeight - vp.scrollTop;
    pane.querySelector(".tx-sb")?.toggleAttribute("data-shown", dist > 60);
    const badge = pane.querySelector(".tx-badge");
    if (badge) {
      badge.textContent = dist <= 4 ? "Following" : "Reading";
      badge.dataset.mode = badge.textContent;
    }
  };

  const place = (vp) => {
    const { v, pane, chat } = chatFor(vp);
    if (!chat) return;
    const paneBox = pane.getBoundingClientRect();
    const vpBox = vp.getBoundingClientRect();
    if (chat.txButton && !pane.querySelector(".tx-sb")) {
      const b = document.createElement("button");
      b.className = "tx-sb";
      b.setAttribute("aria-label", "Scroll to bottom");
      b.title = "Scroll to bottom";
      b.innerHTML = icon("arrow-down", 14);
      // Start in its current state so a re-render doesn't replay the fade.
      b.toggleAttribute("data-shown", vp.scrollHeight - vp.clientHeight - vp.scrollTop > 60);
      pane.append(b);
    }
    const sb = pane.querySelector(".tx-sb");
    if (sb) {
      // Legacy: centred in the pills row, 8px above the composer (composer.stylex.ts:72-111).
      // Now: 8px above the bottom of the transcript frame, so above every tray (transcript.stylex.ts:56-70).
      const composer = pane.querySelector(".composer")?.getBoundingClientRect();
      const bottom = chat.txButton === NOW || !composer ? vpBox.bottom - 8 : composer.top - 8;
      sb.style.left = `${vpBox.left - paneBox.left + vpBox.width / 2}px`;
      sb.style.top = `${bottom - 28 - paneBox.top}px`;
    }
    if (chat.txBadge && !pane.querySelector(".tx-badge")) {
      const b = document.createElement("span");
      b.className = "tx-badge";
      pane.append(b);
    }
    if (chat.txFlagFade && !pane.querySelector(".tx-flagbox")) {
      const f = document.createElement("div");
      f.className = "tx-flagbox";
      f.style.left = `${vpBox.left - paneBox.left + 8}px`;
      f.style.width = `${vpBox.width - 16}px`;
      f.style.top = `${vpBox.bottom - paneBox.top - 40}px`;
      f.style.height = "36px";
      f.innerHTML = `<span>${esc(chat.txFlagFade)}</span>`;
      pane.append(f);
    }
  };

  const post = () => {
    for (const vp of document.querySelectorAll("[data-viewport]")) {
      const { v, pane, chat } = chatFor(vp);
      if (!chat) continue;
      for (const t of vp.querySelectorAll("[data-tx-tail]")) {
        t.scrollTop = t.scrollHeight;
        t.toggleAttribute("data-overflow", t.scrollHeight > t.clientHeight + 1);
      }
      const key = `${Mock.player.id}/${Mock.player.step}/${v}/${pane.dataset.pane}`;
      if (chat.txScroll && !applied.has(key)) {
        applied.add(key);
        const s = chat.txScroll;
        if (s === "top") vp.scrollTop = 0;
        else if (s.row) {
          const el = vp.querySelector(`[data-tx-id="${s.row}"]`);
          if (el) {
            // Measure with nothing stuck, so a sticky row reports its place in the flow.
            vp.scrollTop = 0;
            vp.scrollTop =
              el.getBoundingClientRect().top - vp.getBoundingClientRect().top - (s.offset ?? 0);
          }
        }
      }
      place(vp);
      update(vp);
      if (chat.txFocus && !applied.has(`${key}/focus`)) {
        applied.add(`${key}/focus`);
        pane.querySelector("[data-composer]")?.focus({ preventScroll: true });
      }
    }
    // Layout can still move after the first paint (fonts, the dock): place the chrome again.
    requestAnimationFrame(() => {
      for (const vp of document.querySelectorAll("[data-viewport]")) {
        place(vp);
        update(vp);
      }
    });
  };

  const bench = () => document.getElementById("bench");
  const observe = () => {
    if (!bench()) return setTimeout(observe, 0);
    new MutationObserver(post).observe(bench(), { childList: true });
    document.fonts?.ready.then(() => {
      applied.clear();
      post();
    });
  };
  observe();

  document.addEventListener(
    "scroll",
    (event) => {
      if (event.target.matches?.("[data-viewport]")) {
        place(event.target);
        update(event.target);
      }
    },
    true,
  );

  // Scroll-to-bottom: follow the end and focus the composer, without scrolling for the focus.
  document.addEventListener("click", (event) => {
    const b = event.target.closest?.(".tx-sb");
    if (!b) return;
    const pane = b.closest(".pane");
    const vp = pane.querySelector("[data-viewport]");
    vp.scrollTo({ top: vp.scrollHeight, behavior: "smooth" });
    pane.querySelector("[data-composer]")?.focus({ preventScroll: true });
  });

  // ───────── Shared fixture content ─────────

  const A_PROMPT = "Keep pinned chats visible when I load older conversations.";
  const A_CMD = "pnpm --dir apps/renderer test";
  const A_OUT = ` RUN  v3.2.4 /Users/ana/nyte/apps/renderer

 ✓ src/feeds/chat-pages.test.ts (12 tests) 41ms
 ✓ src/feeds/chat-list.test.ts (8 tests) 22ms

 Test Files  2 passed (2)
      Tests  20 passed (20)
   Duration  1.84s`;
  const A_REPLY =
    "I updated `displayChats` in @@chat-pages.ts@@. It now combines recent, pinned and older conversations by chat ID.\n\n- An older copy can’t overwrite a newer title or unread state.\n- Each chat appears once.\n\nThe regression tests cover both overlapping pages and an empty first page.";
  const A_FILES = [
    { path: "apps/renderer/src/feeds/chat-pages.ts", add: 12, del: 4 },
    { path: "apps/renderer/src/feeds/chat-pages.test.ts", add: 16, del: 3 },
  ];
  const B_PROMPT = "Check the archive and search results too.";
  const B_THOUGHT =
    "**Tracing the archive path**\n\nArchived chats come from `listArchived()`, which pages separately from the main list. A chat that is pinned and archived could arrive from both feeds, so the dedupe has to run after the merge, not inside each page.";

  const turnA = (v, x = {}) => ({
    id: "tA",
    prompt: prompt(v, A_PROMPT, { id: "pA" }),
    rows: [
      shell({ id: "shA", cmd: A_CMD, out: A_OUT, dur: "3.8s" }),
      reply(v, {
        id: "aA",
        worked: "Worked for 19s",
        md: A_REPLY,
        ended: true,
        time: "3h ago",
        ...x.reply,
      }),
    ],
  });

  // ───────── T1 Completed turn ─────────

  Mock.scenario({
    id: "tx-completed-turn",
    area: "Transcript",
    code: "T1",
    title: "A turn from prompt to Files Changed",
    blurb:
      "Paper chat-02 played forward: the prompt, a live step group, a reply that streams, then the turn ends with “Worked for”, the action row and Files Changed. Watch the end of the turn: legacy keeps the reply's row, now swaps it for a new one.",
    labels: LABELS,
    initial: base("Keep pinned chats visible"),
    steps: steps(
      [
        "Send the prompt",
        "Run the tests",
        "The reply streams",
        "The turn ends",
        "Open the command",
      ],
      (v, k) => {
        const t = { id: "t1", prompt: prompt(v, A_PROMPT, { id: "p1" }), rows: [], working: k < 3 };
        if (k === 0) t.live = live("Planning next moves");
        if (k === 1) {
          const g = group(v, {
            id: "g1",
            verb: "Running",
            detail: "1 command",
            running: true,
            items: [shell({ id: "s1", cmd: A_CMD, state: "running" })],
          });
          t.rows.push(g);
          t.live = live();
        }
        if (k >= 2)
          t.rows.push(shell({ id: "s1", cmd: A_CMD, out: A_OUT, dur: "3.8s", open: k === 4 }));
        if (k === 2) {
          t.rows.push(
            by(
              v,
              reply(v, {
                id: "r1",
                md: "I updated `displayChats` in @@chat-pages.ts@@. It now combines recent, pinned and older conversations by chat ID.\n\n- An older copy can’t overwrite",
                tail: " a newer title",
              }),
              prose(
                v,
                "I updated `displayChats` in @@chat-pages.ts@@. It now combines recent, pinned and older conversations by chat ID.\n\n- An older copy can’t overwrite",
                { id: "resp-live-tx_3", tail: " a newer title" },
              ),
            ),
          );
          t.live = live();
        }
        if (k >= 3) {
          const r = reply(v, {
            id: v === NOW ? "answer-entry_A6" : "r1",
            md: A_REPLY,
            ended: true,
            latest: true,
            worked: by(v, "Worked for 19s", "Worked for 21s"),
            time: by(v, "Just now", "just now"),
            flash: v === NOW && k === 3,
          });
          flagNow(
            v,
            r,
            "New row (answer:entry_A6) replaces the streamed one: flashes. Worked for = run.created_at → ended_at, queue included; “just now” is lowercase",
          );
          if (k === 3)
            flagPro(v, r, "Same row as the stream; Worked for counts turn start → reply");
          t.rows.push(r);
        }
        t.changes = k < 3 ? resv() : files(v, A_FILES, { id: "fc1" });
        return { turns: [t], running: k < 3, scroll: k === 4 ? "top" : undefined };
      },
      [
        {
          all: "<p>The prompt lands in its sticky row. While the run plans, the live row says <code>Planning next moves</code> after 200 ms (pulse 1.6s). Under it sits the invisible Files Changed reservation (dashed here): <code>clamp(0px, 100cqb − 320px, 188px)</code>.</p>",
          legacy:
            "<p>The live row and the reservation are rows <em>outside</em> the prompt's span, 14px apart (<code>transcript-rows.ts:476-501</code>).</p>",
          now: "<p>Both sit inside the turn's <code>&lt;section&gt;</code> at an 8px gap (<code>chat/transcript.tsx:383-397</code>), so the sticky prompt's containing block includes them.</p>",
          proposed:
            "<p>Render live, retry and changes after the <code>&lt;/section&gt;</code>, 14px apart, as legacy did.</p>",
        },
        {
          all: "<p>A running group always shows as a group, even with one call. Its live headline is a progressive verb plus a tally: <code>Running</code> · <code>1 command</code>. The preview below (max 144px) tails the running line.</p>",
          legacy:
            "<p>Closed-group chevron is hidden until hover or focus (<code>step-group.stylex.ts:12-16</code>). Hover the header to see it.</p>",
          now: '<p>Chevron always visible: <code>"--_group-chevron-opacity": 1</code> (<code>steps/group.stylex.ts:12</code>, commit 486ea9bab9, to match Paper chat-03).</p>',
          proposed:
            "<p>Keep Now's always-visible chevron: it is the only sign the group opens. Legacy hid it until hover, so nothing told you a settled group held anything.</p>",
        },
        {
          all: "<p>The group settles. A settled run of steps holding a single tool renders as a bare line, so the group becomes <code>Ran pnpm --dir apps/renderer test</code>. This is why Paper shows that line above “Worked for”. The reply streams below it, with no actions yet.</p>",
          now: "<p>The streaming text is a <code>response</code> part keyed by the engine's live item id (<code>response:tx_3</code>), drawn as bare <code>Prose</code> (<code>chat/transcript.tsx:138-149</code>).</p>",
        },
        {
          all: "<p>The turn ends. “Worked for” heads the reply, the action row appears (copy, fork, time; the latest reply's time is always visible), and the reservation becomes the card.</p>",
          legacy:
            "<p>The same response row flips <code>ended</code> (<code>transcript-rows.ts:297-311</code>). <code>workedMs</code> runs from <code>turn.startedAt</code> to the reply (<code>:365-403</code>), formatted <code>Worked for 19s</code>, ceil to the second. Time reads <code>Just now</code>.</p>",
          now: "<p>The answer's text step is dropped from the parts (<code>work-to-messages.ts:384</code>) and <code>turn.answer</code> mounts a new <code>answer:</code> row (<code>transcript.tsx:330-353</code>). The DOM is replaced: a flash and a height jump, which breaks rule 19. “Worked for” uses <code>run.ended_at − run.created_at</code> (<code>:272-280</code>), and <code>created_at</code> is admission time, so queue time counts. <code>replyAge</code> says <code>just now</code> (<code>format.ts:24-28</code>).</p>",
          proposed:
            "<p>One reply row keyed by the turn, from first token to end. Ask the server for the live text item's future step key (or key the row by turn), and compute “Worked for” per turn from step times with <code>formatWholeDuration</code> and ceil.</p>",
        },
        {
          all: "<p>Click the line to open it. The panel shows <code>$ </code>, the command in shell colours (command orange, flags teal), the output, then <code>3.8s</code>, plus a copy button at the top right. The line's chevron is hover-only in all three.</p>",
          now: "<p>Same panel, but the first open frame shows the first 2 KB from <code>step.text</code> until <code>entries.read</code> returns the whole result (<code>use-full-result.ts:6-25</code>).</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Reply row remounts at turn end</b> (now). The streamed Prose and the answer are different rows. Cause: renderer + sdk (<code>work-to-messages.ts:384</code>), plus live ids ≠ step keys (<code>server/chats/live.go:181</code> vs <code>work.go:176</code>).</li><li><b>“Worked for” is run time</b>: queue included, same number on every turn of a run, no hours (<code>format.ts:31-37</code>).</li><li><b>Live and changes rows sit inside the prompt's section</b> (8px instead of 14px, under the sticky prompt).</li><li>Group chevron always visible: an improvement over legacy's hover-only chevron, kept.</li><li>Intended Paper changes kept in now and proposed: bubble <code>bgMuted</code>, tertiary action icons, dot bullets, citation chip, Files card border <code>strokeTertiary</code>.</li></ol>",
    refs: [
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript-rows.ts:297-311,365-403,476-501",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/reply-view.tsx:21-147",
      "apps/desktop/src/renderer/chat/transcript.tsx:138-149,272-280,330-397",
      "apps/desktop/src/renderer/chat/markdown-answer.tsx:30-131",
      "packages/sdk/src/view/work-to-messages.ts:384",
      "packages/sdk/src/view/format.ts:24-37",
      "apps/desktop/src/renderer/chat/steps/group.stylex.ts:12",
    ],
  });

  // ───────── T2 Step groups ─────────

  const T2_PROMPT = "The login test fails about 1 in 5 runs. Find out why and fix it.";
  const T2_THOUGHT =
    "**Reading the test**\n\nThe test logs in, then immediately reads `session.token`. If `refreshSession()` resolves after the assertion, the token is still `undefined`. That would explain a 1-in-5 failure.";
  const T2_FAIL = ` FAIL  src/auth/login.test.ts > logs in and keeps the session
AssertionError: expected undefined to be 'tok_7f3a'
 ❯ src/auth/login.test.ts:28:31

 Test Files  1 failed (1)
      Tests  2 failed | 18 passed (20)
Exit code 1.`;
  const T2_PASS = ` ✓ src/auth/login.test.ts (20 tests) 2.31s

 Test Files  1 passed (1)
      Tests  20 passed (20)`;
  const T2_DIFF = [
    "@@ -41,7 +41,9 @@ export async function login(credentials: Credentials) {",
    "   const session = await api.createSession(credentials);",
    "-  refreshSession();",
    "+  // The token must land before callers read it.",
    "+  await refreshSession();",
    "+  emitSessionChanged(session.id);",
    "   return session;",
    " }",
  ];

  Mock.scenario({
    id: "tx-step-groups",
    area: "Transcript",
    code: "T2",
    title: "Step groups: headlines, chevrons, contents",
    blurb:
      "A settled turn with two step groups split by narration. Open them to see a folded thought, a failed command, an edit with its diff. The last step is a gallery of every headline form.",
    labels: LABELS,
    initial: base("Fix flaky login test"),
    steps: steps(
      [
        "Settled turn, groups closed",
        "Open the first group",
        "Open the thought and the failed run",
        "Open the second group and the edit",
        "Headline gallery",
      ],
      (v, k) => {
        if (k === 4) {
          const g = (verb, detail, add, del) =>
            group(v, { verb, detail, add, del, items: [shell({ cmd: "pnpm test" })] });
          const rows = [
            g("Edited", "chat-pages.ts, explored 3 files, ran 2 commands", 12, 4),
            g("Explored", "1 directory, 1 file"),
            g("Explored", "auth.ts"),
            g("Ran", "2 commands"),
            g("Ran", "1 tool"),
            g("2 commands succeeded, 1 failed"),
            g("1 file read, 1 failed, 2 stopped"),
            g("2 calls stopped"),
            g("1 call failed"),
            group(v, {
              verb: "Checking pinned chat order",
              detail: "4s",
              items: [
                {
                  type: "tx-thought",
                  v,
                  md: "Merging by id and re-sorting pinned first keeps them visible.",
                },
              ],
            }),
            group(v, {
              verb: "Thought",
              detail: "12s",
              items: [{ type: "tx-thought", v, md: "Nothing to change in the search index." }],
            }),
            group(v, { verb: "Only a heading", detail: "3s", static: true, items: [] }),
            shell({ cmd: "pnpm --dir apps/renderer test" }),
            group(v, {
              verb: "Exploring",
              detail: "2 files",
              running: true,
              items: [read("src/a.ts"), read("src/b.ts", { state: "running" })],
            }),
          ];
          return {
            turns: [{ prompt: prompt(v, "Show me every headline form."), rows }],
            scroll: { row: rows[0].id, offset: 80 },
          };
        }
        const think = {
          type: "tx-think",
          id: "th1",
          v,
          form: "folded",
          label: "Reading the test",
          md: "The test logs in, then immediately reads `session.token`. If `refreshSession()` resolves after the assertion, the token is still `undefined`. That would explain a 1-in-5 failure.",
          open: k >= 2,
        };
        const fail = shell({
          id: "f1",
          cmd: "pnpm vitest run src/auth --repeat 10",
          outcome: "Failed",
          out: T2_FAIL,
          dur: "11.5s",
          open: k >= 2,
        });
        const gA = group(v, {
          id: "gA",
          verb: "2 files read, 1 failed",
          open: k >= 1,
          items: [think, read("src/auth/login.test.ts"), read("src/auth/session.ts"), fail],
        });
        const editRow =
          v === NOW
            ? edit("src/auth/session.ts", 3, 1, {
                id: "e1",
                open: k >= 3,
                loading: "Loading the diff…",
                flag: k >= 3 ? "bad" : undefined,
                annot:
                  k >= 3
                    ? "Diff loads from git.blob on open; no chevron at all without a folder or kept blobs"
                    : undefined,
              })
            : edit("src/auth/session.ts", 3, 1, { id: "e1", open: k >= 3, diff: T2_DIFF });
        if (v === PRO && k >= 3)
          flagPro(v, editRow, "Prefetch both blobs on hover/focus so the diff opens at once");
        const gB = group(v, {
          id: "gB",
          verb: "Edited",
          detail: "session.ts, ran 1 command",
          add: 3,
          del: 1,
          open: k >= 3,
          items: [
            editRow,
            shell({ cmd: "pnpm vitest run src/auth --repeat 10", out: T2_PASS, dur: "9.8s" }),
          ],
        });
        if (k === 0) {
          if (v === "legacy") gA.peek = false;
        }
        const t = {
          prompt: prompt(v, T2_PROMPT),
          rows: [
            gA,
            prose(
              v,
              "The refresh in @@session.ts@@ isn’t awaited, so the assertion can run before the token lands. I’ll await it.",
            ),
            gB,
            reply(v, {
              md: "The test raced the session refresh. `login()` now awaits `refreshSession()` before it resolves, and ten runs in a row pass.",
              worked: "Worked for 1m 4s",
              ended: true,
              latest: true,
              time: "2m ago",
            }),
          ],
          changes: files(v, [{ path: "src/auth/session.ts", add: 3, del: 1 }]),
        };
        return {
          title: "Fix flaky login test",
          turns: [t],
          scroll:
            k === 3 ? { row: "gB", offset: 72 } : k >= 1 ? { row: "gA", offset: 72 } : undefined,
        };
      },
      [
        {
          all: "<p>Two groups: the first has a failure, so its headline is the landed list followed by trouble counts, all in the verb span: <code>2 files read, 1 failed</code>. The second succeeded: verb <code>Edited</code>, detail <code>session.ts, ran 1 command</code>, then <code>+3 -1</code>.</p>",
          legacy:
            "<p>No chevron until you hover the group or focus it. Cursor stays the arrow (pointer cursors were off by default: <code>preferences/index.ts:78-82</code>).</p>",
          now: "<p>Chevrons always on and the cursor is a hand (<code>--nyte-cursor-interactive: pointer</code>; the old arrow theme wasn't ported).</p>",
          proposed:
            "<p>Chevron always visible, as Now: it says the group expands. Arrow cursor as legacy.</p>",
        },
        {
          all: "<p>Open: entries 6px apart. A thought that wasn't seen live shows <em>folded</em> with its reasoning title (<code>Reading the test</code>). Reads are file links, not expandable. The failed run has no verb: <code>pnpm vitest run src/auth --repeat 10 · Failed</code> with the outcome in red.</p>",
          now: "<p>Open state lives in a module-level map (<code>use-group-open.ts:11</code>). Reload and this group is closed again. Legacy persisted it per session (<code>drafts.ts:338-347</code>).</p>",
        },
        {
          all: "<p>The thought panel animates height and opacity over 150ms. The failed run's panel ends with <code>Exit code 1.</code>: the exit code is only ever a line of output.</p>",
          now: "<p>Saved thoughts are the first 2 KB of the text (<code>server/chats/turns.go:22</code>), see T4.</p>",
        },
        {
          all: "<p>The edit line: <code>Edited</code>, the file as a link (path in its tooltip), <code>+3 -1</code>, and a 10px chevron.</p>",
          legacy:
            "<p>The diff renders at once from the tool's <code>output.patch</code> (<code>chats/edit-patch.ts:13-28</code>).</p>",
          now: "<p>The server sends blob ids, not a patch, so opening reads <code>git.blob</code> twice. First frame: <code>Loading the diff…</code>. With no folder, or blobs not kept, the line has no chevron at all (<code>edit-call.tsx:127</code>).</p>",
          proposed:
            "<p>Prefetch on hover or focus, or have the server inline patches under a few KB.</p>",
        },
        {
          all: "<p>Every settled form from <code>group-headline.ts</code>, identical in all three (line-for-line port). The trouble forms put everything in the verb span. Thought-only groups use the last reasoning heading plus a whole-second duration (hidden under 500ms). A lone heading with no body is a static status, with no chevron. A single settled tool is a bare line. A running group always shows as a group.</p>",
        },
      ],
    ),
    findings:
      "<ol><li>Headlines and entries are a faithful port (<code>group-headline.ts</code> = <code>step-group-presentation.ts</code>).</li><li><b>Hand cursor</b> on headers (renderer). The always-visible chevron is kept: it is the affordance that the group expands.</li><li><b>Open state not persisted</b> (renderer).</li><li><b>Edit diffs load late</b> or can't open (server sends blob ids).</li><li>Density setting (Compact/Balanced/Detailed) dropped; now behaves as Compact. A product call, not drawn.</li></ol>",
    refs: [
      "packages/sdk/src/view/group-headline.ts:66-212",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/step-group.stylex.ts:6-81",
      "apps/desktop/src/renderer/chat/steps/group.tsx:89-91",
      "apps/desktop/src/renderer/chat/steps/use-group-open.ts:11",
      "apps/desktop/src/renderer/chat/tools/edit-call.tsx:127-141,190-204",
      "/tmp/nyte-legacy/apps/app/src/chat/tools/edit-call.tsx:254-309",
    ],
  });

  // ───────── T3 Live turn ─────────

  const liveItems = (v, k, x = {}) => {
    const thought = {
      type: "tx-think",
      id: "lth",
      v,
      form: "unfolded",
      label: "Thought",
      md: B_THOUGHT,
    };
    const items = [
      thought,
      read("apps/renderer/src/feeds/chat-search.ts"),
      read("apps/renderer/src/feeds/archive.ts", k === 2 ? { state: "running" } : {}),
    ];
    if (k >= 3)
      items.push(
        edit("apps/renderer/src/feeds/chat-search.ts", 6, 2),
        shell({
          cmd: "pnpm vitest run src/feeds",
          state: k === 3 || x.live ? "running" : undefined,
          out:
            k >= 4
              ? " ✓ src/feeds/chat-search.test.ts (9 tests) 30ms\n\n Test Files  1 passed (1)"
              : undefined,
          dur: k >= 4 ? "2.6s" : undefined,
        }),
      );
    return items;
  };

  Mock.scenario({
    id: "tx-live-turn",
    area: "Transcript",
    code: "T3",
    title: "Live turn: preview, headline and settle",
    blurb:
      "Paper chat-03 played forward: planning, a thinking-only group, then exploring, editing and running with the preview tailing the newest step. Then the group settles while you have it open. The last step sets Paper's “Working …” line beside legacy's headline.",
    labels: LABELS,
    initial: base("Keep pinned chats visible"),
    steps: steps(
      [
        "Planning",
        "Thinking",
        "Exploring",
        "Editing and running (you open the group)",
        "Narration arrives, the group settles",
        "Option B: Paper's “Working …” line",
      ],
      (v, k) => {
        const t = {
          id: "t3",
          prompt: prompt(v, B_PROMPT, { id: "p3" }),
          rows: [],
          working: true,
          live: live(),
          changes: resv(),
        };
        if (k === 0) t.live = live("Planning next moves");
        if (k === 1)
          t.rows.push(
            group(v, {
              id: "g3",
              verb: "Thinking",
              running: true,
              items: [
                {
                  type: "tx-thought",
                  v,
                  md: "**Tracing the archive path**\n\nArchived chats come from `listArchived()`, which pages separately from the main list. A chat that is pinned and archived could arrive from",
                  tail: " both feeds",
                },
              ],
            }),
          );
        if (k === 2)
          t.rows.push(
            group(v, {
              id: "g3",
              verb: "Exploring",
              detail: "2 files",
              running: true,
              items: liveItems(v, 2),
            }),
          );
        if (k === 3)
          t.rows.push(
            group(v, {
              id: "g3",
              verb: "Editing",
              detail: "chat-search.ts, explored 2 files, ran 1 command",
              add: 6,
              del: 2,
              running: true,
              open: true,
              items: liveItems(v, 3),
            }),
          );
        if (k === 4) {
          const items = liveItems(v, 4);
          if (v === NOW)
            items[0] = {
              type: "tx-think",
              id: "lth2",
              v,
              form: "folded",
              label: "Tracing the archive path",
              md: B_THOUGHT.replace(/^\*\*.*\*\*\n\n/, ""),
            };
          const g = group(v, {
            id: v === NOW ? "g3-saved" : "g3",
            verb: "Edited",
            detail: "chat-search.ts, explored 2 files, ran 1 command",
            add: 6,
            del: 2,
            open: v !== NOW,
            items,
          });
          flagNow(
            v,
            g,
            "Remounted: the group key moved from the live thought id to the saved step key, so it snapped shut. Open it: the thought you watched is folded again",
          );
          flagPro(v, g, "Stays open: the key is stable from live to saved");
          t.rows.push(
            g,
            prose(v, "I’ll check how search results and archived chats handle duplicate IDs.", {
              tail: "",
            }),
          );
        }
        if (k === 5) {
          if (v === NOW) {
            t.rows.push(
              flagNow(
                v,
                prose(v, "I’ll check how search results and archived chats handle duplicate IDs."),
                "Paper's fixture has no steps (EMPTY_WORK): today's code draws no group at all here",
              ),
            );
          } else if (v === PRO) {
            const g = {
              type: "tx-group",
              id: "gB",
              chev: "always",
              verb: "Working",
              detail: "Checking archived chats",
              running: true,
              items: liveItems(v, 3, { live: true }),
            };
            g.flag = "good";
            g.annot =
              "Option B (Paper): “Working” + turn.work.last. With real data work.last is a call label: “Working $ pnpm vitest run src/feeds”";
            t.rows.push(
              g,
              prose(v, "I’ll check how search results and archived chats handle duplicate IDs."),
            );
          } else {
            t.rows.push(
              group(v, {
                id: "g3",
                verb: "Editing",
                detail: "chat-search.ts, explored 2 files, ran 1 command",
                add: 6,
                del: 2,
                running: true,
                items: liveItems(v, 3, { live: true }),
              }),
              prose(v, "I’ll check how search results and archived chats handle duplicate IDs."),
            );
          }
        }
        return { turns: [t], running: true, scroll: "top" };
      },
      [
        {
          all: "<p>Nothing is in flight: the live row waits 200ms, then pulses <code>Planning next moves</code>, and after 15s <code>Taking longer than expected…</code> (<code>planning-time.ts</code>, identical in both).</p>",
        },
        {
          all: "<p>A thinking-only live group: header <code>Thinking</code> (colour pulse, secondary ↔ tertiary, 1.6s ease-in-out). Below it, the preview holds the thought as tertiary prose, max 144px, pinned to its tail. A 32px top fade appears once it overflows. Scroll up inside it to pause the tail; reach its end to resume (<code>live-preview-pin.ts</code>, byte-identical). Click the preview to open the group.</p>",
          now: "<p>Same, but the chevron is visible.</p>",
        },
        {
          all: "<p>Tools join: the live verb follows the lead kind (edit → <code>Editing</code>; read or list → <code>Exploring</code>; otherwise <code>Running</code>), and the detail tallies calls that haven't failed or stopped: <code>2 files</code>. The thought you watched stays <em>unfolded</em>: a static <code>Thought</code> label with its prose. The live row stays hidden (22px reserved) until 15s.</p>",
        },
        {
          all: "<p>You click the group: it expands to the full list. The running command pulses on the last line, and the headline reads <code>Editing · chat-search.ts, explored 2 files, ran 1 command +6 -2</code>.</p>",
        },
        {
          all: "<p>Narration arrives, so the group is no longer the last part. It settles to <code>Edited · …</code>.</p>",
          legacy:
            "<p>Your open state is keyed by the first message id, which is the same live or saved, so the group stays open. The thought keeps its unfolded form.</p>",
          now: "<p>Live items carry the engine's item id; saved steps are keyed <code>&lt;entry&gt;:&lt;part&gt;</code> (<code>server/chats/work.go:176</code>, <code>live.go:181,263</code>). The group's React key, its <code>openKey</code> and the thought's <code>live:</code> key all change, so it remounts closed, and its thought comes back folded with a title.</p>",
          proposed:
            "<p>Send the future step key on <code>LiveItem</code> (or entry + part index) so ids hold from live to saved.</p>",
        },
        {
          all: "<p><b>Option A (legacy, recommended)</b>: a progressive verb from the lead kind plus a tally (<code>Editing · chat-search.ts, explored 2 files, ran 1 command</code>). It is computed from data the server already sends, says what kind of work is going on, and settles into the same words in the past tense (<code>Edited · …</code>) without a jump.</p><p><b>Option B (Paper chat-03)</b>: <code>Working</code> + <code>turn.work.last</code> (<code>git show ec5d6c9341:…/work-summary.tsx:46-56</code>). “Working” carries no information, and <code>work.last</code> is the last call's raw label (<code>$ pnpm vitest run src/feeds</code>, <code>read src/feeds/archive.ts</code>), not a phrase like “Checking archived chats”. To read like Paper, the agent would have to emit step titles, which no engine sends. Keep the visible chevron; keep legacy's words.</p>",
          now: "<p>Paper's fixture has <code>EMPTY_WORK</code>, so today's code draws only the prose and a hidden live row: no line at all where Paper shows one.</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Groups and thoughts remount when a streamed thought is saved</b> (server ids). The group closes, the morph and the preview's pin are lost, and seen thoughts come back folded.</li><li><b>Paper's “Working &lt;headline&gt;” never existed in legacy</b>. Recommend Option A: legacy verbs and tally, with the always-visible chevron.</li><li>Preview tail, pin and planning timings are identical to legacy.</li></ol>",
    refs: [
      "packages/sdk/src/view/group-headline.ts:66-87",
      "packages/sdk/src/view/transcript-turns.ts:89-91,178-188",
      "apps/desktop/src/renderer/chat/steps/use-group-open.ts:19-57",
      "apps/desktop/src/renderer/chat/steps/live-preview-pin.ts",
      "server/chats/live.go:181,263",
      "server/chats/work.go:176",
      "git show ec5d6c9341:apps/desktop/src/renderer/chat/work-summary.tsx:46-56,183-185",
    ],
  });

  // ───────── T4 Thinking ─────────

  const T4_FULL = `**Reading the pager**

\`loadOlder()\` asks the server for the page before the oldest visible chat, using the oldest row's \`updatedAt\` as the cursor. Each page comes back sorted by recency and replaces \`state.chats\` wholesale rather than merging into it. That is fine for the plain list, because every row in the new page is older than every row already shown, but it means anything that was spliced into the list by other code is dropped on each page. The replace happens in \`applyPage()\`, which was written before pinning existed and still assumes the server's page is the whole truth for that range.

**Following pinned chats**

Pinned chats are fetched once at startup by \`loadPinned()\` and spliced to the top of \`state.chats\` with \`unshift\`. They are not part of any page. When the reader scrolls and a page replaces the list, the splice is gone, so the pinned rows vanish until the next full refresh, which only happens on focus or after a reconnect. Archived chats take a third path through \`listArchived()\`, but they are filtered out of the main list before display, so they don't interact with this bug. Search results bypass the list entirely and render from their own store, which explains why the reporter saw pinned chats in search but not in the sidebar. I checked the history: the splice was added in the commit that introduced pinning, and nobody revisited \`applyPage()\` afterwards. The focus handler that triggers the full refresh also resets the scroll position, which is why the bug looks intermittent: anyone who switches windows while reading gets the pinned rows back and loses their place, so the two symptoms were filed as separate issues (ENG-398 and ENG-412). Unread counts on pinned rows go stale for the same reason, because the badge reads from the spliced copy that never receives updates once a page has replaced it. Before changing anything I want to confirm the order the server returns rows in, since a merge only works if every page is sorted by the same key as the pinned band. The server sorts by \`updatedAt\` descending with the chat id as a tiebreaker, which matches what the sidebar uses, so a merge is safe.

**Checking pinned chat order**

Merging by chat id instead of replacing, then sorting pinned first and by \`updatedAt\` within each band, keeps pinned rows visible across pages. If the same chat arrives from two sources (pinned and a page), the newer copy should win so a stale title or unread count can't overwrite a fresh one. A regression test should cover an empty first page and two overlapping pages.`;
  const T4_CLIP = T4_FULL.slice(0, 2048);
  const lastHeading = (text) => [...text.matchAll(/^\*\*(.+?)\*\*$/gm)].at(-1)?.[1];

  Mock.scenario({
    id: "tx-thinking",
    area: "Transcript",
    code: "T4",
    title: "Thinking: title, duration, clipped text",
    blurb:
      "A turn that only thought before answering. The thought-only group's headline is the last reasoning heading plus how long it took. The new server clips saved thoughts to 2 KB and often has no timing for them.",
    labels: LABELS,
    initial: base("Pinned chats vanish after paging"),
    steps: steps(
      ["Thought-only group, closed", "Open the thought", "Inside a mixed group"],
      (v, k) => {
        const text = v === NOW ? T4_CLIP : T4_FULL;
        const title = lastHeading(text);
        const body = text;
        let first;
        if (k < 2) {
          first = group(v, {
            id: "g4",
            verb: title,
            detail: v === NOW ? undefined : "4s",
            open: k === 1,
            items: [{ type: "tx-thought", v, md: body }],
          });
          flagNow(
            v,
            first,
            k === 0
              ? "Title taken from the first 2 KB (last heading there: “Following pinned chats”); no duration because the thought has no streamed spans"
              : "Text cut silently at 2 KB (server/chats/turns.go:22); nothing says so and nothing reads the rest",
          );
          if (k === 0)
            flagPro(
              v,
              first,
              "Title and “4s” from the whole thought: read the entry when clipped, send spans for every thought",
            );
        } else {
          first = group(v, {
            id: "g4b",
            verb: "Explored",
            detail: "2 files",
            open: true,
            items: [
              {
                type: "tx-think",
                id: "th4",
                v,
                form: "folded",
                label: title,
                md: body,
                open: false,
              },
              read("apps/renderer/src/feeds/chat-pages.ts"),
              read("apps/renderer/src/feeds/pinned.ts"),
            ],
          });
          if (v === NOW)
            first.items[0] = Object.assign(first.items[0], {
              flag: "bad",
              annot: "Same clipped title in a mixed group",
            });
        }
        const t = {
          prompt: prompt(v, "Why do pinned chats vanish after paging?"),
          rows: [
            first,
            reply(v, {
              md: "`applyPage()` replaces the list with each page, so the pinned rows spliced in by `loadPinned()` are dropped. Merging by id and sorting pinned first fixes it; want me to make the change?",
              worked: "Worked for 9s",
              ended: true,
              latest: true,
              time: "Just now".replace("J", v === NOW ? "j" : "J"),
            }),
          ],
        };
        return {
          title: "Pinned chats vanish after paging",
          turns: [t],
          scroll: k === 1 ? { row: "g4", offset: 72 } : undefined,
        };
      },
      [
        {
          all: "<p>Settled thought-only group: verb = the <em>last</em> <code>**bold**</code> or <code>#</code> heading across its thoughts, detail = <code>formatWholeDuration</code> when ≥ 500ms (<code>group-headline.ts:96-108</code>). No tool calls, so no tally.</p>",
          legacy:
            "<p><code>Checking pinned chat order 4s</code>: every settled part had <code>endedAt</code>.</p>",
          now: "<p>The server keeps the first 2 KB of a saved step (<code>stepLimit</code>, <code>turns.go:22</code>; <code>work.go:175-176</code>), and the last heading in that slice is the middle one. Duration needs <code>started_at</code>/<code>ended_at</code>, which exist only for parts that streamed through <code>runs.progress</code> (<code>work.go:178-180</code>). Harness engines' thoughts have neither, so there is no <code>4s</code>.</p>",
          proposed:
            "<p>When <code>clipped</code> is set, read the whole entry (as tool results do with <code>entries.read</code>) and derive the title from it. Have the server record spans for every thought.</p>",
        },
        {
          all: "<p>Open: the heading line is removed from the body when it's the only heading and the first line. With several headings the whole text shows, in tertiary.</p>",
          now: "<p>The text stops mid-sentence at byte 2048 with no marker.</p>",
        },
        {
          all: "<p>In a mixed group the thought is a <code>ThinkingLine</code>: folded with the same title, 150ms height/opacity panel. While streaming it reads <code>Thinking</code> and morphs into the title when done (torph <code>MorphText</code>).</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Saved thoughts clipped to 2 KB</b>, silently; the title can be wrong because it's the last heading of the slice (server + sdk ignoring <code>clipped</code>, <code>work-to-messages.ts:372-392</code>).</li><li><b>Thought durations missing</b> when the engine didn't stream spans.</li><li>Live thinking is a 16 KB tail sharing one budget with the text item after it, and the client ignores <code>offset</code> (<code>live.go:261-268</code>).</li></ol>",
    refs: [
      "server/chats/turns.go:22,143-153",
      "server/chats/work.go:175-180",
      "packages/sdk/src/view/work-to-messages.ts:372-392",
      "packages/sdk/src/view/group-headline.ts:96-108",
      "packages/sdk/src/view/thinking-heading.ts",
    ],
  });

  // ───────── T5 Sticky prompts ─────────

  const B_REPLY =
    "Search results and archived chats both dedupe now.\n\n- **Search** renders from its own store, so it never had duplicates; I added a test that pins that down.\n- **Archive** pages separately through `listArchived()`. A chat that is pinned and archived came back from both feeds, so I moved the dedupe in @@chat-search.ts@@ to run after the merge.\n- **Pinned** rows keep their place when a page replaces the list.\n\nI ran the feed tests three times in a row and they pass each time. The one thing I didn't touch is the iOS client, which has its own pager in `ChatListModel.swift`; it has the same replace-on-page shape and will need the same fix.\n\nIf you want, I can open a follow-up issue for iOS with the repro steps and the test names.";
  const LONG_PROMPT = `The sidebar test is flaky on CI. Here's the latest failure, can you find the cause?

FAIL  apps/renderer/src/sidebar/sidebar.test.tsx > keyboard > moves focus with ArrowDown
AssertionError: expected <button aria-current="false"> to have focus
  - Expected: <button data-chat="chat_02">
  + Received: <body>
 ❯ apps/renderer/src/sidebar/sidebar.test.tsx:118:29
    116|     await user.keyboard("{ArrowDown}");
    117|     await waitFor(() =>
    118|       expect(screen.getByText("Port StyleX sidebar tokens").closest("button")).toHaveFocus(),
       |                             ^
    119|     );
 ❯ runTest node_modules/vitest/dist/runners.js:144:13
 ❯ runSuite node_modules/vitest/dist/runners.js:262:15
 ❯ runSuite node_modules/vitest/dist/runners.js:262:15

Test Files  1 failed | 47 passed (48)
     Tests  1 failed | 611 passed (612)
  Start at  09:41:07
  Duration  38.12s (transform 2.1s, setup 4.4s, collect 11.3s, tests 18.9s)

It passes locally every time. CI runs on Linux with 2 cores.
The failure started after we moved the sidebar to the virtual list,
so I suspect the focused row is unmounted while the list re-measures.
Look at how focus is restored after a re-measure and whether
the roving tabindex survives the row being recycled.`;

  Mock.scenario({
    id: "tx-sticky",
    area: "Transcript",
    code: "T5",
    title: "Sticky prompts, reports and tall prompts",
    blurb:
      "Scroll through two turns: the prompt of the turn you're reading sticks to the top with a background and a small shadow. Then a subagent report lands, a long prompt is edited, and a steer waits. Scroll the transcript yourself; stuck prompts update live.",
    labels: LABELS,
    initial: base("Keep pinned chats visible"),
    steps: steps(
      [
        "Reading turn 2",
        "Reading turn 1",
        "A subagent report lands",
        "Reading the report's turn",
        "Edit a long prompt",
        "Steer while it runs",
      ],
      (v, k) => {
        const tA = turnA(v, { reply: { time: "3h ago" } });
        const tB = {
          id: "tB",
          prompt: prompt(v, B_PROMPT, { id: "pB" }),
          rows: [
            group(v, {
              id: "gB",
              verb: "Edited",
              detail: "chat-search.ts, explored 2 files, ran 1 command",
              add: 6,
              del: 2,
              items: liveItems(v, 4),
            }),
            reply(v, {
              id: "aB",
              md: B_REPLY,
              worked: "Worked for 48s",
              ended: true,
              time: "2h ago",
              latest: k < 2,
            }),
          ],
        };
        const turns = [tA, tB];
        let scroll;
        if (k === 0) scroll = { row: "aB", offset: -40 };
        if (k === 1) scroll = { row: "aA", offset: -30 };
        if (k >= 2 && k <= 3) {
          const report =
            "Audit the pager finished.\n\nloadOlder() drops pinned rows when a page replaces the list (fixed by the merge in chat-pages.ts). Search results never duplicated. Archive pages dedupe after the merge. No other callers of applyPage().";
          const tC = {
            id: "tC",
            prompt:
              v === LEG || v === PRO
                ? {
                    type: "tx-report",
                    id: "pC",
                    title: "Audit the pager",
                    flag: v === PRO ? "good" : undefined,
                    annot:
                      v === PRO
                        ? "Report line, not a bubble; it never sticks (rule 16)"
                        : undefined,
                  }
                : prompt(v, report, {
                    id: "pC",
                    editable: false,
                    clamp: true,
                    more: true,
                    mark: "bad",
                    note: "Report drawn as an owner bubble (sticky, clamped, Show More); only editing checks turn.from",
                  }),
            rows: [
              reply(v, {
                id: "aC",
                md: "The subagent confirms the pager fix covers search and archive too. I re-ran the feed tests after its audit:\n\n- `chat-pages.test.ts`: 12 passed\n- `chat-search.test.ts`: 9 passed\n- `archive.test.ts`: 6 passed\n\nNothing else to change on desktop. The iOS pager still needs the same merge; I can open an issue for it with the repro steps.\n\nOne more note: the audit found no other callers of `applyPage()`, so the merge can't regress another screen.\n\nFor the record, here is what the audit checked:\n\n1. Every caller of `loadOlder()`, `loadPinned()` and `listArchived()` in the renderer.\n2. The three stores that hold chats (sidebar, search, archive) and how each dedupes.\n3. Whether pinned rows can arrive in a page at all (they can, when a pinned chat is also among the most recent).\n4. The unread badge path, which reads from the merged list now, so pinned rows stay fresh.\n\nIf the iOS fix should land in the same release, I can start on it now; it's the same merge in `ChatListModel.swift` plus a test for overlapping pages.",
                worked: "Worked for 12s",
                ended: true,
                latest: true,
                time: "Just now".replace("J", v === NOW ? "j" : "J"),
              }),
            ],
          };
          turns.push(tC);
          scroll = k === 3 ? { row: "aC", offset: -220 } : undefined;
        }
        if (k === 4) {
          tB.prompt = prompt(v, LONG_PROMPT, {
            id: "pB",
            editing: true,
            mark: v === NOW ? "bad" : v === PRO ? "good" : undefined,
            note:
              v === NOW
                ? "Taller than the view and still sticky: its lower half can't be reached until the turn scrolls away (rule 18)"
                : v === PRO
                  ? "Taller than the view: not sticky (legacy rule 18)"
                  : undefined,
          });
          scroll = { row: "pB", offset: -260 };
        }
        if (k === 5) {
          tB.rows = [
            group(v, {
              id: "gB",
              verb: "Editing",
              detail: "chat-search.ts, explored 2 files, ran 1 command",
              add: 6,
              del: 2,
              running: true,
              items: liveItems(v, 3),
            }),
          ];
          tB.working = true;
          tB.steers = [
            steer(v, "Skip pinned chats, those already dedupe.", {
              mark: v === NOW ? "bad" : v === PRO ? "good" : undefined,
              note:
                v === NOW
                  ? "Inside the section and sticky: can stack under the turn's prompt in short panes"
                  : v === PRO
                    ? "Outside the prompt's span, not sticky"
                    : undefined,
            }),
          ];
          tB.live = live();
          tB.changes = resv();
          return { turns, running: true, scroll: { row: "pB", offset: 0 } };
        }
        return { turns, scroll, title: "Keep pinned chats visible" };
      },
      [
        {
          all: "<p>Scrolled into turn 2: its prompt sticks at <code>top: 0</code> (z-index 10). Once stuck it gets <code>bgBase</code> behind it and the bubble's shadow becomes <code>shadowSm</code>. Scroll up and down: the prompt hands over at each turn boundary.</p>",
          legacy:
            "<p>JS picks one active prompt (<code>stickySpans</code>/<code>stuckPrompt</code>, <code>transcript-rows.ts:46-108</code>) and sets <code>data-sticky-active</code> (<code>transcript-scroll.ts:33-65</code>). When nothing is stuck and the view is scrolled, a 32px top fade shows.</p>",
          now: "<p>CSS <code>position: sticky</code> inside each turn's <code>&lt;section&gt;</code>; the stuck look comes from <code>@container scroll-state(stuck: top)</code> (<code>user-message.stylex.ts:65-83</code>), on <em>every</em> stuck prompt. No top fade. For committed turns this looks the same as legacy.</p>",
          proposed:
            "<p>Legacy's behaviour, decided, from CSS sticky: each prompt sticks inside a span holding the rows it heads, so one sticks at a time and the next pushes it off. The existing scroll handler adds the two things CSS can't know: no sticky for a prompt as tall as the view, and the 32px top fade when nothing is stuck. The bubble takes the composer's <code>bgElevated</code>, as legacy.</p>",
        },
        {
          all: "<p>Turn 1's prompt is stuck; turn 2's prompt pushed it off on the way down and hands back on the way up.</p>",
        },
        {
          all: "<p>A subagent's report comes back and the chat answers it.</p>",
          legacy:
            "<p>A report is one line: <code>Done</code> ⟨agent⟩ <code>Audit the pager</code>, clickable to open the child (<code>subagent-call.tsx:451-508</code>). Reports never stick (<code>transcript-rows.ts:215-217</code>).</p>",
          now: "<p>Every <code>ChatsTurn</code> renders a <code>UserMessageView</code> (<code>transcript.tsx:293-306</code>). The report is a bubble with the report text, clamped at 84px with <code>Show More</code> because it isn't editable, and it's sticky. The server does send <code>turn.from</code>.</p>",
          proposed:
            "<p>When <code>turn.from</code> is set, render the report line and skip <code>userSticky</code>.</p>",
        },
        {
          all: "<p>Scrolled into the reply to the report.</p>",
          legacy: "<p>No prompt sticks in a report's turn; the 32px top fade shows instead.</p>",
          now: "<p>The report bubble is stuck at the top, covering the reply you're reading.</p>",
        },
        {
          all: "<p>Turn 2's prompt is a long CI log; you click it (or press F2) to edit. The editor is taller than the view, and the view is scrolled to its middle.</p>",
          legacy:
            "<p><code>data-sticky-disabled</code> when the prompt is at least as tall as the view (<code>transcript-scroll.ts:60</code>), so it scrolls like content. Typing calls <code>reveal</code> to keep the caret visible (<code>turn-view.tsx:314-318</code>).</p>",
          now: "<p>No height guard: the editor stays pinned by its top, so its lower lines and the send button are unreachable while you're inside the turn. No <code>reveal</code> either (<code>transcript-context.ts:36-46</code> has only <code>hold</code>).</p>",
        },
        {
          all: "<p>Turn 2 is running and you steer: <code>Skip pinned chats, those already dedupe.</code> shows as a pending bubble (tertiary text, rises 4px over 200ms, tooltip <code>Lands at the next response</code>).</p>",
          legacy:
            "<p>Pending prompts are rows outside any span, and they never stick. When the steer lands it joins the turn as its own span and pushes the earlier prompt off; only one prompt is ever stuck.</p>",
          now: "<p>The steer is inside the running section with <code>userSticky</code> (<code>transcript.tsx:190-198,375</code>). With the live row and reservation below it, it only reaches the top in short panes (≲300px, e.g. a split pane with trays open), where two bubbles stack at <code>top: 0</code>. Lower priority than it first looked.</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Reports render as sticky owner bubbles</b> (renderer; <code>turn.from</code> is sent).</li><li><b>Tall prompts and editors still stick</b> (rule 18 missing), and the editor isn't revealed while typing (rule 12).</li><li><b>No top fade</b> when nothing is stuck.</li><li>Pending steers are sticky inside the section; they only stack in very short panes. Render them after the section.</li><li><b>Decided: sticky prompts go back to legacy</b>, built from CSS sticky spans, with the bubble on the composer's fill (PLAN commit 5).</li></ol>",
    refs: [
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript-rows.ts:46-108,215-217,459-470",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript-scroll.ts:33-65",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/turn.stylex.ts:75-112",
      "apps/desktop/src/renderer/chat/user-message.stylex.ts:65-83",
      "apps/desktop/src/renderer/chat/transcript.tsx:186-198,293-306,375",
      "apps/desktop/src/renderer/chat/transcript-context.ts:36-46",
    ],
  });

  // ───────── T6 Tool gallery ─────────

  const T6_SCRIPT = `const issues = await tools.mcp_linear_list_issues({ team: "ENG", state: "open" });
const pinned = issues.filter((i) => /pinned/i.test(i.title));
const pr = await tools.mcp_github_get_pull_request({ number: 4821 });
return { pinned, checks: pr.checks };`;

  Mock.scenario({
    id: "tx-tools",
    area: "Transcript",
    code: "T6",
    title: "Tool lines and cards",
    blurb:
      "One task touches every kind of tool: files and commands, a script and an MCP server, the web, the agent's browser, a question and a secret. Each step opens one kind. Several legacy renderers were never ported, so now draws them as generic lines.",
    labels: LABELS,
    initial: base("Triage pinned-chat issues"),
    steps: steps(
      [
        "Files and commands",
        "A script and an MCP call",
        "Web search and fetch",
        "The agent's browser",
        "A question and a secret",
        "Long output",
      ],
      (v, k) => {
        const rows = [];
        if (k === 0) {
          const list =
            v === NOW
              ? {
                  type: "tx-line",
                  id: "ls",
                  verb: "Ran",
                  detail: "list",
                  out: "chat/\nscreens/\nshared/\nsidebar/",
                  flag: "bad",
                  annot:
                    "list with no path: toolClass needs input.path, so it's a generic tool (work-to-messages.ts:189-194)",
                }
              : {
                  type: "tx-line",
                  id: "ls",
                  verb: "Listed",
                  detail: "renderer",
                  out: "chat/\nscreens/\nshared/\nsidebar/",
                };
          const g = group(v, {
            id: "g6",
            verb:
              v === NOW
                ? "2 files read, 1 tool succeeded, 1 failed, 1 stopped"
                : "2 files read, 1 directory listed, 1 failed, 1 stopped",
            open: true,
            items: [
              list,
              read("apps/renderer/src/chat/tools/tool-line.tsx"),
              {
                ...read("screenshots/sidebar-dark.png"),
                images: v === LEG ? 0 : 1,
                ...(v === PRO
                  ? {
                      flag: "good",
                      annot:
                        "Kept from now: images a tool returned show under its line (a3b45c4e00)",
                    }
                  : {}),
              },
              {
                type: "tx-line",
                id: "rf",
                detail: "missing.ts read",
                outcome: "Failed",
                out: "ENOENT: no such file or directory, open 'apps/renderer/src/feeds/missing.ts'",
              },
              shell({
                id: "st",
                cmd: "pnpm --dir apps/renderer dev",
                outcome: "Stopped",
                out: "  VITE v6.0.7  ready in 412 ms\n\n  ➜  Local:   http://localhost:5173/\nStopped before it finished.",
                open: true,
              }),
            ],
          });
          if (v === NOW) flagNow(v, g, "Headline counts the list as a tool");
          rows.push(g);
        }
        if (k === 1) {
          const script = {
            type: "tx-card",
            id: "sc",
            label: "Script",
            mark: "script",
            verb: "Ran script",
            muted: "3 calls in Linear, GitHub",
            preview: `<div class="pv"><div class="r"><span class="mk">${icon("linear", 12)}</span><span class="sub">List issues</span><span class="muted">"ENG" · "open"</span></div><div class="r"><span class="mk">${icon("github", 12)}</span><span class="sub">Get pull request</span><span class="muted">4821</span><span class="tx-out danger">· Failed</span></div><div class="hang">404 Not Found: pull request 4821 is in nyte-ai/ios, not nyte-ai/nyte</div><div class="r"><span class="mk">${icon("github", 12)}</span><span class="sub">Get pull request</span><span class="muted">4822</span></div>${v === LEG ? "" : '<div class="r"><span class="muted">+2 more</span></div>'}</div>`,
            body: `<pre>${esc(T6_SCRIPT)}</pre>`,
          };
          if (v === LEG) script.muted = "3 calls in Linear, GitHub";
          else script.muted = "5 calls in Linear, GitHub";
          const mcp =
            v === NOW
              ? {
                  type: "tx-line",
                  id: "mc",
                  detail: "linear: Get issue",
                  out: '{"id":"ENG-412","title":"Pinned chats vanish after paging","state":"In Progress"}',
                  flag: "bad",
                  annot:
                    "MCP card never ported: a verb-less “server: title” line, no brand mark, no Input/Output (tool-call.tsx:29-36)",
                }
              : {
                  type: "tx-card",
                  id: "mc",
                  label: "Get issue in Linear",
                  mark: "linear",
                  verb: "Ran",
                  sub: "Get issue",
                  muted: "in Linear",
                  open: true,
                  body: `<h4>Input</h4><dl><dt>id</dt><dd>"ENG-412"</dd><dt>includeComments</dt><dd>true</dd></dl><h4>Output</h4><div class="box" role="region" aria-label="Tool output">ENG-412  Pinned chats vanish after paging   In Progress
Assignee: ana   Labels: sidebar, regression
3 comments · last: “Repro: scroll the sidebar past 50 chats.”</div><span class="facts">1.2s</span>`,
                };
          if (v === PRO) flagPro(v, mcp, "Port mcp-call.tsx; route readMcpCall(name, label) to it");
          rows.push(
            group(v, {
              id: "g6",
              verb: "Ran",
              detail: "2 tools",
              open: true,
              items: [script, mcp],
            }),
          );
        }
        if (k === 2) {
          rows.push(
            group(v, {
              id: "g6",
              verb: "Ran",
              detail: "2 tools",
              open: true,
              items: [
                {
                  type: "tx-web",
                  id: "ws",
                  verb: "Searched web",
                  query: "electron sidebar virtual list focus lost after re-measure",
                  chips: [
                    { site: "github.com", icon: "github" },
                    { site: "tanstack.com" },
                    { site: "developer.mozilla.org" },
                    { site: "stackoverflow.com" },
                  ],
                  moreChips: 3,
                  ...(v === NOW
                    ? {
                        flag: "bad",
                        annot:
                          "Chips parsed from markdown in the full result, fetched on mount: they pop in and “+N more” changes (web-call.tsx:52-67)",
                      }
                    : {}),
                },
                {
                  type: "tx-web",
                  id: "wf",
                  verb: "Read",
                  icon: "globe",
                  detailHtml: `<a class="tx-chip" href="#">${icon("globe", 12)}tanstack.com <span class="p">/virtual/latest/docs/api/virtualizer</span></a>`,
                },
              ],
            }),
          );
        }
        if (k === 3) {
          if (v === NOW) {
            const g = group(v, {
              id: "g6",
              verb: "Ran",
              detail: "4 tools",
              open: true,
              items: ["Opened page", "Clicked", "Typed", "Took screenshot"].map((verb) => ({
                type: "tx-line",
                verb,
              })),
            });
            flagNow(
              v,
              g,
              "browser_* calls aren't merged: four verb-only lines, no URL, ref or text, no screenshot (group-entries.ts:21-55)",
            );
            rows.push(g);
          } else {
            const step = (ic, verb, sub, muted) =>
              `<div class="r"><span class="mk">${icon(ic, 14)}</span><span>${verb}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ""}${muted ? `<span class="muted">${esc(muted)}</span>` : ""}</div>`;
            const card = {
              type: "tx-card",
              id: "br",
              label: "Browser",
              mark: "browser",
              verb: "Browser",
              muted: "localhost:5173/chat",
              aside: "4 steps",
              preview: `<div class="tx-shot"><i></i><b></b></div>`,
              open: true,
              body: `<div class="pv" style="padding:0">${step("globe", "Opened", "localhost:5173/chat")}${step("cursor-click", "Clicked", "", "e14")}${step("keyboard", "Typed", "“hello”", "e22")}${step("camera", "Took screenshot")}</div>`,
            };
            flagPro(
              v,
              card,
              "Merge consecutive browser_* calls again and have browser_capture return an image part",
            );
            rows.push(
              group(v, { id: "g6", verb: "Ran", detail: "4 tools", open: true, items: [card] }),
            );
          }
        }
        if (k === 4) {
          if (v === NOW) {
            const g = group(v, {
              id: "g6",
              verb: "Ran",
              detail: "2 tools",
              open: true,
              items: [
                {
                  type: "tx-line",
                  id: "q",
                  verb: "Ran",
                  detail: "question",
                  out: "Which material should be the default sidebar finish on macOS?\nAnswer: Glass vibrancy\n\nShip it this release?\nAnswer: (skipped)",
                },
                {
                  type: "tx-line",
                  id: "sec",
                  detail: "request_secret",
                  outcome: "Failed",
                  out: "The owner declined to share OpenAI API key.",
                },
              ],
            });
            flagNow(
              v,
              g,
              "The question sits in the group as “Ran question”; a declined secret is a red failure",
            );
            rows.push(g);
          } else {
            rows.push({
              type: "tx-qrec",
              id: "qr",
              items: [
                {
                  q: "Which material should be the default sidebar finish on macOS?",
                  a: "Glass vibrancy",
                },
                { q: "Ship it this release?", none: "Skipped" },
              ],
              late: true,
            });
            const sec = {
              type: "tx-line",
              id: "sec",
              icon: "key",
              verb: "Asked for",
              detailHtml: `<span class="d"><b>OpenAI API key</b></span>`,
              outcome: undefined,
            };
            const sec2 = {
              type: "tx-line",
              id: "sec2",
              icon: "key",
              verb: "Got",
              detailHtml: `<span class="d"><b>Linear API key</b> LINEAR_API_KEY</span>`,
            };
            const g = group(v, {
              id: "g6",
              verb: "Ran",
              detail: "2 tools",
              open: true,
              items: [
                {
                  ...sec,
                  detailHtml:
                    sec.detailHtml +
                    '<span class="tx-out" style="color:var(--content-tertiary)">· Dismissed</span>',
                },
                sec2,
              ],
            });
            if (v === PRO) {
              rows[0].flag = "good";
              rows[0].annot =
                "Question routed out of the group as its own record (from args.questions + the answer text)";
            }
            rows.push(g);
          }
        }
        if (k === 5) {
          const head = Array.from(
            { length: 6 },
            (_, i) =>
              `[build] apps/renderer/src/chat/${["transcript", "steps/group", "tools/tool-line", "tools/shell-call", "user-message", "markdown-answer", "files-changed-card"][i % 7]}.tsx  ${(12 + i * 3.1).toFixed(1)} kB`,
          ).join("\n");
          rows.push(
            group(v, {
              id: "g6",
              verb: "Ran",
              detail: "1 command",
              open: true,
              items: [
                {
                  ...shell({
                    id: "big",
                    cmd: "pnpm --dir apps/desktop build --verbose",
                    open: true,
                  }),
                  shell: {
                    cmd: "pnpm --dir apps/desktop build --verbose",
                    out: head,
                    moreKb: "48 KB",
                    tail: "dist/renderer/assets/index-9c1f.js  1,284.2 kB\n✓ built in 14.21s",
                    dur: "14.6s",
                  },
                  ...(v === NOW
                    ? {
                        flag: "bad",
                        annot:
                          "First frame shows only the first 2 KB of step.text; the 16 KB head + tail appear after entries.read",
                      }
                    : {}),
                },
              ],
            }),
          );
        }
        return {
          title: "Triage pinned-chat issues",
          turns: [
            {
              prompt: prompt(
                v,
                "Triage the pinned-chat issues: check Linear and the PR, look up the virtual-list focus bug, and screenshot the sidebar.",
              ),
              rows,
            },
          ],
          scroll: { row: "g6", offset: 72 },
        };
      },
      [
        {
          all: "<p>Tool lines: verb (secondary) + detail (tertiary), 24px rows. Hover turns them primary/secondary and reveals the chevron. A successful read is a file link with no chevron. A tool's images show as 64px thumbnails under its line (now; legacy had none). A failed read reads <code>missing.ts read · Failed</code>. A stopped command dims the whole line to tertiary and its output ends <code>Stopped before it finished.</code></p>",
          now: "<p><code>list</code> with no <code>path</code> is classed as a custom tool (<code>work-to-messages.ts:189-194</code>), so the line is <code>Ran list</code> and the headline counts <code>1 tool succeeded</code>.</p>",
          proposed:
            '<p>Default <code>path</code> to <code>"."</code> so it reads <code>Listed renderer</code>.</p>',
        },
        {
          all: "<p>The script card (<code>ToolCard</code>: 28px header, hover fill, <code>chevron-up-down</code>). Its preview lists the calls the script made, with a hanging error under a failure; the body holds the code.</p>",
          legacy:
            "<p>MCP calls get their own card: brand mark, <code>Ran <b>Get issue</b> in Linear</code>, an Input grid, an Output box and the time (<code>mcp-call.tsx</code>).</p>",
          now: "<p>The script card is ported and improved: <code>+2 more</code> from <code>more_calls</code>, class icons (b84265f2c3). MCP falls to <code>ToolLineView</code>: an annotated title is a verb-less <code>linear: Get issue</code>.</p>",
        },
        {
          all: "<p>Web search: <code>search</code> icon, <code>Searched web</code>, the query muted, then up to 4 source chips and <code>+N more</code>. Fetch: <code>globe</code>, <code>Read</code> and a chip with the site and muted path.</p>",
          now: "<p>Results are parsed from <code>## [title](url)</code> headings in the full result, fetched on mount for every search row.</p>",
        },
        {
          all: "<p>Four browser calls in a row.</p>",
          legacy:
            "<p>Merged into one <code>Browser</code> card (<code>step-entries.ts:65-75</code>): first URL muted, <code>4 steps</code>, the last screenshot as its preview, and step rows with icons, verbs and refs (<code>browser-call.tsx</code>).</p>",
          now: "<p>No merge, no card: <code>Opened page</code>, <code>Clicked</code>, <code>Typed</code>, <code>Took screenshot</code>. <code>browser_capture</code> returns only text (“Saved to {path}.”), so there's no image either.</p>",
        },
        {
          all: "<p>A question the owner answered after the agent moved on, a secret they declined, and one they saved.</p>",
          legacy:
            "<p>The question is its own part (<code>transcript-presentation.ts:42</code>), drawn as a Q&amp;A record: question in medium secondary, answer in primary, <em>Skipped</em> in italics, and the footer <code>Answered after the agent moved on</code>. Secrets: <code>key</code> icon, <code>Asked for OpenAI API key · Dismissed</code> (muted) and <code>Got Linear API key LINEAR_API_KEY</code>.</p>",
          now: "<p>Both are generic lines in the group: <code>Ran question</code>, and <code>request_secret · Failed</code> in red for a decline.</p>",
        },
        {
          all: "<p>Output over 32 KB shows a 16 KB head, an outline <code>Show 48 KB more</code> button and a 16 KB tail, each snapped to newlines. ANSI codes are stripped and colours dropped (<code>terminal-text.ts</code>).</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Not ported</b>: MCP card, browser merge and card, question record, secret line, shell “Move to background” / “Open in terminal” (<code>minimize</code>, <code>console</code>).</li><li><b>Data gaps</b>: no <code>rejected</code> outcome (“Blocked”), no per-call waiting (“Needs input”), no edit patch, no structured search results, no screenshot images, text clipped to 2 KB.</li><li><b>Raw names</b> for tools without phrase labels: <code>Ran thread_start</code>, <code>Ran job</code>; read <code>step.tool.title</code> instead.</li></ol>",
    refs: [
      "/tmp/nyte-legacy/apps/app/src/chat/tools/tool-call.tsx:34-87",
      "apps/desktop/src/renderer/chat/tools/tool-call.tsx:22-45",
      "packages/sdk/src/view/work-to-messages.ts:164-232",
      "packages/sdk/src/view/group-entries.ts:21-55",
      "/tmp/nyte-legacy/apps/app/src/chat/tools/{mcp,browser,question,secret}-call.tsx",
      "apps/desktop/src/renderer/chat/tools/{script,web}-call.tsx",
    ],
  });

  // ───────── T7 Waits, retries, failures ─────────

  const QUESTION = "Which material should be the default sidebar finish on macOS?";

  Mock.scenario({
    id: "tx-wait-retry-fail",
    area: "Transcript",
    code: "T7",
    title: "Waiting, retrying, failing",
    blurb:
      "The agent asks a question and waits, the answer arrives, the provider is overloaded and the run retries, then gives up. A second try fails on the context window and offers to compact; a third hits the quota.",
    labels: LABELS,
    initial: base("Rename sidebar finish setting"),
    steps: steps(
      [
        "Waiting for your answer",
        "Answered; the provider is overloaded",
        "The run gives up",
        "Context window full",
        "Quota reached",
      ],
      (v, k) => {
        const explore = group(v, {
          id: "g7",
          verb: "Edited",
          detail: "settings-schema.ts, explored 2 files",
          add: 9,
          del: 3,
          items: [
            read("apps/renderer/src/settings/appearance.tsx"),
            read("apps/renderer/src/settings/settings-schema.ts"),
            edit("apps/renderer/src/settings/settings-schema.ts", 9, 3),
          ],
        });
        const t = {
          id: "t7",
          prompt: prompt(
            v,
            "Rename the sidebar finish setting to “Sidebar material” and ask me which default to ship.",
          ),
          rows: [],
          working: k <= 1,
          live: k <= 1 ? live() : undefined,
          changes: k <= 1 ? resv() : undefined,
        };
        if (k === 0) {
          if (v === NOW) {
            const g = group(v, {
              id: "g7",
              verb: "Editing",
              detail: "settings-schema.ts, explored 2 files, ran 1 tool",
              add: 9,
              del: 3,
              running: true,
              items: [
                ...explore.items,
                { type: "tx-line", verb: "Running", state: "running", detail: "question" },
              ],
            });
            flagNow(
              v,
              g,
              "The question is a running step in the group (“Running question”, counted as 1 tool)",
            );
            t.rows.push(g);
            t.live = live("Waiting for your answer");
          } else {
            t.rows.push(explore);
            if (v === LEG) t.rows.push({ type: "tx-qrec", id: "qw", items: [{ q: QUESTION }] });
            else {
              t.rows.push({
                type: "tx-line",
                id: "qw",
                icon: "bubble-question",
                verb: "Asked",
                detailHtml: '<span class="d"><b>Sidebar material</b></span>',
                outcome: "Needs input",
                flag: "good",
                annot: "One line while the tray asks; the record card once answered",
              });
              t.live = live("Waiting for your answer");
            }
          }
        }
        if (k >= 1) {
          t.rows.push(explore);
          t.rows.push(
            v === NOW
              ? {
                  type: "tx-line",
                  verb: "Ran",
                  detail: "question",
                  out: `${QUESTION}\nAnswer: Glass vibrancy`,
                }
              : { type: "tx-qrec", id: "qa", items: [{ q: QUESTION, a: "Glass vibrancy" }] },
          );
          t.rows.push(
            prose(
              v,
              "Glass vibrancy it is. I’ll set it as the default and add a migration for people who picked the old value.",
            ),
          );
        }
        if (k === 1) {
          const r = {
            type: "tx-mark",
            id: "rt",
            pulse: true,
            title: "529 overloaded_error: Overloaded",
            text: v === LEG ? "Retrying…" : "Retrying in 12 s · attempt 3",
          };
          if (v !== LEG)
            flagPro(
              v,
              r,
              "Kept from now: the countdown and attempt are new and good (RunView.retry.until)",
            );
          t.retry = r;
          t.live = undefined;
        }
        if (k === 2)
          t.rows.push({
            type: "tx-mark",
            tone: "danger",
            text: "The model is temporarily unavailable. Try again shortly.",
          });
        const turns = [t];
        if (k >= 3) {
          t.rows.push({
            type: "tx-mark",
            tone: "danger",
            text: "The model is temporarily unavailable. Try again shortly.",
          });
          turns.push({
            id: "t7b",
            prompt: prompt(v, "Try again."),
            rows: [
              {
                type: "tx-mark",
                tone: "danger",
                text: "This chat no longer fits the model's context window.",
                recovery: "Compact Chat",
              },
            ],
          });
        }
        if (k === 4) {
          const m = {
            type: "tx-mark",
            tone: "danger",
            text:
              v === NOW ? "Provider quota reached." : "Provider quota reached. Resets in 2h 14m.",
            recovery: "Claude Sonnet 4.5 High",
            chipIcon: true,
          };
          flagNow(v, m, "No reset time: the server sends only the failure class (no resetsAt)");
          flagPro(v, m, "Needs resetsAt on RunView");
          turns.push({
            id: "t7c",
            prompt: prompt(v, "Compacted. Carry on with the migration."),
            rows: [m],
          });
        }
        return {
          title: "Rename sidebar finish setting",
          turns,
          running: k <= 1,
          trays:
            k === 0
              ? [
                  {
                    type: "tx-qtray",
                    id: "qt",
                    q: QUESTION,
                    options: ["Glass vibrancy", "Classic solid"],
                  },
                ]
              : [],
          scroll: k === 0 ? "top" : undefined,
        };
      },
      [
        {
          all: "<p>The question card is docked above the composer (Paper chat-06; a tray in legacy too, not a transcript row). The transcript only shows that the run waits.</p>",
          legacy:
            "<p>The question tool is its own part: a record card with <em>Waiting for your answer</em> (<code>question-call.tsx</code>). The live row is hidden, because the run is in <code>waiting</code>, not planning.</p>",
          now: "<p>The question is a running step inside the group: <code>Running question</code> pulses in the preview, and the headline counts it as <code>ran 1 tool</code>. The live row says <code>Waiting for your answer</code> (<code>transcript-turns.ts:72-86</code>).</p>",
          proposed:
            "<p>Route <code>tool.kind === \"ask\"</code> out of groups. While it's open, one line <code>Asked Sidebar material · Needs input</code> (warning tone; the tray does the asking); once answered, the record card. Keep now's <code>Waiting for your answer</code> live row.</p>",
        },
        {
          all: "<p>The answer lands and the agent narrates. Then the provider returns 529 and the run waits before retrying; hover the marker for the reason.</p>",
          legacy:
            "<p><code>Retrying…</code> with the reason as its title, pulsing (<code>timeline.tsx:133-138</code>).</p>",
          now: "<p><code>Retrying in 12 s · attempt 3</code>, ticking each second, then <code>Retrying…</code> (<code>live-turn.tsx:63-93</code>). The server's <code>RunView.retry{attempt, until, reason}</code> is richer than legacy had.</p>",
        },
        {
          all: "<p>The run gives up. On the run's last turn, a red <code>StatusMarker</code> (<code>role=alert</code>): <code>The model is temporarily unavailable. Try again shortly.</code> Same copy in all three (<code>tool-words.ts:396-421</code>).</p>",
        },
        {
          all: "<p>A context-window failure offers a recovery: the ghost button <code>Compact Chat</code> after the notice (<code>turn-recovery.tsx</code>). Auth failures offer <code>Sign In Again</code>.</p>",
        },
        {
          all: "<p>A quota failure offers the model chip to switch models.</p>",
          legacy:
            "<p><code>Provider quota reached. Resets in 2h 14m.</code> from <code>failure.resetsAt</code>.</p>",
          now: "<p><code>StoreFailure</code> is a bare class (<code>api.gen.ts:878</code>), so the notice can't say when it resets.</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Question tool inside step groups</b> (sdk: <code>turn-parts.ts:28-39</code> lost the <code>question</code> route).</li><li><b>Retry countdown</b> is an improvement; keep it.</li><li><b>No reset time</b> for quota (server).</li><li>Stopped runs show no notice in either app (<code>aborted</code> → <code>Run stopped.</code> exists but user stops are <code>status: stopped</code>); cut-off steps read <code>· Stopped</code>.</li></ol>",
    refs: [
      "packages/sdk/src/view/transcript-turns.ts:72-86",
      "apps/desktop/src/renderer/chat/live-turn.tsx:26-93",
      "packages/sdk/src/view/tool-words.ts:396-421",
      "apps/desktop/src/renderer/chat/turn-recovery.tsx:11-64",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/timeline.tsx:133-138",
      "/tmp/nyte-legacy/apps/app/src/chat/tools/question-call.tsx:303-369",
    ],
  });

  // ───────── T8 Unread, reading, scroll to bottom ─────────

  Mock.scenario({
    id: "tx-unread-follow",
    area: "Transcript",
    code: "T8",
    title: "Unread line, reading and scroll to bottom",
    blurb:
      "You come back to a chat whose reply landed while you were away. A “New” line marks it. Scroll up to read and the scroll-to-bottom button fades in; click it to follow the end again. The badge (mockup only) shows the follow mode.",
    labels: LABELS,
    initial: base("Keep pinned chats visible"),
    steps: steps(
      ["Open a chat with a new reply", "Scroll up to read", "Back to the end"],
      (v, k) => {
        const tA = turnA(v, { reply: { time: "3h ago" } });
        const tB = {
          id: "tB",
          prompt: prompt(v, B_PROMPT, { id: "pB" }),
          rows: [
            group(v, {
              id: "gB",
              verb: "Edited",
              detail: "chat-search.ts, explored 2 files, ran 1 command",
              add: 6,
              del: 2,
              items: liveItems(v, 4),
            }),
            reply(v, {
              id: "aB",
              md: B_REPLY,
              worked: "Worked for 48s",
              ended: true,
              time: "2h ago",
            }),
          ],
        };
        const tC = {
          id: "tC",
          prompt: prompt(v, "Run the full suite and tell me what's left.", { id: "pC" }),
          rows: [
            group(v, {
              id: "gC",
              verb: "Ran",
              detail: "2 commands",
              items: [
                shell({ cmd: "pnpm check" }),
                shell({ cmd: "pnpm --dir apps/renderer test" }),
              ],
            }),
            { type: "tx-unread", id: "un" },
            reply(v, {
              id: "aC",
              md: "Everything passes: `pnpm check` is clean and 612 renderer tests pass.\n\nWhat's left is the iOS pager, which has the same replace-on-page bug in `ChatListModel.swift`.",
              worked: "Worked for 2m 6s",
              ended: true,
              latest: true,
              time: "25m ago",
            }),
          ],
          changes: files(v, A_FILES),
        };
        return {
          turns: [tA, tB, tC],
          button: true,
          badge: true,
          flagFade: true,
          scroll: k === 1 ? { row: "gB", offset: 72 } : undefined,
          focus: k === 2,
        };
      },
      [
        {
          all: "<p>The <code>New</code> line sits before the first reply written after your last visit (12px, medium weight, <code>strokeQuaternary</code> rules; <code>transcript-unread.ts</code>, verbatim in now). The chat opens Following, at the end.</p>",
          legacy:
            "<p>The composer dock overlays the transcript, and the viewport's mask fades content out over 32px above it (<code>transcript.stylex.ts:24-31</code>).</p>",
          now: "<p>The dock is a flex sibling under the transcript and there is no mask: text stops at a hard edge on the dock's top (<code>screens/chat-screen.tsx:112-121,609</code>; <code>edgeFade</code> token removed).</p>",
          proposed:
            "<p>Make the dock absolute over the transcript again, measure it, and restore the mask with <code>--_dock-height</code>. End padding becomes the gap plus the dock height.</p>",
        },
        {
          all: "<p>Scrolling up enters Reading (wheel, touch, scrollbar, ↑/PageUp/Home). More than 60px from the end, the scroll-to-bottom button fades in over 100ms: 28px outline pill, <code>arrow-down</code>, tooltip <code>Scroll to bottom</code>. Try scrolling yourself.</p>",
          legacy:
            "<p>The button sits centred in the pills row, 8px above the composer (<code>composer.stylex.ts:72-111</code>). With nothing stuck, the top edge fades too.</p>",
          now: "<p>The button sits 8px above the bottom of the transcript frame (<code>transcript.stylex.ts:56-70</code>), so above every tray and card in the dock. With no trays open it lands in the same place. Also missing while Reading: a text selection doesn't hold the view, the wheel over the composer doesn't scroll the transcript, and PageUp in the composer doesn't page it.</p>",
        },
        {
          all: "<p>Clicking the button follows the end and focuses the composer.</p>",
          legacy:
            "<p><code>end()</code> also clears recent reader input and cancels pending scrolls (<code>transcript.tsx:642-650</code>), and focus uses <code>preventScroll</code>.</p>",
          now: "<p><code>follow()</code> keeps the reader's last 250ms of input, so growth right after the click isn't followed (<code>use-transcript-scroll.ts:226-234</code>), and focus doesn't pass <code>preventScroll</code> (<code>chat-screen.tsx:592</code>). Switching chats and back always lands at the end: there is no per-pane restore (rule 20).</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>No fade above the composer</b>, and the composer no longer overlays the transcript (rule 13).</li><li><b>Button placement</b> is above the whole dock (renderer).</li><li><b>No per-pane position restore</b> (rules 20, 24), <b>no selection hold</b> (rule 8), <b>no dock wheel or composer PageUp</b> (rule 5).</li><li>Unread divider is verbatim; its boundary now uses <code>read_through</code> sequences.</li></ol>",
    refs: [
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript.md",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript.stylex.ts:24-31",
      "/tmp/nyte-legacy/apps/app/src/chat/composer/composer.stylex.ts:51-111",
      "apps/desktop/src/renderer/chat/transcript.stylex.ts:19-70",
      "apps/desktop/src/renderer/chat/scroll/use-transcript-scroll.ts:89,226-234",
      "apps/desktop/src/renderer/screens/chat-screen.tsx:112-121,424,592,609",
    ],
  });

  // ───────── T9 Files Changed ─────────

  const MANY = [
    "apps/renderer/src/sidebar/sidebar.tsx",
    "apps/renderer/src/sidebar/sidebar-row.tsx",
    "apps/renderer/src/sidebar/sidebar.stylex.ts",
    "apps/renderer/src/sidebar/use-roving-focus.ts",
    "apps/renderer/src/sidebar/virtual-list.tsx",
    "apps/renderer/src/sidebar/sidebar.test.tsx",
    "apps/renderer/src/feeds/chat-pages.ts",
    "apps/renderer/src/feeds/chat-pages.test.ts",
    "apps/renderer/src/feeds/pinned.ts",
    "apps/renderer/src/feeds/archive.ts",
    "apps/renderer/src/feeds/chat-search.ts",
    "apps/renderer/src/theme/tokens.stylex.ts",
    "docs/sidebar.md",
  ].map((path, i) => ({
    path,
    add: [24, 8, 14, 31, 52, 40, 12, 16, 6, 3, 9, 2, 11][i],
    del: [9, 2, 5, 0, 17, 6, 4, 3, 1, 1, 2, 2, 0][i],
  }));

  Mock.scenario({
    id: "tx-files-changed",
    area: "Transcript",
    code: "T9",
    title: "Files Changed",
    blurb:
      "The latest turn keeps room for its Files Changed card while it runs, so the card arrives without moving the transcript. Then: a small change, a big one (13 files), and the “Show N more” expander.",
    labels: LABELS,
    initial: base("Virtualize the sidebar"),
    steps: steps(
      ["While the turn works", "Two files", "Thirteen files", "Expand the list"],
      (v, k) => {
        const t = {
          id: "t9",
          prompt: prompt(
            v,
            k < 2
              ? A_PROMPT
              : "Move the sidebar onto the virtual list and keep keyboard focus working.",
          ),
          rows: [],
          working: k === 0,
        };
        if (k === 0) {
          t.rows.push(
            group(v, {
              id: "g9",
              verb: "Editing",
              detail: "chat-pages.ts, explored 2 files",
              add: 12,
              del: 4,
              running: true,
              items: [
                read("apps/renderer/src/feeds/chat-pages.ts"),
                read("apps/renderer/src/feeds/pinned.ts"),
                edit("apps/renderer/src/feeds/chat-pages.ts", 12, 4, { state: "running" }),
              ],
            }),
          );
          t.live = live();
          t.changes = flagNow(
            v,
            resv(),
            "Reservation inside the section (8px gap), under the sticky prompt",
          );
        } else if (k === 1) {
          t.rows.push(
            shell({ cmd: A_CMD, out: A_OUT, dur: "3.8s" }),
            reply(v, {
              md: A_REPLY,
              worked: "Worked for 19s",
              ended: true,
              latest: true,
              time: "Just now".replace("J", v === NOW ? "j" : "J"),
            }),
          );
          t.changes = files(v, A_FILES);
        } else {
          t.rows.push(
            group(v, {
              verb: "Edited",
              detail: "13 files, explored 9 files, ran 4 commands",
              add: 248,
              del: 52,
              items: [read("x.ts")],
            }),
            reply(v, {
              md: "The sidebar now renders through the virtual list. Focus follows the row's chat id rather than its DOM node, so recycling a row no longer drops focus, and ArrowDown passed 200 CI-speed runs.",
              worked: "Worked for 6m 12s",
              ended: true,
              latest: true,
              time: "Just now".replace("J", v === NOW ? "j" : "J"),
            }),
          );
          const card =
            v === NOW
              ? files(v, MANY.slice(0, 10), {
                  id: "fc9",
                  open: k === 3,
                  flag: "bad",
                  annot:
                    "Server sends 10 files + more: 3; the transcript drops more, so the title says 10",
                })
              : v === LEG
                ? files(v, MANY, { id: "fc9", open: k === 3 })
                : files(v, MANY.slice(0, 10), {
                    id: "fc9",
                    more: 3,
                    open: k === 3,
                    showMore: 9,
                    flag: "good",
                    annot:
                      "Pass run.changes.more: “13 Files Changed”, Show 9 more, then +3 more files → Review",
                  });
          t.changes = card;
        }
        return { title: "Virtualize the sidebar", turns: [t], running: k === 0 };
      },
      [
        {
          all: "<p>While the latest turn works, its summary row reserves the height of a full card: <code>clamp(0px, 100cqb − 320px, 188px)</code>, drawn dashed here (invisible in the app). A view under 320px tall reserves nothing.</p>",
          legacy:
            "<p>The summary row is its own row outside the prompt's span, keyed <code>changes:${owner}</code>, where the owner is the prompt that opened the turn (<code>transcript-rows.ts:493-501</code>). <code>100cqb</code> was the full pane height (the composer overlaid it).</p>",
          now: "<p>Same formula (<code>files-changed-slot.tsx:20-24</code>), but inside the section, 8px under the live row, and keyed <code>changes</code> on whichever turn is latest. <code>100cqb</code> is now the height above the composer, so the reservation is smaller by the dock's height.</p>",
        },
        {
          all: "<p>The turn ends with changes: <code>2 Files Changed</code> and a ghost <code>Review</code> button. Rows: file-type icon, name (full path in its tooltip), <code>+N</code> green and <code>-N</code> red. Clicking a row opens it in Changes.</p>",
          legacy: "<p>Border <code>strokeQuaternary</code>, 28px rows 2px apart.</p>",
          now: "<p>Paper's look: border <code>strokeTertiary</code>, 6px row padding, no gap. Without a folder, rows expand into an inline diff instead.</p>",
        },
        {
          all: "<p>A 13-file change. Over 5 files the card shows 4 rows and a <code>Show N more</code> row.</p>",
          legacy:
            "<p>The session's whole change list: <code>13 Files Changed</code>, <code>Show 9 more</code>.</p>",
          now: "<p>The server's card holds at most 10 files plus <code>more: 3</code> (<code>server/chats/turns.go:31,470-484</code>). <code>changesRowView</code> has no <code>more</code>, so the title reads <code>10 Files Changed</code> and <code>Show 6 more</code> (<code>transcript.tsx:284-289</code>). The card already supports <code>more</code> (<code>files-changed-card.tsx:134-184</code>).</p>",
        },
        {
          all: "<p>Expanded. Now ends at 10 rows with no hint of the rest; proposed ends with <code>+3 more files</code>, which <code>Review</code> covers.</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Undercount past 10 files</b>: pass <code>run.changes.more</code> through (renderer, one line).</li><li><b>Reservation inside the section</b> and keyed to the latest turn: it moves when a steer lands as a new turn.</li><li>No added, deleted or renamed status per file (server card has none).</li></ol>",
    refs: [
      "apps/desktop/src/renderer/chat/files-changed-slot.tsx:20-38",
      "apps/desktop/src/renderer/chat/files-changed-card.tsx:130-188",
      "apps/desktop/src/renderer/chat/transcript.tsx:284-289",
      "server/chats/turns.go:31-32,123-130,470-484",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/changes-footer.tsx",
    ],
  });

  // ───────── T10 Compaction ─────────

  Mock.scenario({
    id: "tx-compaction",
    area: "Transcript",
    code: "T10",
    title: "Compaction",
    blurb:
      "The chat compacts its context after a finished turn. Legacy showed it working, then a disclosure with the summary. Now shows a static marker, and the compaction rewrites the turn before it.",
    labels: LABELS,
    initial: base("Keep pinned chats visible"),
    steps: steps(
      ["Compacting", "Compacted", "Open the summary"],
      (v, k) => {
        const tA = turnA(v, { reply: { time: "3h ago", latest: true } });
        if (k === 0) {
          const m =
            v === NOW
              ? flagNow(
                  v,
                  live("Planning next moves"),
                  "No live compaction state: LiveKind has no compaction, so the live row just plans",
                )
              : { type: "tx-mark", id: "cmp", pulse: true, text: "Summarizing chat context…" };
          tA.rows.push(m);
          return { turns: [tA], running: true };
        }
        if (v === NOW) {
          const p = flagNow(
            v,
            prose(v, A_REPLY),
            "The compaction entry cleared turn.answer: the reply is now a bare response part, no Worked for, no copy, fork or time",
          );
          tA.rows = [
            tA.rows[0],
            p,
            flagNow(
              v,
              { type: "tx-mark", id: "cm", text: "Chat context summarized" },
              "Static marker; the 2 KB summary the step carries isn't shown",
            ),
          ];
        } else {
          tA.rows.push({
            type: "tx-compact",
            id: "cm",
            open: k === 2,
            summary:
              "The owner is fixing pinned chats that vanish when older pages load.\n\n- Done: `displayChats` in `chat-pages.ts` merges recent, pinned and older chats by id; newer copies win.\n- Tests: overlapping pages and an empty first page (`chat-pages.test.ts`).\n- Open: search and archive dedupe; iOS pager has the same bug.",
          });
          if (v === PRO)
            tA.rows[1] = flagPro(
              v,
              tA.rows[1],
              "Reply keeps its chrome: the server shouldn't clear the answer for a compaction",
            );
        }
        return { turns: [tA] };
      },
      [
        {
          all: "<p>You pressed Compact Chat (or the context filled up).</p>",
          legacy:
            "<p>A pulsing marker <code>Summarizing chat context…</code> (<code>turn-view.tsx:421-435</code>).</p>",
          now: "<p>There's no live compaction item (<code>LiveKind</code>: text, thinking, tool, retry; <code>server/chats/live.go:15-22</code>), so the live row reads <code>Planning next moves</code>.</p>",
          proposed:
            "<p>Needs a live <code>compaction</code> item, or a run status the client can read.</p>",
        },
        {
          all: "<p>The summary is written.</p>",
          legacy:
            "<p>A disclosure <code>Chat context summarized</code> with a chevron (fit-content, 22px). The reply above it is untouched.</p>",
          now: "<p>A compaction entry joins the last turn: the server sets <code>Answer = nil</code> and <code>turn.run</code> becomes the compaction run (<code>turns.go:327-329,358-364</code>). The reply above loses its answer row: bare prose with no “Worked for”, no copy or fork and no time. Then a static marker.</p>",
        },
        {
          all: "<p>Open the disclosure: the summary as secondary prose, 12px in from a 1px <code>strokeTertiary</code> rule. Now has nothing to open.</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>Compaction rewrites the previous turn</b> (server): answer cleared, run swapped, so failure, Worked for and Files Changed read the wrong run.</li><li><b>No summary disclosure</b> (renderer; the step has ≤2 KB of summary text).</li><li><b>No live state</b> (server).</li></ol>",
    refs: [
      "server/chats/turns.go:327-329,345-364",
      "server/chats/live.go:15-22",
      "apps/desktop/src/renderer/chat/transcript.tsx:151-157",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/turn-view.tsx:418-448",
    ],
  });

  // ───────── T11 Opening a chat ─────────

  Mock.scenario({
    id: "tx-open-chat",
    area: "Transcript",
    code: "T11",
    title: "Opening a chat",
    blurb:
      "Open a chat with three finished turns. Legacy shows a skeleton, then the whole chat at once. Now shows text, then each turn's steps arrive one by one and push the answers down.",
    labels: LABELS,
    initial: base("Keep pinned chats visible"),
    steps: steps(
      ["Loading", "Turns arrive", "Steps arrive", "The chat can't load"],
      (v, k) => {
        if (k === 0)
          return {
            raw: [
              {
                id: "l",
                rows: [
                  v === NOW
                    ? flagNow(
                        v,
                        { type: "tx-loading", id: "ld", text: "Loading conversation…" },
                        "Plain text instead of the skeleton",
                      )
                    : { type: "tx-skeleton", id: "sk" },
                ],
              },
            ],
          };
        if (k === 3)
          return {
            raw: [
              {
                id: "e",
                rows: [
                  v === NOW
                    ? flagNow(
                        v,
                        {
                          type: "tx-mark",
                          id: "er",
                          tone: "danger",
                          text: "connect ECONNREFUSED 127.0.0.1:4317",
                        },
                        "Raw error, no Try Again",
                      )
                    : {
                        type: "tx-mark",
                        id: "er",
                        tone: "danger",
                        text: "Couldn’t load this chat.",
                        recovery: "Try Again",
                      },
                ],
              },
            ],
          };
        const tA = turnA(v, { reply: { time: "3h ago" } });
        const tB = {
          id: "tB",
          prompt: prompt(v, B_PROMPT, { id: "pB" }),
          rows: [
            group(v, {
              id: "gB",
              verb: "Edited",
              detail: "chat-search.ts, explored 2 files, ran 1 command",
              add: 6,
              del: 2,
              items: liveItems(v, 4),
            }),
            reply(v, {
              id: "aB",
              md: "Search results and archived chats both dedupe now. The archive dedupe runs after the merge in @@chat-search.ts@@.",
              worked: "Worked for 48s",
              ended: true,
              time: "2h ago",
            }),
          ],
        };
        const tC = {
          id: "tC",
          prompt: prompt(v, "Run the full suite and tell me what's left.", { id: "pC" }),
          rows: [
            group(v, {
              id: "gC",
              verb: "Ran",
              detail: "2 commands",
              items: [
                shell({ cmd: "pnpm check" }),
                shell({ cmd: "pnpm --dir apps/renderer test" }),
              ],
            }),
            reply(v, {
              id: "aC",
              md: "Everything passes. What's left is the iOS pager.",
              worked: "Worked for 2m 6s",
              ended: true,
              latest: true,
              time: "25m ago",
            }),
          ],
          changes: files(v, A_FILES),
        };
        if (k === 1 && v !== LEG) {
          for (const t of [tA, tB, tC]) {
            if (v === NOW) t.rows.shift();
            else t.rows[0] = flagPro(v, { type: "tx-placeholder", id: Mock.uid("ph") }, "");
          }
          if (v === NOW)
            flagNow(
              v,
              tC.rows[0],
              "Steps not loaded yet (work.list pending): groups will push this answer down",
            );
          if (v === PRO) {
            tC.rows[0].annot =
              "Turn.work.calls > 0 says a group is coming: hold a 24px row for it, the height of a closed group";
          }
        }
        if (k === 2 && v === NOW)
          for (const t of [tA, tB, tC])
            flagNow(v, t.rows[0], t === tA ? "Popped in: everything below moved down" : "");
        return { turns: [tA, tB, tC], scroll: "top" };
      },
      [
        {
          all: "<p>The chat is opening.</p>",
          legacy:
            '<p><code>TranscriptSkeleton</code>: two fake turns, each a 58px block and 12px pill lines (28/92/84/61%, then 36/88/47%), pulsing opacity .55 ↔ 1 over 1.6s; <code>role=status</code>, <code>aria-label="Loading chat"</code>.</p>',
          now: "<p><code>Loading conversation…</code> in tertiary 13px (<code>transcript.tsx:257-261</code>).</p>",
        },
        {
          all: "<p><code>turns.watch</code> has answered: prompts and answers are known.</p>",
          legacy: "<p>One store, so steps arrive with the turns: nothing is missing.</p>",
          now: "<p>Steps come from <code>work.list</code>, one call per settled turn (<code>use-transcript-feed.ts:80-153</code>). Until each answers, <code>parts</code> is empty, so prompts and answers draw with nothing between them.</p>",
          proposed:
            "<p><code>Turn.work.calls &gt; 0</code> says a group is coming, and a settled group is closed, so it's exactly 24px: hold that row with a quiet placeholder so nothing moves when the steps land. This improves on legacy, which never had this gap.</p>",
        },
        {
          all: "<p>Steps have landed.</p>",
          now: "<p>Each group popped in above its answer, so every answer below moved down 32px per turn while you were looking.</p>",
          proposed: "<p>The placeholders became the groups in place; nothing moved.</p>",
        },
        {
          all: "<p>The chat can't load.</p>",
          legacy:
            "<p><code>Couldn’t load this chat.</code> and a ghost <code>Try Again</code> (<code>timeline.tsx:100-107</code>).</p>",
          now: "<p>The raw error text in a red marker, with no way to retry (<code>transcript.tsx:263-267</code>).</p>",
        },
      ],
    ),
    findings:
      "<ol><li><b>No skeleton</b> (renderer).</li><li><b>Steps pop in above answers</b> (server: two feeds). Proposed: hold a 24px row per turn whose <code>work.calls &gt; 0</code>.</li><li><b>Load errors are raw</b> with no retry.</li><li>Check: the first frame may paint at the top before the jump to the end (<code>ViewportInput</code> attaches in an effect, <code>transcript.tsx:409</code>).</li></ol>",
    refs: [
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/transcript-skeleton.tsx:15-73",
      "/tmp/nyte-legacy/apps/app/src/chat/transcript/timeline.tsx:100-107",
      "apps/desktop/src/renderer/chat/transcript.tsx:257-267,409",
      "packages/sdk/src/react/use-transcript-feed.ts:80-153",
    ],
  });
})();
