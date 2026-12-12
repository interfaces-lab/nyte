import { app, session } from "electron";
import { permissionAllowed } from "./browser-policy.ts";
import { countHolders, followsTabPolicy } from "./browser-surface.ts";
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
  readonly surface: (webContentsId: number) => Surface | undefined;
  readonly publish: (surface: Surface) => void;
}

export class GuestSessions {
  private readonly options: GuestSessionsOptions;
  private readonly sessions = new Map<string, GuestSession>();

  constructor(options: GuestSessionsOptions) {
    this.options = options;
  }

  hosts(partition: string): boolean {
    return this.sessions.has(partition);
  }

  shared(): GuestSession {
    const existing = this.sessions.get(PARTITION);

    if (existing !== undefined) return existing;

    const guestSession: GuestSession = {
      session: session.fromPartition(PARTITION),
      partition: PARTITION,
    };

    this.configure(guestSession);
    this.sessions.set(PARTITION, guestSession);

    return guestSession;
  }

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

    guest.on("will-download", (event, _item, contents) => {
      const surface = surfaceFor(contents.id);

      if (
        surface === undefined ||
        !followsTabPolicy(surface) ||
        countHolders(surface, "session") > 0
      ) {
        event.preventDefault();
      }
    });

    guest.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({ requestHeaders: { ...details.requestHeaders, "Sec-GPC": "1" } });
    });
  }
}
