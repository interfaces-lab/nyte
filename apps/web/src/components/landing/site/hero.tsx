import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { HrefLink } from "~/components/site/href-link";
import { releasesUrl } from "~/lib/releases";
import { useMacRelease } from "~/lib/site-data";
import { CopyCommand } from "../plate/copy-command";
import { Twin } from "../twin";
import { Card } from "../home/card";
import { pillClass } from "./pill";
import { sceneFrames } from "./scenes";

const ICON = "/landing/hero";

const PLATFORMS: readonly { icon: IconName; label: string; href: string }[] = [
  { icon: "laptop", label: "macOS", href: "/docs#macos" },
  { icon: "phone", label: "iPhone", href: "/docs/remote-access" },
  { icon: "console", label: "Terminal", href: "/docs#terminal" },
];

const DOCK = [
  { name: "finder", src: `${ICON}/dock-finder.webp` },
  { name: "safari", src: `${ICON}/dock-safari.webp` },
  { name: "nyte", src: `${ICON}/dock-nyte.webp` },
  { name: "settings", src: `${ICON}/dock-settings.webp` },
  { name: "trash", src: `${ICON}/dock-trash.webp` },
] as const;

const rise = "animate-plate-rise motion-reduce:animate-none";

function Pitch() {
  const release = useMacRelease();

  return (
    <Card height="content" className="justify-end split:justify-center">
      <div className="flex flex-col items-start px-card-inset py-panel-y">
        <img
          src={`${ICON}/Icon.webp`}
          srcSet={`${ICON}/Icon.webp 1x, ${ICON}/Icon@2x.webp 2x, ${ICON}/Icon@3x.webp 3x`}
          width="122"
          height="122"
          alt=""
          fetchPriority="high"
          className={`-mx-2.5 -my-2 h-auto w-20 split:w-24 ${rise}`}
        />

        <h1 className={`mt-8 max-w-[13ch] font-pixel text-pitch ${rise} animation-delay-90`}>
          Meet Nyte. <span className="text-muted-foreground">Every coding agent, in one app.</span>
        </h1>

        <div className={`mt-8 flex flex-wrap gap-2 ${rise} animation-delay-180`}>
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

        <div className={`mt-6 flex max-w-full ${rise} animation-delay-240`}>
          <CopyCommand command="curl -fsSL https://nyte.sh/install | sh" />
        </div>

        <ul
          aria-label="Platforms"
          className={`mt-6 flex flex-wrap gap-x-5 gap-y-2 text-fine text-muted-foreground ${rise} animation-delay-300`}
        >
          {PLATFORMS.map((platform) => (
            <li key={platform.label}>
              <HrefLink
                href={platform.href}
                className="inline-flex items-center gap-1.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon name={platform.icon} />
                {platform.label}
              </HrefLink>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

function Dock() {
  return (
    <div
      aria-hidden="true"
      tabIndex={-1}
      className="absolute inset-x-3 bottom-3 mx-auto flex w-fit items-end gap-1 overflow-x-auto overscroll-x-contain rounded-2xl bg-white/24 p-1.5 ring-1 ring-white/30 backdrop-blur-xl [scrollbar-width:none] ring-inset split:bottom-4 split:gap-1.5 split:p-2"
    >
      {DOCK.map((app) => (
        <img
          key={app.name}
          src={app.src}
          alt=""
          width="51"
          height="51"
          fetchPriority="low"
          className="size-8 shrink-0 split:size-11"
        />
      ))}
    </div>
  );
}

/**
 * The first screen, as Rex's card row: the pitch on the left, and on the right a Mac desktop with
 * Nyte's window and the dock, beside an iPhone. Both devices are twins, over Nyte's blue. Below
 * `split:` the pitch sits above the devices.
 */
export function Hero() {
  return (
    <div className="relative grid grid-cols-1 gap-card-gap split:h-hero-row split:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <Pitch />

      <div className="grid h-[max(26rem,62svh)] grid-cols-[minmax(0,1fr)_minmax(0,0.42fr)] gap-card-gap split:h-auto">
        <Card tone="desk">
          <div
            className={`absolute top-[14%] left-[8%] w-[130%] [--rise:32px] ${rise} animation-delay-180`}
          >
            <div className="overflow-clip rounded-hero-window shadow-window">
              <Twin
                scene="hero"
                frames={sceneFrames("hero")}
                label="Nyte on a Mac: one chat fixing duplicate webhooks and another testing the fix, with the app's Webhooks page open in the Browser panel."
              />
            </div>
          </div>
          <Dock />
        </Card>

        <Card tone="desk">
          <div
            className={`absolute top-[10%] left-1/2 w-[86%] -translate-x-1/2 [--rise:48px] ${rise} animation-delay-300`}
          >
            <Twin
              scene="hero-phone"
              frames={sceneFrames("hero-phone")}
              mode="still"
              label="Nyte on iPhone, with the same chats working."
              className="drop-shadow-phone"
            />
          </div>
        </Card>
      </div>
    </div>
  );
}
