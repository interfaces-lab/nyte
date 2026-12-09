import { CliRenderer, SystemClock } from "@opentui/core";
import type { CliRendererConfig, NativeSession } from "@opentui/core";

class WallClock extends SystemClock {
  override now(): number {
    return Date.now();
  }
}

export const TUI_RENDERER_CONFIG = {
  maxFps: 60,
  exitSignals: ["SIGQUIT", "SIGABRT", "SIGBUS"],
  clock: new WallClock(),
} satisfies CliRendererConfig;

/** The full-screen renderer the TUI draws on, with the terminal already set up. */
export async function openTuiRenderer(
  input: NodeJS.ReadStream,
  output: NodeJS.WriteStream,
  native: NativeSession,
): Promise<CliRenderer> {
  const renderer = new CliRenderer(input, output, output.columns || 80, output.rows || 24, {
    ...TUI_RENDERER_CONFIG,
    nativeSession: native,
    exitOnCtrlC: false,
    autoFocus: false,
    enableMouseMovement: true,
    clearOnShutdown: true,
    openConsoleOnError: false,
  });

  await renderer.setupTerminal().catch(async (cause: unknown) => {
    renderer.destroy();
    await renderer.closed.catch(() => undefined);

    throw cause;
  });

  return renderer;
}
