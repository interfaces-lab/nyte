import { createFileRoute } from "@tanstack/react-router";
import { SiteFooter } from "~/components/landing/plate/site-footer";
import { BentoCard, BentoSection } from "~/components/landing/next/bento";
import { Closing } from "~/components/landing/next/closing";
import { Faq } from "~/components/landing/next/faq";
import { NextHero } from "~/components/landing/next/hero";
import {
  AgentPicker,
  AgentsTray,
  BrowserPanel,
  CanvasPanel,
  ChangesPanel,
  ContextFiles,
  EditorPeek,
  ModelList,
  PhoneActivity,
  ScriptPanel,
  SteerComposer,
  TerminalPanel,
} from "~/components/landing/next/vignettes";
import { pageHead } from "~/lib/seo";

/** A draft of the next landing page at `/next`. Search engines are told not to index it. */
export const Route = createFileRoute("/_site/next")({
  head: () => {
    const head = pageHead({ title: "Nyte" });
    return { ...head, meta: [...head.meta, { name: "robots", content: "noindex, nofollow" }] };
  },
  component: NextLandingPage,
});

function NextLandingPage() {
  return (
    <main className="min-w-0 flex-1">
      <NextHero />

      <BentoSection
        id="agents"
        title={
          <>
            Any agent. <span className="text-muted-foreground">Any model.</span>
          </>
        }
        line="Pick the agent for each chat. They all get the same tools, your context and your files."
      >
        <BentoCard
          span="third"
          title="Bring your own accounts"
          body="Claude Code and Codex run on the plans you already pay for."
        >
          <AgentPicker />
        </BentoCard>
        <BentoCard
          span="third"
          title="Any model"
          body="Nyte's agent runs on any provider in the catalog, or one you add yourself."
        >
          <ModelList />
        </BentoCard>
        <BentoCard
          span="third"
          title="Your context, already there"
          body="It reads your AGENTS.md, CLAUDE.md and skills, and connects to the MCP servers you add."
        >
          <ContextFiles />
        </BentoCard>
        <BentoCard
          span="half"
          title="Agents that split the work"
          body="An agent hands parts of a big job to subagents. Each one can get its own git worktree, so several edit at once."
        >
          <AgentsTray />
        </BentoCard>
        <BentoCard
          span="half"
          title="Steer while it works"
          body="Press Enter and your message joins the run at its next step. Press Tab to queue it for when the agent is done."
        >
          <SteerComposer />
        </BentoCard>
      </BentoSection>

      <BentoSection
        id="code"
        title={
          <>
            Built for code.{" "}
            <span className="text-muted-foreground">From prompt to pull request.</span>
          </>
        }
        line="Every chat has an editor, terminals, a browser and git beside it, so you review and ship without switching apps."
      >
        <BentoCard
          span="half"
          title="Changes"
          body="See what a run changed, commit, push, open a pull request and watch its checks."
        >
          <ChangesPanel />
        </BentoCard>
        <BentoCard
          span="half"
          title="Browser"
          body="Agents click, type and read the console in a tab you can watch. Point at an element and it goes to the chat with a screenshot."
        >
          <BrowserPanel />
        </BentoCard>
        <BentoCard
          span="third"
          title="Terminals"
          body="An agent's dev servers and jobs run in terminals you can see and stop."
        >
          <TerminalPanel />
        </BentoCard>
        <BentoCard
          span="third"
          title="Canvases"
          body="Agents draw charts, tables and diagrams right in the chat."
        >
          <CanvasPanel />
        </BentoCard>
        <BentoCard
          span="third"
          title="Nyte Code"
          body="An editor on the chat's folder, with the same language servers your agents use."
        >
          <EditorPeek />
        </BentoCard>
      </BentoSection>

      <BentoSection
        id="anywhere"
        title={
          <>
            Start on your Mac. <span className="text-muted-foreground">Answer from anywhere.</span>
          </>
        }
        line="One server on your computer runs the agents. The Mac app, the iPhone app and the nyte command all talk to it."
      >
        <BentoCard
          span="half"
          title="iPhone"
          body="Start chats, answer questions and approve steps from your phone. A Live Activity shows what's working and what needs you."
        >
          <PhoneActivity />
        </BentoCard>
        <BentoCard
          span="half"
          title="Script it"
          body="nyte talks to the same server as the apps. A chat a script starts shows up in the app, and the other way round."
        >
          <ScriptPanel />
        </BentoCard>
      </BentoSection>

      <Faq />
      <Closing />
      <SiteFooter />
    </main>
  );
}
