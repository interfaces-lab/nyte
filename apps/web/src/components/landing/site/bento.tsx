import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { useRef } from "react";
import type { ReactNode } from "react";
import { Twin } from "../twin";
import type { TwinScene } from "../twin";
import { Card } from "../home/card";
import type { CardTone } from "../home/card";
import { sceneFrames } from "./scenes";

interface Case {
  readonly id: string;
  readonly title: string;
  readonly muted?: ReactNode;
  readonly tone: CardTone;
  readonly span: string;
  readonly scene: TwinScene;
  readonly label: string;
}

const CASES: readonly Case[] = [
  {
    id: "steer",
    title: "Steer while it works.",
    muted: "Enter joins the run at its next step, \u2318Enter waits until it ends.",
    tone: "ink",
    span: "lg:col-span-7 lg:row-span-2",
    scene: "bento-steer",
    label:
      'A chat fixing duplicate webhooks while "Also cap the backoff at 16 seconds" is sent to steer it, and the agent edits retry.ts again.',
  },
  {
    id: "phone",
    title: "Answer from your phone.",
    muted: "Claude Code's questions come to Nyte, and the iPhone app answers them over Tailscale.",
    tone: "paper",
    span: "lg:col-span-5 lg:row-span-4",
    scene: "bento-phone",
    label:
      "Nyte on iPhone: Claude Code asks how to handle a 429, and the answer is Back off, then dead-letter after 5.",
  },
  {
    id: "changes",
    title: "Review, then commit.",
    muted: "Then push, or open a pull request.",
    tone: "paper",
    span: "lg:col-span-4 lg:row-span-2",
    scene: "bento-changes",
    label:
      "The Changes tab with edits to retry.ts, retry.test.ts and deliver.ts, and a commit message.",
  },
  {
    id: "browser",
    title: "A browser beside it.",
    muted: "Agents open, click and read pages.",
    tone: "paper",
    span: "lg:col-span-3 lg:row-span-2",
    scene: "bento-browser",
    label: "The Webhooks page of ledger-web open in a Browser tab at localhost:5173.",
  },
  {
    id: "terminal",
    title: "In your terminal, too.",
    muted: (
      <>
        The whole chat in <code className="font-mono">nyte</code>, or one answer for a script with{" "}
        <code className="font-mono">nyte -p</code>.
      </>
    ),
    tone: "ink",
    span: "lg:col-span-7 lg:row-span-3",
    scene: "bento-tui",
    label:
      'nyte-tui with the chat list, a transcript and a message being typed, then nyte -p --chat "$FIX" "What changed?" printing its answer and exit code 0.',
  },
  {
    id: "subagents",
    title: "Agents that split the work.",
    muted:
      "Any agent can hand a task to a subagent in a chat of its own, on another model if it likes.",
    tone: "ink",
    span: "lg:col-span-5 lg:row-span-2",
    scene: "bento-subagents",
    label:
      "A chat opening a pull request with three subagents: two reviewing the changes and running the tests, one done checking types and lint.",
  },
];

const AGENTS: readonly { icon: IconName; name: string }[] = [
  { icon: "provider-claude-code", name: "Claude Code" },
  { icon: "provider-openai-codex", name: "Codex" },
  { icon: "provider-opencode", name: "OpenCode" },
  { icon: "agent-antigravity", name: "Antigravity" },
  { icon: "nyte", name: "Nyte on any model" },
];

function Caption({ title, muted }: { readonly title: string; readonly muted?: ReactNode }) {
  return (
    <div className="relative px-5 pt-3 pb-4 text-body/6 split:px-6 split:pb-5">
      <h3 className="inline font-medium">{title}</h3>
      {muted !== undefined && (
        <>
          {" "}
          <p className="inline text-muted-foreground">{muted}</p>
        </>
      )}
    </div>
  );
}

function CaseCard({ item }: { readonly item: Case }) {
  const box = useRef<HTMLDivElement>(null);
  const frames = sceneFrames(item.scene);

  return (
    <Card tone={item.tone} className={`col-span-full ${item.span}`}>
      <div className="relative min-h-0 flex-1 lg:twin-fit lg:grid lg:place-items-center">
        <div
          ref={box}
          className="w-full lg:twin-contain"
          style={
            frames === undefined ? undefined : { "--twin-aspect": frames.width / frames.height }
          }
          suppressHydrationWarning
        >
          <Twin
            scene={item.scene}
            frames={frames}
            mode="loop"
            scheme={item.tone === "ink" ? "dark" : undefined}
            label={item.label}
            onMount={(_, scene) => {
              box.current?.style.setProperty("--twin-aspect", String(scene.width / scene.height));
            }}
          />
        </div>
      </div>
      <Caption title={item.title} muted={item.muted} />
    </Card>
  );
}

function AgentsCard() {
  return (
    <Card className="col-span-full justify-between gap-6 lg:col-span-5 lg:row-span-1 lg:gap-0">
      <ul className="flex flex-wrap gap-2 px-5 pt-5 split:px-6 split:pt-6">
        {AGENTS.map((agent) => (
          <li
            key={agent.name}
            className="inline-flex h-8 items-center gap-2 rounded-full bg-muted px-3 text-fine"
          >
            <Icon name={agent.icon} />
            {agent.name}
          </li>
        ))}
      </ul>
      <Caption title="Any agent, any model." muted="Pick one per chat." />
    </Card>
  );
}

/**
 * What Nyte does, as a bento of short cases, each a twin playing on a loop while its card is on
 * screen: steering, the phone, review, the browser, the terminal, subagents, and the agents a chat
 * can run on. From `lg:` the cards sit on a 12-column grid; narrower, each spans the full width.
 */
export function Bento() {
  return (
    <section aria-labelledby="bento-title" className="flex flex-col gap-card-gap">
      <div className="px-card-inset pt-section pb-8">
        <h2
          id="bento-title"
          className="max-w-[24ch] font-display text-section font-medium text-pretty"
        >
          From the prompt to the pull request.{" "}
          <span className="text-muted-foreground">
            A webhook goes out twice, and six chats on one project fix it.
          </span>
        </h2>
      </div>

      <div className="grid grid-cols-1 gap-card-gap lg:auto-rows-(--spacing-bento-row) lg:grid-cols-12">
        {CASES.map((item) => (
          <CaseCard key={item.id} item={item} />
        ))}
        <AgentsCard />
      </div>
    </section>
  );
}
