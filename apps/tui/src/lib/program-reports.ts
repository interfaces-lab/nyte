import { CLEARED, encode } from "./program-status.ts";
import type { ProgramStatus } from "./program-status.ts";
import { encodeResume, sameResume } from "./program-resume.ts";
import type { ResumeReport } from "./program-resume.ts";

export interface ProgramReports {
  status(status: ProgramStatus): void;
  resume(report: ResumeReport): void;
  /**
   * The terminal is ours again, after a stop or a child that drew on it. Another
   * program's reports may have replaced ours meanwhile, so both go out again.
   */
  regained(): void;
  /**
   * The program is exiting. Only an exit the user chose clears the resume record:
   * SIGHUP, SIGTERM, a lost terminal and a crash are when the record is needed.
   */
  end(how: "user" | "other"): void;
}

export interface ProgramReportsOptions {
  write(bytes: string): void;
  readonly token: string | null;
  readonly pid: number;
  readonly windows: boolean;
  /**
   * Wall-clock milliseconds, the same clock the terminal reads. A report is never dated
   * before the last one sent, because a terminal ignores a report older than the last it took.
   */
  now(): number;
}

export function createProgramReports(options: ProgramReportsOptions): ProgramReports {
  let status: string | null = null;
  let resume: ResumeReport | null = null;
  let stamped = 0;
  let ended = false;

  const sendResume = (report: ResumeReport): void => {
    if (options.token === null) return;
    stamped = Math.max(stamped, Math.floor(options.now() / 1000));

    const stamp = {
      pid: options.pid,
      time: stamped,
      token: options.token,
      windows: options.windows,
    };

    const encoded = encodeResume(report, stamp) ?? encodeResume({ kind: "clear" }, stamp);

    if (encoded !== null) options.write(encoded);
  };

  return {
    status(next) {
      const encoded = encode(next);

      if (ended || encoded === status) return;
      status = encoded;
      options.write(encoded);
    },
    resume(next) {
      if (ended || sameResume(resume, next)) return;
      resume = next;
      sendResume(next);
    },
    regained() {
      if (ended) return;

      if (status !== null) options.write(status);

      if (resume?.kind === "command") sendResume(resume);
    },
    end(how) {
      if (ended) return;
      ended = true;

      try {
        if (status !== null) options.write(CLEARED);

        if (how === "user" && resume?.kind === "command") sendResume({ kind: "clear" });
      } catch {}
    },
  };
}
