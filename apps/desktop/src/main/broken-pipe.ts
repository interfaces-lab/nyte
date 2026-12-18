/**
 * Keeps the app alive when whatever read its output has gone, as when the terminal that launched
 * it closes: a write then fails with `EPIPE`, which would end main as an uncaught error. Any other
 * write error still surfaces.
 */
export function surviveClosedPipe(stream: {
  on(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
}): void {
  stream.on("error", (error) => {
    if (error.code !== "EPIPE") throw error;
  });
}
