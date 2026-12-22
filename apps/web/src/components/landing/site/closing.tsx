import { Icon } from "@nyte-ai/ui/icon";
import { HrefLink } from "~/components/site/href-link";
import { releasesUrl } from "~/lib/releases";
import { useMacRelease } from "~/lib/site-data";
import { CopyCommand } from "../plate/copy-command";
import { Card } from "../home/card";
import { pillClass } from "./pill";

const ICON = "/landing/hero";

/**
 * The last card: Nyte's icon, "We build Nyte in Nyte. Your turn.", Download and Docs, and the
 * install command. From `split:` the icon, the line and the buttons share one row, as Rex's signup
 * row does; below it they stack. The footer's Download link lands here.
 */
export function Closing() {
  const release = useMacRelease();

  return (
    <Card id="install">
      <div className="grid grid-cols-1 items-center gap-y-8 px-card-inset py-panel-y split:grid-cols-[auto_minmax(0,1fr)_auto] split:gap-x-8 split:py-section">
        <img
          src={`${ICON}/Icon.webp`}
          srcSet={`${ICON}/Icon.webp 1x, ${ICON}/Icon@2x.webp 2x, ${ICON}/Icon@3x.webp 3x`}
          width="122"
          height="122"
          alt=""
          loading="lazy"
          className="-mx-2.5 -my-2 h-auto w-20 split:w-24"
        />

        <h2 className="font-display text-section font-medium">
          We build Nyte in Nyte. <span className="text-muted-foreground">Your turn.</span>
        </h2>

        <div className="flex flex-wrap gap-2 split:justify-end">
          <a
            href={release?.downloadUrl ?? `${releasesUrl}/latest`}
            className={`${pillClass} bg-foreground pl-4 text-background hover:bg-foreground/85 focus-visible:ring-ring focus-visible:ring-offset-card-paper`}
          >
            <Icon name="arrow-down" />
            Download for Mac
          </a>
          <HrefLink
            href="/docs"
            className={`${pillClass} bg-muted text-foreground hover:bg-fill-selected focus-visible:ring-ring focus-visible:ring-offset-card-paper`}
          >
            Docs
          </HrefLink>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 split:col-start-2 split:col-end-4">
          <p className="text-fine/5 text-muted-foreground">Or install the terminal client</p>
          <div className="flex max-w-full">
            <CopyCommand command="curl -fsSL https://nyte.sh/install | sh" />
          </div>
        </div>
      </div>
    </Card>
  );
}
