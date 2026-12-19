import type { ReactNode } from "react";
import { AGENTS, AgentMark } from "./agents";
import type { AgentId } from "./agents";

function Panel({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={`rounded-xl bg-background text-fine/5 shadow-panel ring-1 ring-border-subtle ${className}`}
    >
      {children}
    </div>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 text-foreground" fill="none">
      <path
        d="M3.5 8.5 6.5 11.5 12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const PICKER: readonly { agent: AgentId; note: string }[] = [
  { agent: "claude", note: "Your account" },
  { agent: "codex", note: "Your account" },
  { agent: "nyte", note: "Any model" },
  { agent: "opencode", note: "Over ACP" },
];

/** A mock agent picker that lists each agent and how it connects. */
export function AgentPicker() {
  return (
    <Panel className="w-full max-w-64 translate-y-3 p-1.5">
      {PICKER.map(({ agent, note }, index) => (
        <p
          key={agent}
          className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 ${index === 0 ? "bg-fill-hover" : ""}`}
        >
          <AgentMark agent={agent} size="md" />
          <span className="flex-1">{AGENTS[agent].name}</span>
          <span className="text-xs text-tertiary-foreground">{note}</span>
        </p>
      ))}
    </Panel>
  );
}

const MODELS = [
  ["Claude Opus 4.5", "Anthropic"],
  ["GPT-5.2", "OpenAI"],
  ["Gemini 3 Pro", "Google"],
  ["Kimi K2", "Moonshot"],
  ["Qwen3 Coder", "Local"],
] as const;

/** A mock model list with one model chosen. */
export function ModelList() {
  return (
    <Panel className="w-full max-w-64 translate-y-3 p-1.5">
      <p className="px-2 pt-1 pb-1.5 text-xs text-tertiary-foreground">Nyte's agent</p>
      {MODELS.map(([model, provider], index) => (
        <p
          key={model}
          className={`flex items-center gap-2 rounded-md px-2 py-1 ${index === 1 ? "bg-fill-hover" : ""}`}
        >
          <span className="flex-1">{model}</span>
          <span className="text-xs text-tertiary-foreground">{provider}</span>
          <span className="w-3.5">{index === 1 ? <Check /> : null}</span>
        </p>
      ))}
    </Panel>
  );
}

/** Scattered chips for the context an agent reads: AGENTS.md, CLAUDE.md, skills and MCP servers. */
export function ContextFiles() {
  const files = [
    ["AGENTS.md", "-rotate-6 -translate-x-16 -translate-y-6"],
    ["CLAUDE.md", "rotate-3 translate-x-14 -translate-y-10"],
    [".agents/skills", "-rotate-2 -translate-x-10 translate-y-10"],
    ["MCP · Linear", "rotate-6 translate-x-16 translate-y-6"],
  ] as const;
  return (
    <div className="relative h-40 w-full">
      {files.map(([name, place]) => (
        <span
          key={name}
          className={`absolute top-1/2 left-1/2 -mt-4 -ml-14 flex h-8 w-28 items-center justify-center rounded-lg bg-background font-mono text-xs shadow-chip ring-1 ring-border-subtle ${place}`}
        >
          {name}
        </span>
      ))}
    </div>
  );
}

const SUBAGENTS = [
  { task: "Profile the main process", where: "worktree-a", state: "Done" },
  { task: "Trace the first paint", where: "worktree-b", state: "Working" },
  { task: "Measure the handshake", where: "worktree-c", state: "Working" },
] as const;

/** A mock tray of subagents, each working in its own worktree. */
export function AgentsTray() {
  return (
    <Panel className="w-full max-w-md translate-y-4 p-1.5">
      <p className="px-2.5 pt-1 pb-1.5 text-xs text-tertiary-foreground">Agents · 3</p>
      {SUBAGENTS.map((item) => (
        <p key={item.task} className="flex items-center gap-3 rounded-md px-2.5 py-1.5">
          <span
            className={`size-1.5 shrink-0 rounded-full ${item.state === "Done" ? "bg-tertiary-foreground" : "bg-(--hero-blue)"}`}
          />
          <span className="min-w-0 flex-1 truncate">{item.task}</span>
          <span className="hidden font-mono text-micro text-tertiary-foreground sm:inline">
            {item.where}
          </span>
          <span className="w-14 text-right text-xs text-muted-foreground">{item.state}</span>
        </p>
      ))}
    </Panel>
  );
}

/** A mock composer with follow-up messages queued for the running agent. */
export function SteerComposer() {
  return (
    <div className="flex w-full max-w-md translate-y-4 flex-col gap-1.5">
      {["Also cover the empty state", "Then open a PR"].map((text, index) => (
        <Panel key={text} className="flex items-center gap-3 px-3 py-2">
          <span className="font-mono text-micro text-tertiary-foreground">{index + 1}</span>
          <span className="flex-1">{text}</span>
          <span className="text-xs text-tertiary-foreground">Queued</span>
        </Panel>
      ))}
      <Panel className="flex h-11 items-center gap-2 px-3 ring-border-strong">
        <span className="flex-1">Use the existing toast, not a new one</span>
        <kbd className="rounded-md bg-muted px-1.5 font-sans text-micro text-muted-foreground">
          Enter
        </kbd>
      </Panel>
    </div>
  );
}

/** A mock diff of an agent's change, with a button to merge it. */
export function ChangesPanel() {
  const lines = [
    [" ", "export function displayChats(pages: Page[]) {"],
    ["-", "  return pages.flatMap((page) => page.chats);"],
    ["+", "  const byId = new Map<string, Chat>();"],
    ["+", "  for (const chat of pages.flatMap((p) => p.chats))"],
    ["+", "    if (!byId.has(chat.id)) byId.set(chat.id, chat);"],
    ["+", "  return [...byId.values()];"],
  ] as const;
  return (
    <Panel className="w-full max-w-md translate-y-4 overflow-clip">
      <div className="py-2 font-mono text-micro/5">
        {lines.map(([sign, code], index) => (
          <p
            // oxlint-disable-next-line react/no-array-index-key -- the sample diff's lines are fixed, known by their place
            key={index}
            className={`flex gap-3 px-3 whitespace-pre ${sign === "+" ? "bg-diff-add/12" : sign === "-" ? "bg-diff-remove/12" : ""}`}
          >
            <span className="w-2 text-tertiary-foreground">{sign}</span>
            <span className="truncate">{code}</span>
          </p>
        ))}
      </div>
      <div className="flex items-center gap-2 border-t border-border-subtle px-3 py-2">
        <span className="size-1.5 rounded-full bg-diff-add" />
        <span className="flex-1">#412 · 4 checks passed</span>
        <span className="rounded-md bg-foreground px-2 py-0.5 text-xs text-background">Merge</span>
      </div>
    </Panel>
  );
}

/** A mock browser page with the pointer on one highlighted element. */
export function BrowserPanel() {
  return (
    <Panel className="w-full max-w-72 translate-y-4 overflow-clip">
      <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
        <span className="h-5 flex-1 rounded-md bg-muted px-2 font-mono text-micro/5 text-muted-foreground">
          localhost:5173/pricing
        </span>
      </div>
      <div className="relative grid grid-cols-2 gap-2 p-3">
        <div className="h-20 rounded-lg bg-muted" />
        <div className="h-20 rounded-lg bg-muted ring-2 ring-(--hero-blue) ring-offset-2 ring-offset-background" />
        <div className="col-span-2 h-2 w-2/3 rounded-full bg-muted" />
        <div className="col-span-2 h-2 w-1/2 rounded-full bg-muted" />
        <svg viewBox="0 0 16 16" className="absolute top-[4.25rem] right-10 size-4 drop-shadow">
          <path d="M2 1.5v12l3.4-3.1 2.3 4.9 2-1-2.3-4.8H12z" className="fill-white stroke-black" />
        </svg>
      </div>
    </Panel>
  );
}

/** A mock terminal running a dev server that the agent started. */
export function TerminalPanel() {
  return (
    <Panel className="w-full max-w-72 translate-y-4 overflow-clip bg-term text-term-foreground ring-white/10">
      <div className="flex flex-col gap-0.5 p-3 font-mono text-micro/5">
        <p>
          <span className="text-white/40">$</span> pnpm dev
        </p>
        <p className="text-white/56">VITE ready in 412 ms</p>
        <p className="text-white/56">
          ➜ Local: <span className="text-term-link">http://localhost:5173</span>
        </p>
        <p className="text-white/56">12:04:31 page reload src/pricing.tsx</p>
      </div>
      <div className="flex items-center gap-2 border-t border-white/10 px-3 py-1.5 text-xs text-white/56">
        <span className="size-1.5 rounded-full bg-diff-add" />
        Running · started by the agent
      </div>
    </Panel>
  );
}

/** A mock chart that an agent drew on a canvas. */
export function CanvasPanel() {
  const bars = ["h-2/5", "h-1/2", "h-9/20", "h-7/10", "h-3/5", "h-9/10"];
  return (
    <Panel className="w-full max-w-72 translate-y-4 p-4">
      <p className="text-xs text-tertiary-foreground">Cold start, ms</p>
      <div className="mt-3 flex h-24 items-end gap-2">
        {bars.map((height, index) => (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- the sample chart's bars are fixed, known by their place
            key={index}
            className={`flex-1 rounded-t-xs ${height} ${index === bars.length - 1 ? "bg-(--hero-blue)" : "bg-muted"}`}
          />
        ))}
      </div>
    </Panel>
  );
}

/** A mock phone screen with one agent waiting on a question and another still working. */
export function PhoneActivity() {
  return (
    <div className="relative h-56 w-full max-w-[15rem] translate-y-10 rounded-t-4xl bg-phone p-2.5 pb-0 ring-1 ring-black/20">
      <div className="flex h-full flex-col gap-2 rounded-t-3xl bg-phone-screen px-3 pt-3 text-xs/4 text-white">
        <div className="mx-auto h-5 w-20 rounded-full bg-black" />
        <div className="rounded-2xl bg-white/10 p-2.5 backdrop-blur">
          <p className="flex items-center gap-2">
            <AgentMark agent="nyte" />
            <span className="flex-1 font-medium">Ship 0.5 to beta</span>
            <span className="text-white/56">Needs you</span>
          </p>
          <p className="mt-1.5 text-white/72">Which channel should 0.5 go to?</p>
          <div className="mt-2 flex gap-1.5">
            <span className="rounded-md bg-white px-2 py-0.5 text-black">Beta</span>
            <span className="rounded-md bg-white/12 px-2 py-0.5">Stable</span>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-2xl bg-white/10 p-2.5">
          <AgentMark agent="codex" />
          <span className="flex-1">Fix WebSocket reconnect</span>
          <span className="text-white/56">Working</span>
        </div>
      </div>
    </div>
  );
}

/** A mock terminal that runs `nyte -p` with a question and with piped input. */
export function ScriptPanel() {
  return (
    <Panel className="w-full max-w-md translate-y-4 overflow-clip bg-term text-term-foreground ring-white/10">
      <div className="flex flex-col gap-1 p-4 font-mono text-xs/5">
        <p>
          <span className="text-white/40">$</span> nyte -p "What does this folder build?"
        </p>
        <p className="text-white/56">A desktop app, a CLI and an iPhone app on one Go server.</p>
        <p className="mt-2">
          <span className="text-white/40">$</span> {"{ echo 'Review this diff.'; git diff; }"} |
          nyte -p
        </p>
        <p className="text-white/56">Two issues. The retry loop never backs off…</p>
      </div>
    </Panel>
  );
}

/** A mock editor that underlines a type error and shows its message. */
export function EditorPeek() {
  return (
    <div className="w-full max-w-72 translate-y-4 overflow-clip rounded-xl bg-background font-mono text-micro/5 shadow-panel ring-1 ring-border-subtle">
      <p className="border-b border-border-subtle px-3 py-1.5 font-sans text-xs text-muted-foreground">
        chat-pages.ts
      </p>
      <div className="py-2">
        {[
          ["12", "const byId = new Map<string, Chat>();"],
          ["13", "for (const chat of all) {"],
          ["14", "  if (!chat.titel) continue;"],
          ["15", "}"],
        ].map(([line, code]) => (
          <p key={line} className="flex gap-3 px-3 whitespace-pre">
            <span className="w-4 text-right text-tertiary-foreground">{line}</span>
            {line === "14" ? (
              <span>
                {"  if (!chat."}
                <span className="underline decoration-diff-remove decoration-wavy underline-offset-2">
                  titel
                </span>
                ) continue;
              </span>
            ) : (
              <span>{code}</span>
            )}
          </p>
        ))}
      </div>
      <p className="mx-2 mb-2 rounded-md bg-muted px-2 py-1 font-sans text-xs text-muted-foreground">
        Property 'titel' does not exist. Did you mean 'title'?
      </p>
    </div>
  );
}
