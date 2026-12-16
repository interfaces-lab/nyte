import { app, session } from "electron";
import type { BrowserSurfaceState } from "../../shared/browser-contract.ts";
import { loadBlocker, shieldPaused } from "./adblock.ts";
import type { Blocker } from "./adblock.ts";
import type { BrowserDownloads } from "./browser-downloads.ts";
import { permissionAllowed } from "./browser-policy.ts";
import { countHolders, followsTabPolicy, liveGuest } from "./browser-surface.ts";
import type { BrowserSurfacesDependencies, GuestSession, Surface } from "./browser-surface.ts";

const PARTITION = "persist:nyte-agent";

function guestUserAgent(): string {
  return app.userAgentFallback
    .split(" ")
    .filter((token) => !token.startsWith("Electron/") && !token.startsWith(`${app.name}/`))
    .join(" ");
}

interface GuestSessionsOptions {
  readonly dependencies: BrowserSurfacesDependencies;
  readonly downloads: BrowserDownloads;
  readonly surface: (webContentsId: number) => Surface | undefined;
  readonly publish: (surface: Surface) => void;
}

export class GuestSessions {
  private readonly options: GuestSessionsOptions;
  private guest: GuestSession | undefined;
  private blocker: Blocker | undefined;
  private blockerReady: Promise<void> | undefined;
  private settled = false;

  constructor(options: GuestSessionsOptions) {
    this.options = options;
  }

  ensureBlocker(): Promise<void> {
    this.blockerReady ??= loadBlocker(this.options.dependencies.filterListPath)
      .then((loaded) => {
        this.blocker = loaded;
      })
      .finally(() => {
        this.settled = true;
      });

    return this.blockerReady;
  }

  blockerSettled(): boolean {
    return this.settled;
  }

  blocking(url: string): BrowserSurfaceState["blocking"] {
    const settings = this.options.dependencies.shield.settings();

    if (this.blocker === undefined) return "unavailable";

    if (!settings.blockAds) return "off";

    return shieldPaused(url, settings.adblockAllowedHosts) ? "paused" : "on";
  }

  blockedStyles(url: string): string {
    return this.blocking(url) === "on" ? (this.blocker?.stylesFor(url) ?? "") : "";
  }

  /** Whether a guest may attach with `partition`: only the configured agent session's. */
  hosts(partition: string): boolean {
    return this.guest?.partition === partition;
  }

  /** The session every page shares, configured on first use. */
  shared(): GuestSession {
    if (this.guest !== undefined) return this.guest;
    void this.ensureBlocker();
    this.guest = {
      session: session.fromPartition(PARTITION),
      partition: PARTITION,
      trustedCertificateHosts: new Set(),
    };
    this.configure(this.guest);

    return this.guest;
  }

  private configure(guestSession: GuestSession): void {
    const { dependencies, downloads, surface: surfaceFor, publish } = this.options;
    const guest = guestSession.session;

    guest.setUserAgent(guestUserAgent());
    guest.setSpellCheckerEnabled(false);
    guest.registerPreloadScript({ type: "frame", filePath: dependencies.pagePreload });

    guest.setPermissionRequestHandler((contents, permission, callback) => {
      const allowed = permissionAllowed(permission);

      if (!allowed) {
        const surface = surfaceFor(contents.id);

        if (surface !== undefined && !surface.deniedPermissions.has(permission)) {
          surface.deniedPermissions.add(permission);
          publish(surface);
        }
      }

      callback(allowed);
    });
    guest.setPermissionCheckHandler((_contents, permission) => permissionAllowed(permission));

    guest.on("will-download", (event, item, contents) => {
      const surface = surfaceFor(contents.id);

      if (
        surface === undefined ||
        !followsTabPolicy(surface) ||
        countHolders(surface, "session") > 0
      ) {
        event.preventDefault();

        return;
      }

      downloads.start(surface, item);
    });

    guest.webRequest.onBeforeRequest((details, callback) => {
      const surface =
        details.webContentsId === undefined ? undefined : surfaceFor(details.webContentsId);

      const blocking = this.blocking(liveGuest(surface)?.getURL() ?? "");

      if (this.blocker !== undefined && blocking === "on") {
        const decision = this.blocker.decide(details);

        if (decision.kind !== "allow") {
          if (surface !== undefined) surface.blocked += 1;

          callback(decision.kind === "block" ? { cancel: true } : { redirectURL: decision.url });

          return;
        }
      }

      callback({});
    });

    guest.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, "Sec-GPC": "1" } });
    });
  }
}
