export interface QuitPorts {
  /** Whether the server outlives this quit: it isn't the app's, or the app comes back updated. */
  readonly keepsServer: () => boolean;
  /** Stops the server unless that loses unsaved text. Resolves to whether it stopped. */
  readonly stopIfSaved: () => Promise<boolean>;
  readonly mayDropChanges: () => Promise<boolean>;
  readonly stopServer: () => Promise<void>;
  readonly quit: () => void;
}

/**
 * For `before-quit`: the returned function says whether to hold the quit back, and quits again
 * once the server has stopped.
 */
export function quitWithServer(ports: QuitPorts): () => boolean {
  let stage: "open" | "stopping" | "stopped" = "open";

  const leave = async (): Promise<void> => {
    if (!(await ports.stopIfSaved())) {
      if (!(await ports.mayDropChanges())) {
        stage = "open";

        return;
      }
      await ports.stopServer();
    }
    stage = "stopped";
    ports.quit();
  };

  return () => {
    if (stage === "stopped" || ports.keepsServer()) return false;
    if (stage === "open") {
      stage = "stopping";
      void leave();
    }

    return true;
  };
}
