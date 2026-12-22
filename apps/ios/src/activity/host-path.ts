// WARNING: the Live Activity's entry imports this, so it must stay free of React Native and app modules.

export function hostPath(server: string, path = ""): string {
  const host = `host/${encodeURIComponent(server)}`;

  return path === "" ? host : `${host}/${path}`;
}

export function chatPath(server: string, chat: string): string {
  return hostPath(server, `chat/${encodeURIComponent(chat)}`);
}
