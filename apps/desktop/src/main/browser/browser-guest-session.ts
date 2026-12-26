import { app, session } from "electron";
import type { BrowserSurfaceState } from "../../shared/browser-contract.ts";
import { mayLoad, PREVIEW_SCHEME } from "../../shared/file-preview.ts";
import { loadBlocker, shieldPaused } from "./adblock.ts";
import type { Blocker } from "./adblock.ts";
import type { BrowserDownloads } from "./browser-downloads.ts";
import { permissionAllowed } from "./browser-policy.ts";
import { followsTabPolicy, liveGuest, mayDownload } from "./browser-surface.ts";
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

  hosts(partition: string): boolean {
    return this.guest?.partition === partition;
  }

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

  release(): void {
    const guest = this.guest?.session;

    if (guest === undefined) return;
    this.guest = undefined;
    guest.off("will-download", this.download);
    guest.setPermissionRequestHandler(null);
    guest.setPermissionCheckHandler(null);
    guest.protocol.unhandle(PREVIEW_SCHEME);
    guest.webRequest.onBeforeRequest(null);
    guest.webRequest.onBeforeSendHeaders(null);
  }

  private readonly download = (
    event: Electron.Event,
    item: Electron.DownloadItem,
    contents: Electron.WebContents,
  ): void => {
    const surface = this.options.surface(contents.id);

    if (surface === undefined) {
      event.preventDefault();

      return;
    }
    const url = item.getURL();
    const allowed = mayDownload(surface, { url, clicked: item.hasUserGesture(), at: Date.now() });

    surface.allowedDownload = undefined;

    if (!allowed) {
      event.preventDefault();
      surface.downloadBlocked = true;

      if (followsTabPolicy(surface)) this.options.downloads.block(surface, item);

      return;
    }

    this.options.downloads.start(surface, item);
  };

  private configure(guestSession: GuestSession): void {
    const { dependencies, surface: surfaceFor, publish } = this.options;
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

    guest.protocol.handle(PREVIEW_SCHEME, dependencies.preview);
    guest.on("will-download", this.download);

    guest.webRequest.onBeforeRequest((details, callback) => {
      if (details.url.startsWith(`${PREVIEW_SCHEME}:`)) {
        const from = details.initiatorOrigin;

        callback({ cancel: from !== undefined && !mayLoad(details.url, from) });

        return;
      }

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
