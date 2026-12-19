import { Icon } from "@nyte-ai/ui/icon";
import { HrefLink } from "~/components/site/href-link";
import { releasesUrl } from "~/lib/releases";
import { useMacRelease } from "~/lib/site-data";
import { NavSentinel } from "../plate/nav-sentinel";
import { AppWindow } from "./app-window";

/** The shared class of the landing page's pill buttons. Add a background, text colour and focus ring offset colour. */
export const pillClass =
  "inline-flex h-10 items-center gap-2 rounded-full px-5 text-body font-medium outline-none transition duration-150 active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-offset-2";

/** The hero of the next landing page: the headline, the download and docs buttons, and the app window mock-up. */
export function NextHero() {
  const release = useMacRelease();

  return (
    <div className="landing-plate plate-edge relative isolate mx-(--plate-inset) mt-[calc(var(--plate-inset)-var(--site-nav-top)-var(--site-nav-height))] overflow-clip rounded-(--plate-radius) text-white">
      <div
        aria-hidden="true"
        className="landing-plate-grain pointer-events-none absolute inset-0"
      />

      <section className="relative mx-auto flex w-site flex-col items-center px-(--site-pad) pb-(--site-pad) text-center sm:pb-12">
        <h1 className="mt-[calc(var(--site-nav-top)+var(--site-nav-height)+clamp(4rem,10vh,7rem))] max-w-[16ch] animate-plate-rise font-pixel text-hero motion-reduce:animate-none">
          Every coding agent, in one app.
        </h1>

        <p className="mt-6 max-w-[34rem] animate-plate-rise text-intro/7 text-white/72 animation-delay-90 motion-reduce:animate-none">
          Run Claude Code, Codex and any model side by side. Each chat gets an editor, terminals, a
          browser and git, on your Mac and your phone.
        </p>

        <div className="mt-8 flex animate-plate-rise flex-wrap justify-center gap-2 animation-delay-180 motion-reduce:animate-none">
          <a
            href={release?.downloadUrl ?? `${releasesUrl}/latest`}
            className={`${pillClass} bg-white pl-4 text-(--plate-ink) shadow-plate-key hover:bg-white/90 focus-visible:ring-white focus-visible:ring-offset-(--hero-blue)`}
          >
            <Icon name="arrow-down" />
            Download for Mac
          </a>
          <HrefLink
            href="/docs"
            className={`${pillClass} bg-white/10 text-white ring-1 ring-white/15 ring-inset backdrop-blur-sm hover:bg-white/16 focus-visible:ring-white focus-visible:ring-offset-(--hero-blue)`}
          >
            Read the docs
          </HrefLink>
        </div>
        <p className="mt-4 animate-plate-rise font-mono text-micro text-white/56 animation-delay-180 motion-reduce:animate-none">
          {release ? `${release.version} · ` : null}Apple silicon · Open source, MIT
        </p>

        <div className="relative mt-14 w-full sm:mt-20">
          <NavSentinel />
          <AppWindow className="animate-plate-rise [--rise:32px] animation-delay-300 motion-reduce:animate-none" />
        </div>
      </section>
    </div>
  );
}
