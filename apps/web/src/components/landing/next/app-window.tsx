import { useState } from "react";
import type { ReactNode } from "react";
import { AGENTS, AgentMark } from "./agents";
import type { AgentId } from "./agents";

type Status = "done" | "working" | "waiting";

interface Chat {
  title: string;
  agent: AgentId;
  model: string;
  branch: string;
  status: Status;
  age: string;
  prompt: string;
  body: ReactNode;
}

function Step({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground">{children}</p>;
}

function Path({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-xs bg-muted px-1 py-px font-mono text-xs text-foreground">
      {children}
    </code>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  );
}

const CHATS: readonly Chat[] = [
  {
    title: "Keep pinned chats visible",
    agent: "claude",
    model: "Opus 4.5",
    branch: "pinned-chats",
    status: "done",
    age: "3m",
    prompt: "Keep pinned chats visible when I load older conversations.",
    body: (
      <>
        <Step>Read chat-pages.ts and sidebar.tsx</Step>
        <Step>Ran pnpm --dir apps/desktop test</Step>
        <Step>Worked for 19s</Step>
        <p>
          I updated <Path>displayChats</Path> in <Path>chat-pages.ts</Path>. It now merges recent,
          pinned and older chats by ID, so an older page can't overwrite a newer title.
        </p>
        <div className="rounded-lg ring-1 ring-border-subtle ring-inset">
          <p className="px-3 pt-2.5 pb-1 font-medium">2 files changed</p>
          {[
            ["chat-pages.ts", "+12", "-4"],
            ["chat-pages.test.ts", "+16", "-3"],
          ].map(([file, added, removed]) => (
            <p key={file} className="flex items-center gap-3 px-3 py-1.5 last:pb-2.5">
              <span className="flex-1 truncate text-muted-foreground">{file}</span>
              <span className="font-mono text-micro text-diff-add tabular-nums">{added}</span>
              <span className="-ml-2 font-mono text-micro text-diff-remove tabular-nums">
                {removed}
              </span>
            </p>
          ))}
        </div>
      </>
    ),
  },
  {
    title: "Fix WebSocket reconnect",
    agent: "codex",
    model: "GPT-5.2",
    branch: "ws-reconnect",
    status: "working",
    age: "now",
    prompt: "The socket doesn't come back after the Mac sleeps. Find out why and fix it.",
    body: (
      <>
        <Step>Searched for reconnect in server/</Step>
        <Step>Read transport.go</Step>
        <p>
          The backoff timer is created once and never reset, so after a long sleep it waits the full
          5 minutes. I'm resetting it on wake and adding a test that fakes the clock.
        </p>
        <p className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          Running go test ./server/...
        </p>
      </>
    ),
  },
  {
    title: "Ship 0.5 to beta",
    agent: "nyte",
    model: "Kimi K2",
    branch: "main",
    status: "waiting",
    age: "12m",
    prompt: "Cut the 0.5 release and write the notes.",
    body: (
      <>
        <Step>Read CHANGELOG.md</Step>
        <Step>Ran pnpm check</Step>
        <p>The notes are drafted and the checks pass. One thing before I tag it:</p>
        <div className="rounded-lg bg-muted p-3">
          <p className="font-medium">Which channel should 0.5 go to?</p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <span className="rounded-md bg-foreground px-2.5 py-1 text-background">Beta</span>
            <span className="rounded-md px-2.5 py-1 ring-1 ring-border-strong ring-inset">
              Stable
            </span>
            <span className="rounded-md px-2.5 py-1 text-muted-foreground">Something else…</span>
          </div>
        </div>
      </>
    ),
  },
  {
    title: "Benchmark cold start",
    agent: "opencode",
    model: "Qwen3 Coder",
    branch: "cold-start",
    status: "done",
    age: "1h",
    prompt: "Why does the app take 2 seconds to open? Measure it before you change anything.",
    body: (
      <>
        <Step>Handed 3 tasks to subagents, each in its own worktree</Step>
        <div className="flex flex-col gap-1.5 rounded-lg ring-1 ring-border-subtle ring-inset p-2.5">
          {[
            ["Profile the main process", "410ms in module loading"],
            ["Trace the first paint", "620ms waiting on fonts"],
            ["Measure the server handshake", "95ms, fine"],
          ].map(([task, result]) => (
            <p key={task} className="flex items-baseline gap-3">
              <span className="flex-1 truncate">{task}</span>
              <span className="truncate text-muted-foreground">{result}</span>
            </p>
          ))}
        </div>
        <p>
          Fonts block the first paint. Preloading the two weights we use and lazy-loading the editor
          gets the window up in 0.9s.
        </p>
      </>
    ),
  },
];

const STATUS_LABEL: Record<Status, string> = {
  done: "",
  working: "Working",
  waiting: "Needs you",
};

function StatusMark({ status, age }: { status: Status; age: string }) {
  if (status === "working") {
    return (
      <span className="text-muted-foreground">
        <Spinner />
      </span>
    );
  }
  if (status === "waiting") {
    return <span aria-hidden="true" className="size-1.5 rounded-full bg-(--hero-blue)" />;
  }
  return <span className="text-micro text-tertiary-foreground tabular-nums">{age}</span>;
}

/**
 * A mock-up of the Nyte app window for the hero: a sidebar of chats and the
 * open chat. Choosing a chat in the sidebar shows it. The sidebar hides on
 * narrow screens.
 */
export function AppWindow({ className = "" }: { className?: string }) {
  const [active, setActive] = useState(0);
  const chat = CHATS[active] ?? CHATS[0];

  return (
    <div
      className={`flex h-[34rem] overflow-clip rounded-2xl bg-background text-left text-fine/5 text-foreground shadow-window ring-1 ring-black/10 sm:h-[38rem] dark:ring-white/10 ${className}`}
    >
      <aside className="hidden w-60 shrink-0 flex-col bg-sidebar px-2 pt-3 pb-2 md:flex">
        <div aria-hidden="true" className="flex gap-2 px-2 pb-4">
          <span className="size-3 rounded-full bg-light-close" />
          <span className="size-3 rounded-full bg-light-minimize" />
          <span className="size-3 rounded-full bg-light-zoom" />
        </div>
        <p className="px-2 py-1.5">New Chat</p>
        <p className="px-2 py-1.5 text-muted-foreground">Search</p>
        <p className="mt-3 px-2 py-1.5 text-xs font-medium text-tertiary-foreground">Chats</p>
        <ul aria-label="Chats in the preview" className="flex flex-col gap-px">
          {CHATS.map((item, index) => (
            <li key={item.title}>
              <button
                type="button"
                aria-current={index === active}
                onClick={() => setActive(index)}
                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left outline-none transition-colors hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-fill-selected"
              >
                <AgentMark agent={item.agent} />
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                <span className="sr-only">
                  {AGENTS[item.agent].name}
                  {STATUS_LABEL[item.status] ? `, ${STATUS_LABEL[item.status]}` : ""}
                </span>
                <StatusMark status={item.status} age={item.age} />
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-auto px-2 py-1.5 text-muted-foreground">Profile</p>
      </aside>

      <section
        aria-label={`${chat.title}, with ${AGENTS[chat.agent].name}`}
        className="flex min-w-0 flex-1 flex-col md:my-2 md:mr-2 md:rounded-xl md:ring-1 md:ring-border-subtle"
      >
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
          <span className="hidden min-w-0 items-center gap-2 rounded-md bg-fill-hover px-2.5 py-1 md:flex">
            <AgentMark agent={chat.agent} />
            <span className="truncate">{chat.title}</span>
          </span>
          {CHATS.map((item, index) => (
            <button
              key={item.title}
              type="button"
              aria-current={index === active}
              aria-label={`${item.title}, ${AGENTS[item.agent].name}`}
              onClick={() => setActive(index)}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 outline-none transition-colors hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-fill-hover md:hidden"
            >
              <AgentMark agent={item.agent} />
              {index === active ? <span className="truncate">{item.title}</span> : null}
            </button>
          ))}
        </div>

        <div
          key={active}
          className="flex min-h-0 flex-1 animate-ascii-in flex-col gap-3 overflow-hidden px-4 pt-5 sm:px-8 motion-reduce:animate-none"
        >
          <div className="mx-auto flex w-full max-w-[34rem] flex-col gap-3">
            <p className="self-end rounded-xl bg-muted px-3 py-2 sm:max-w-[85%]">{chat.prompt}</p>
            {chat.body}
          </div>
        </div>

        <div className="mx-auto w-full max-w-[36rem] shrink-0 px-3 pb-3 sm:px-0">
          <div className="flex h-11 items-center gap-2 rounded-xl px-3 ring-1 ring-border-strong ring-inset">
            <span className="flex-1 truncate text-tertiary-foreground">
              {chat.status === "working" ? "Steer, or press Tab to queue" : "Add a follow-up"}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
              <AgentMark agent={chat.agent} />
              <span className="hidden sm:inline">{AGENTS[chat.agent].name} ·</span>
              {chat.model}
            </span>
          </div>
          <p className="mt-1.5 flex gap-4 px-1 text-xs text-tertiary-foreground">
            <span className="font-mono">{chat.branch}</span>
            <span>This Mac</span>
          </p>
        </div>
      </section>
    </div>
  );
}
