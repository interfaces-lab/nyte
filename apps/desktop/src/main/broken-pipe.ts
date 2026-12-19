/**
 * Keeps the app alive when the reader of `stream` has gone, for example when the terminal that
 * launched it closes. Writes then fail with `EPIPE`, which would otherwise crash the main process
 * as an uncaught error. Any other write error is still thrown.
 */
export function surviveClosedPipe(stream: {
  on(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
}): void {
  stream.on("error", (error) => {
    if (error.code !== "EPIPE") throw error;
  });
}
