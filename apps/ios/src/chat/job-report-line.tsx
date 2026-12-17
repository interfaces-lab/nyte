import { Pressable } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { css, html } from "react-strict-dom";
import type { IdRun } from "@nyte-ai/sdk/server";
import { taskEnded, terminalText } from "@nyte-ai/sdk/view";
import type { JobTask } from "@nyte-ai/sdk/view";
import { useConnection, useHost } from "../computers/host-context.tsx";
import { openTerminal } from "../terminal/terminal-actions.ts";
import { Inset } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useChatTasks } from "./chat-tasks.tsx";
import { ToolOutput } from "./tool-output.tsx";
import { lineHitSlop } from "./transcript-sizes.ts";
import type { WorkWords } from "./transcript-items.ts";
import { WorkLineBody } from "./work-line.tsx";

/**
 * The reports of the jobs `run`'s agent started in the background, once each has ended: one muted
 * line, "Done npm run build", with how its terminal exited under it and what it printed last folded
 * below, as the desktop draws it. The line opens the job's terminal while the server keeps it.
 */
export function JobReportLine({ run }: { run: IdRun }) {
  const jobs = useChatTasks().jobs.filter((job) => job.run === run && taskEnded(job.state));

  if (jobs.length === 0) return null;

  return (
    <Inset start="composer" end="composer">
      <html.div style={styles.reports}>
        {jobs.map((job) => (
          <JobReport key={job.id} job={job} />
        ))}
      </html.div>
    </Inset>
  );
}

function JobReport({ job }: { job: JobTask }) {
  const output = useJobOutput(job);
  const failed = job.state === "failed";
  const words: WorkWords = {
    tone: failed ? "failed" : job.stopped ? "stopped" : "done",
    lead: failed ? "Failed" : job.stopped ? "Stopped" : "Done",
    detail: job.title,
    note: job.exit,
  };
  const terminal = job.terminal;

  return (
    <html.div style={styles.report}>
      {terminal === undefined ? (
        <WorkLineBody words={words} pressed={false} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[words.lead, words.detail, words.note].filter(Boolean).join(" ")}
          accessibilityHint="Open terminal"
          hitSlop={lineHitSlop}
          onPress={() => openTerminal(terminal.id)}
        >
          {({ pressed }) => <WorkLineBody words={words} pressed={pressed} opens />}
        </Pressable>
      )}
      {output === "" ? null : <ToolOutput command={undefined} text={output} tail />}
    </html.div>
  );
}

function useJobOutput(job: JobTask): string {
  const connection = useConnection();
  const host = useHost().host.id;
  const terminal = job.terminal;
  const query = useQuery({
    queryKey: ["terminals.read", host, terminal?.id, terminal?.epoch],
    queryFn: async () =>
      terminalText(
        (
          await connection.call(
            "terminals.read",
            terminal?.epoch === undefined
              ? { id: terminal?.id ?? "" }
              : { id: terminal.id, after: 0, epoch: terminal.epoch },
          )
        ).data,
      ).trim(),
    enabled: terminal !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });

  return query.data ?? "";
}

const styles = css.create({
  reports: { display: "flex", flexDirection: "column", gap: space.control },
  report: { display: "flex", flexDirection: "column", gap: space.tight },
});
