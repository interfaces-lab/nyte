export function returnedDraft(current: string, sent: string): string {
  return current.trim() === "" ? sent : `${sent}\n\n${current}`;
}

/**
 * The draft once the host holds `sent`: what was typed after it while it was sending, or the
 * draft as it is when it no longer starts with what was sent.
 */
export function clearedDraft(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}
