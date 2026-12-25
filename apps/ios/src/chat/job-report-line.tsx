import { Pressable } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { css, html } from "react-strict-dom";
import type { IdRun } from "@nyte-ai/sdk/server";
import { taskEnded, terminalText } from "@nyte-ai/sdk/view";
import type { JobTask } from "@nyte-ai/sdk/view";
import { useConnection, useHost } from "../computers/host-context.tsx";
import { openTerminal } from "../terminal/terminal-actions.ts";
import { Card } from "../ui/card.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Inset } from "../ui/layout.tsx";
import { Disclosure } from "../ui/row.tsx";
import { StatusGlyph } from "../ui/status-glyph.tsx";
import { space, textStyles, textTones } from "../ui/theme.ts";
import { BlockRow, BlockRule } from "./block-row.tsx";
import { useChatTasks } from "./chat-tasks.tsx";
import { ToolOutput } from "./tool-output.tsx";
import { Text } from "@nyte-ai/ui/text";

export function JobReportLine({ run }: { run: IdRun }) {
  const jobs = useChatTasks().jobs.filter((job) => job.run === run && taskEnded(job.state));

  if (jobs.length === 0) return null;

  return (
    <Inset>
      <Card tone="block" inset="none">
        <html.div style={styles.reports}>
          {jobs.map((job, index) => (
            <JobReport key={job.id} job={job} ruled={index < jobs.length - 1} />
          ))}
        </html.div>
      </Card>
    </Inset>
  );
}

function JobReport({ job, ruled }: { job: JobTask; ruled: boolean }) {
  const output = useJobOutput(job);
  const failed = job.state === "failed";
  const lead = failed ? "Failed" : job.stopped ? "Stopped" : "Done";
  const terminal = job.terminal;
  const head = (pressed: boolean) => (
    <BlockRow
      mark={
        !failed && job.stopped ? (
          <Glyph name="stop.circle" size="activity" />
        ) : (
          <StatusGlyph status={failed ? "failed" : "finished"} size="activity" />
        )
      }
      trailing={terminal === undefined ? null : <Disclosure />}
      pressed={pressed}
    >
      <html.span style={[textStyles.content, styles.line]}>
        <html.span style={textTones[failed ? "errorInk" : "secondaryLabel"]}>{lead}</html.span>
        {` · ${job.title}`}
      </html.span>
      {job.exit === undefined ? null : (
        <Text size="base" tone="secondary" tabular>
          {job.exit}
        </Text>
      )}
    </BlockRow>
  );

  return (
    <html.div style={styles.report}>
      {terminal === undefined ? (
        head(false)
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[lead, job.title, job.exit].filter(Boolean).join(" ")}
          accessibilityHint="Open terminal"
          onPress={() => openTerminal(terminal.id)}
        >
          {({ pressed }) => head(pressed)}
        </Pressable>
      )}
      {output === "" ? null : (
        <html.div style={styles.output}>
          <ToolOutput command={undefined} text={output} tail surface="block" />
        </html.div>
      )}
      {ruled ? <BlockRule /> : null}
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
  reports: { display: "flex", flexDirection: "column", paddingBlock: space.tight },
  report: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    paddingBottom: space.control,
  },
  line: { fontVariant: "tabular-nums", textAlign: "start" },
  output: { paddingInline: space.slot },
});
