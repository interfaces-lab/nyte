import { Icon } from "@nyte-ai/ui/icon";
import { HrefLink } from "~/components/site/href-link";
import { releasesUrl } from "~/lib/releases";
import { useMacRelease } from "~/lib/site-data";
import { CopyCommand } from "../plate/copy-command";
import { pillClass } from "./hero";

/** The last section of the next landing page: the download and docs buttons and the install command. */
export function Closing() {
  const release = useMacRelease();

  return (
    <section
      id="install"
      aria-labelledby="install-title"
      className="mx-auto flex w-site scroll-mt-24 flex-col items-center px-(--site-pad) pt-section-lg pb-section text-center"
    >
      <img src="/app-icon.png" alt="" width={96} height={96} className="size-24" />
      <h2 id="install-title" className="mt-8 font-display text-section font-medium">
        We build Nyte in Nyte.
        <br />
        <span className="text-muted-foreground">Your turn.</span>
      </h2>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        <a
          href={release?.downloadUrl ?? `${releasesUrl}/latest`}
          className={`${pillClass} bg-foreground pl-4 text-background hover:bg-foreground/85 focus-visible:ring-ring focus-visible:ring-offset-background`}
        >
          <Icon name="arrow-down" />
          Download for Mac
        </a>
        <HrefLink
          href="/docs"
          className={`${pillClass} bg-muted text-foreground hover:bg-fill-selected focus-visible:ring-ring focus-visible:ring-offset-background`}
        >
          Read the docs
        </HrefLink>
      </div>
      <p className="mt-10 text-fine/5 text-muted-foreground">Or install the command-line tool</p>
      <div className="mt-2 max-w-full">
        <CopyCommand command="curl -fsSL https://nyte.sh/install | sh" />
      </div>
    </section>
  );
}
