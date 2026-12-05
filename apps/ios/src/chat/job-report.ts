import type { HeadView } from "@nyte-ai/sdk/client";
import type { WorkWords } from "./work-words.ts";

type BackgroundItem = HeadView["background"][number];

/** A background job's report as a transcript line draws it, and the output under it. */
export interface JobReport {
  readonly words: WorkWords;
  /** What the job printed last, as the host relayed it; empty when it printed nothing. */
  readonly output: string;
}

const HEADLINE =
  /^Job (?<name>.+?) (?<how>exited with code \S+|ended \((?<reason>[^)]+)\) with code \S+|was lost with the host)\.$/u;

/**
 * "Done dev-server" or "Failed pnpm test", as the desktop draws a job's report, rather than the
 * report's raw text. The host's background item names the job and says how it ended; without one,
 * the report's own first line does. A stop someone asked for is done, not failed.
 */
export function jobReport(text: string, item: BackgroundItem | undefined): JobReport {
  const [headline = "", ...rest] = text.split("\n");
  const parsed = HEADLINE.exec(headline.trim())?.groups;
  const failed = item === undefined ? headlineFailed(parsed) : item.state === "failed";
  const title = item?.title ?? parsed?.name ?? headline.trim();

  return {
    words: {
      tone: failed ? "failed" : "done",
      lead: failed ? "Failed" : "Done",
      detail: title === "" ? undefined : title,
      note: undefined,
    },
    output: rest
      .join("\n")
      .replace(/^\s*\n/u, "")
      .trimEnd(),
  };
}

function headlineFailed(parsed: Record<string, string> | undefined): boolean {
  if (parsed === undefined) return false;

  if (parsed.reason !== undefined) return parsed.reason !== "terminated";

  return parsed.how !== "exited with code 0";
}
