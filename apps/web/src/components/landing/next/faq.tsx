import type { ReactNode } from "react";
import { githubUrl } from "~/lib/shared";

const linkClass =
  "text-foreground underline decoration-border-strong underline-offset-3 hover:decoration-current";

const QUESTIONS: readonly { q: string; a: ReactNode }[] = [
  {
    q: "What is Nyte?",
    a: "A workspace for coding agents. Run Claude Code, Codex, OpenCode or Nyte's own agent on any model, each in a chat of its own, with an editor, terminals, a browser and git beside it.",
  },
  {
    q: "Is it free?",
    a: (
      <>
        Yes. Nyte is open source under the MIT license, and the code is on{" "}
        <a href={githubUrl} className={linkClass}>
          GitHub
        </a>
        . The agents run on accounts and keys you bring: Claude Code and Codex on the plans you
        already have, Nyte's agent on any provider you sign in to.
      </>
    ),
  },
  {
    q: "How is it different from Claude Code or Codex?",
    a: "Nyte runs them. Each one keeps its own behaviour and your sign-in, and gets the same editor, terminals, browser, review and phone access around it. You can switch agents per chat, and one agent can hand work to another.",
  },
  {
    q: "Which agents and models can I use?",
    a: "Nyte's agent on any model in the catalog, or your own in ~/.nyte/models.json. Claude Code and Codex through their own CLIs. OpenCode and Antigravity over the Agent Client Protocol.",
  },
  {
    q: "Where do my chats and keys live?",
    a: "On your computer. A server there runs the agents; the Mac app, the iPhone app and the nyte command all connect to it. Your phone reaches it over Tailscale, and the server only answers devices you paired.",
  },
  {
    q: "Does it run on Windows or Linux?",
    a: (
      <>
        The app runs on Apple silicon Macs. Linux builds aren't out yet, so{" "}
        <a href={`${githubUrl}#build-from-source`} className={linkClass}>
          build from source
        </a>{" "}
        until they are.
      </>
    ),
  },
];

/** The landing page's questions and answers. Opening one answer closes the others. */
export function Faq() {
  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="mx-auto grid w-site scroll-mt-24 gap-10 px-(--site-pad) pt-section-lg md:grid-cols-[1fr_2fr] md:gap-16"
    >
      <h2 id="faq-title" className="font-display text-section font-medium">
        Questions
      </h2>
      <div className="border-t border-border-subtle">
        {QUESTIONS.map(({ q, a }) => (
          <details key={q} name="faq" className="group border-b border-border-subtle">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-6 rounded-sm py-5 text-intro font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              {q}
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-nav group-open:rotate-45 motion-reduce:transition-none"
              >
                <path
                  d="M8 3v10M3 8h10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </summary>
            <p className="max-w-[40rem] pb-6 text-body/6 text-muted-foreground">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
