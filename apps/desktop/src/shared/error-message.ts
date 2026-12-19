/**
 * Turns anything thrown into text to show the person: an `Error`'s message, or the thrown value
 * converted to a string.
 */
export function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
