export interface QuitPorts {
  readonly stopServer: () => Promise<boolean>;
  readonly failed: (cause: unknown) => void;
  readonly installUpdate: () => Promise<void>;
  readonly quit: () => void;
}

export interface QuitWithServer {
  readonly holds: () => boolean;
  readonly comeBack: (quit: () => void) => boolean;
  readonly going: () => boolean;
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
    going: () => stage !== "open",
    holds: () => {
      if (stage === "leaving") return false;
      if (stage === "open") {
        stage = "stopping";
        stop().catch((cause: unknown) => {
          stage = "open";
          ports.failed(cause);
        });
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
