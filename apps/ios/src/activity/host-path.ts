// WARNING: the Live Activity's entry imports this, so it must stay free of React Native and app modules.

/**
 * `host/<server>/<path>`: the app switches to the saved server with that id, then opens `path`.
 * A Live Activity's link is this path alone, and gets the app's own scheme.
 */
export function hostPath(server: string, path = ""): string {
  const host = `host/${encodeURIComponent(server)}`;

  return path === "" ? host : `${host}/${path}`;
}

/** Opens `chat` on `server`. */
export function chatPath(server: string, chat: string): string {
  return hostPath(server, `chat/${encodeURIComponent(chat)}`);
}
