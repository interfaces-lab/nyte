import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { Icon } from "@nyte-ai/ui/icon";
import { Link } from "@tanstack/react-router";
import { releasesUrl } from "~/lib/releases";
import { useMacRelease } from "~/lib/site-data";
import { CopyCommand } from "./copy-command";
import { ScanMoon } from "./scan-moon";

/** The landing page's download card for the latest Mac release, with its release notes and install command. */
export function InstallCard() {
  const release = useMacRelease();

  return (
    <section
      id="install"
      className="group plate-edge relative isolate scroll-mt-6 overflow-clip rounded-3xl bg-(--site-panel)"
    >
      <ScanMoon
        rows={64}
        className="pointer-events-none absolute right-[4%] -bottom-[42%] -z-10 w-[min(460px,72%)] text-foreground/30 transition-transform duration-700 ease-nav group-focus-within:-translate-y-3 group-hover:-translate-y-3 motion-reduce:transition-none max-sm:-right-[22%] max-sm:-bottom-[30%] max-sm:opacity-60"
      />

      <div className="flex flex-col items-start px-panel-x py-panel-y">
        <h2 className="font-display text-title font-medium">Download Nyte</h2>
        <p className="mt-3 text-fine/5 text-muted-foreground">
          {release ? `${release.version} · ` : null}
          <a
            href={release?.notesUrl ?? releasesUrl}
            {...props(intent.primary)}
            className="text-muted-foreground hover:underline"
          >
            Release notes
          </a>
        </p>
        <a
          href={release?.downloadUrl ?? `${releasesUrl}/latest`}
          className="mt-8 inline-flex h-11 items-center gap-2 rounded-full bg-foreground pr-5 pl-4 text-body font-medium text-background outline-none transition active:scale-[0.96] hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <Icon name="arrow-down" />
          Download for Mac
        </a>
        <p className="mt-3 text-fine/5 text-muted-foreground">Apple Silicon.</p>

        <p className="mt-12 text-fine/5 text-muted-foreground">
          Or install the CLI on macOS or Linux
        </p>
        <div className="mt-2 max-w-full">
          <CopyCommand command="curl -fsSL https://nyte.sh/install | sh" />
        </div>
        <p className="mt-4 text-fine/5 text-muted-foreground">
          Building your own?{" "}
          <Link
            to="/docs/$"
            params={{ _splat: "cli" }}
            hash="api"
            {...props(intent.primary)}
            className="text-muted-foreground hover:underline"
          >
            Call the server’s API
          </Link>
        </p>
      </div>
    </section>
  );
}
