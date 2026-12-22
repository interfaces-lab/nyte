export interface QuitPorts {
  /** Resolves to false when the owner would rather stay than lose unsaved text. */
  readonly stopServer: () => Promise<boolean>;
  /** Installs a downloaded update, if quitting does that. A second quit doesn't wait for it. */
  readonly installUpdate: () => Promise<void>;
  readonly quit: () => void;
}

export interface QuitWithServer {
  /** For `before-quit`: whether to hold the quit back. It quits again once the server has stopped. */
  readonly holds: () => boolean;
  /**
   * Quits with `quit` and leaves the server running, because Nyte opens again by itself. Returns
   * false, without quitting, once the owner is quitting Nyte.
   */
  readonly comeBack: (quit: () => void) => boolean;
}

export function quitWithServer(ports: QuitPorts): QuitWithServer {
  let stage: "open" | "stopping" | "leaving" = "open";

  const stop = async (): Promise<void> => {
    if (!(await ports.stopServer())) {
      stage = "open";

      return;
    }
    stage = "leaving";
    await ports.installUpdate();
    ports.quit();
    stage = "open";
  };

  return {
    holds: () => {
      if (stage === "leaving") return false;
      if (stage === "open") {
        stage = "stopping";
        void stop();
      }

      return true;
    },
    comeBack: (quit) => {
      if (stage !== "open") return false;
      stage = "leaving";

      try {
        quit();
      } catch (cause) {
        stage = "open";
        throw cause;
      }

      return true;
    },
  };
}
