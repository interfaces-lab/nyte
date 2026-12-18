import type { Session } from "electron";

const APP_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-sanitized-write", "fullscreen"]);

/**
 * Lets the app's own windows have what they use, copying and full screen, and nothing else.
 * Chromium grants what no handler answers, `openExternal` included, which would hand a navigation
 * to the OS; links go out through `shell.openExternal` alone.
 */
export function guardAppSession(
  session: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">,
): void {
  session.setPermissionRequestHandler((_contents, permission, answer) =>
    answer(APP_PERMISSIONS.has(permission)),
  );
  session.setPermissionCheckHandler((_contents, permission) => APP_PERMISSIONS.has(permission));
}
