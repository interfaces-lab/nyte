/** What went wrong, to show the person: an error's message, or anything else thrown as text. */
export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
