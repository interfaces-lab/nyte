export function surviveClosedPipe(stream: {
  on(event: "error", listener: (error: NodeJS.ErrnoException) => void): unknown;
}): void {
  stream.on("error", (error) => {
    if (error.code !== "EPIPE") throw error;
  });
}
