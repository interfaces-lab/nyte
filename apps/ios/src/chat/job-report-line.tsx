import type { JobId } from "@nyte-ai/sdk";
import { css, html } from "react-strict-dom";
import { Inset } from "../ui/layout.tsx";
import { space } from "../ui/theme.ts";
import { useActiveChat } from "./active-chat.tsx";
import { ToolOutput } from "./tool-output.tsx";
import { WorkLineBody } from "./work-line.tsx";

/**
 * A background job's report as one muted line, "Done dev-server", with what it printed last
 * folded under it, as the desktop draws it. Once the host has forgotten the job, the report's own
 * first line stands in, as "Job dev-server exited with code 0."
 */
export function JobReportLine({ job, text }: { job: JobId; text: string }) {
  const background = useActiveChat().chat.view?.background;
  const item = background?.find((entry) => entry.kind === "job" && entry.id === job);
  const [headline = "", ...rest] = text.split("\n");
  const output = rest.join("\n").trim();
  const failed = item?.state === "failed";
  const outcome = failed ? "Failed" : "Done";

  return (
    <Inset>
      <html.div style={styles.report}>
        <WorkLineBody
          words={{
            tone: failed ? "failed" : "done",
            lead: item === undefined ? headline : outcome,
            detail: item?.title,
            note: undefined,
          }}
          pressed={false}
        />
        {output === "" ? null : <ToolOutput command={undefined} text={output} tail />}
      </html.div>
    </Inset>
  );
}

const styles = css.create({
  report: { display: "flex", flexDirection: "column", gap: space.tight },
});
