import { execFile } from "node:child_process";

export type StopOptions = { readonly ifSaved: boolean };

const KEPT_RUNNING = 3;

/** Stops the server. Resolves to false when unsaved text kept it running. */
export function stopServer(command: string, { ifSaved }: StopOptions): Promise<boolean> {
  return new Promise((resolve, reject) => {
    execFile(command, ifSaved ? ["stop", "--if-saved"] : ["stop"], (error, _stdout, stderr) => {
      if (error === null) resolve(true);
      else if (error.code === KEPT_RUNNING) resolve(false);
      else reject(new Error(stderr.trim(), { cause: error }));
    });
  });
}
