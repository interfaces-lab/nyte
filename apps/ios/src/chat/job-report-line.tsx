import type { JobId } from "@nyte-ai/sdk";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { jobReport } from "./job-report.ts";
import { ToolOutput } from "./tool-output.tsx";
import { WorkLineBody } from "./work-line.tsx";

/**
 * A background job's report as one muted line, "Done dev-server", with what it printed last
 * folded under it, as the desktop draws it.
 */
export function JobReportLine({ job, text }: { job: JobId; text: string }) {
  const background = useActiveChat().chat.view?.background;
  const item = background?.find((entry) => entry.kind === "job" && entry.id === job);
  const report = jobReport(text, item);

  return (
    <Inset>
      <html.div style={styles.report}>
        <WorkLineBody words={report.words} pressed={false} />
        {report.output === "" ? null : <ToolOutput command={undefined} text={report.output} tail />}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  report: { display: "flex", flexDirection: "column", gap: space.tight },
});
