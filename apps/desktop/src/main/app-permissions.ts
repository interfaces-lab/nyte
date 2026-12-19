import type { Session } from "electron";

const APP_PERMISSIONS: ReadonlySet<string> = new Set(["clipboard-sanitized-write", "fullscreen"]);

/**
 * Grants the app's own windows the two permissions they use, clipboard writes and full screen, and
 * denies the rest. Without a handler Chromium grants every request, `openExternal` included, which
 * would let a page hand a link to the OS. Links leave the app through `shell.openExternal` only.
 */
export function guardAppSession(
  session: Pick<Session, "setPermissionRequestHandler" | "setPermissionCheckHandler">,
): void {
  session.setPermissionRequestHandler((_contents, permission, answer) =>
    answer(APP_PERMISSIONS.has(permission)),
  );
  session.setPermissionCheckHandler((_contents, permission) => APP_PERMISSIONS.has(permission));
}
