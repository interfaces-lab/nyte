import { spawn } from "@lydell/node-pty";
import type { PtyModule } from "../../src/local/process/jobs.ts";

export const nodePty: PtyModule = {
  spawn(file, args, options) {
    const term = spawn(file, [...args], options);

    return {
      pid: term.pid,
      onData: (listener) => void term.onData(listener),
      onExit: (listener) => void term.onExit(listener),
      write: (data) => term.write(Buffer.from(data)),
      resize: (columns, rows) => term.resize(columns, rows),
      kill: (signal) => term.kill(signal),
      pause: () => term.pause(),
      resume: () => term.resume(),
    };
  },
};
