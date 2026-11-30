import { FactWord } from "../plate/fact-word";
import { KeyLink } from "../plate/key-link";
import { NavSentinel } from "../plate/nav-sentinel";
import { AsciiField } from "./ascii-field";

const buttonClass =
  "inline-flex h-9 items-center gap-2.5 rounded-full pr-2 pl-4 text-sm font-medium outline-none transition duration-150 active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-(--hero-blue)";

const kbdClass =
  "inline-flex size-5 items-center justify-center rounded-full font-sans text-micro font-semibold";

export function Hero5() {
  return (
    <div className="landing-plate plate-edge relative isolate mx-(--plate-inset) mt-[calc(var(--plate-inset)-var(--site-nav-top)-var(--site-nav-height))] overflow-clip rounded-(--plate-radius) text-white">
      <div
        aria-hidden="true"
        className="landing-plate-grain pointer-events-none absolute inset-0"
      />

      <section className="relative flex min-h-[max(36rem,min(100svh-2*var(--plate-inset),60rem))] flex-col justify-end">
        <AsciiField className="pointer-events-none absolute inset-0 size-full animate-ascii-in font-mono motion-reduce:animate-none" />

        <div className="relative mx-auto w-site px-(--site-pad) pb-plate-foot">
          <h1 className="animate-plate-rise font-pixel text-hero text-balance motion-reduce:animate-none">
            Nyte is your foundation for building AI frameworks and agents.
          </h1>

          <p className="mt-6 max-w-[27rem] animate-plate-rise text-intro/8 text-pretty text-white/72 animation-delay-90 motion-reduce:animate-none">
            Nyte is a{" "}
            <FactWord
              href="/docs/sdk"
              above="TypeScript SDK"
              below="For building AI apps"
              tint="[--tint:#ffd6e8]"
            >
              modern toolkit
            </FactWord>{" "}
            for building AI-driven{" "}
            <FactWord
              href="/docs/build/composition"
              above="Web and terminal UIs"
              below="Build with your framework"
              tint="[--tint:#e3dcff]"
            >
              apps
            </FactWord>{" "}
            with{" "}
            <FactWord
              href="/docs/host/deploy"
              above="Multi-deployment"
              below="From laptops to edge, to cloud"
              tint="[--tint:#c8f3ff]"
            >
              flexible deployment
            </FactWord>{" "}
            and{" "}
            <FactWord
              href="/docs/sdk/guides/models-and-sign-in"
              above="Claude Opus"
              below="Qwen3"
              tint="[--tint:#ffd6e8]"
              aboveTint="[--tint:#d97757]"
              belowTint="[--tint:#615ced] text-white"
            >
              multi-model support
            </FactWord>
            . Build locally, deploy anywhere.
          </p>

          <div className="mt-8 flex animate-plate-rise flex-wrap gap-2 animation-delay-180 motion-reduce:animate-none">
            <KeyLink
              href="#install"
              shortcut="I"
              className={`${buttonClass} bg-white text-(--plate-ink) shadow-plate-key hover:bg-white/90`}
              kbdClassName={`${kbdClass} bg-(--plate-ink)/10 text-(--plate-ink)/80`}
            >
              Install Nyte
            </KeyLink>
            <KeyLink
              href="/docs"
              shortcut="D"
              className={`${buttonClass} bg-white/10 text-white ring-1 ring-white/15 ring-inset backdrop-blur-sm hover:bg-white/16`}
              kbdClassName={`${kbdClass} bg-white/16 text-white/90`}
            >
              Read the docs
            </KeyLink>
          </div>
        </div>

        <div className="absolute inset-x-0 bottom-0">
          <NavSentinel />
        </div>
      </section>
    </div>
  );
}
