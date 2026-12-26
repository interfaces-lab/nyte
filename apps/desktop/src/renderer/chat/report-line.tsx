import { create, props } from "@stylexjs/stylex";
import { useContext } from "react";
import type { ReactElement } from "react";
import { taskLabel } from "@nyte-ai/sdk/view";
import type { MessageSource } from "@nyte-ai/sdk/view";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { media, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { SubagentsContext } from "./tools/subagent-call.tsx";
import { toolLineStyles } from "./tools/tool-line.tsx";
import { useTranscriptScope } from "./transcript-context.ts";

export type Waiting = "next" | "held";

type Report = Extract<MessageSource, { readonly kind: "report" }>;

const styles = create({
  failed: { flexShrink: 0, color: role.contentSecondary },
  detailsRow: { display: "flex", alignItems: "center", gap: space.s1 },
  agent: { minWidth: 0, maxWidth: "100%" },
  agentButton: {
    display: "inline-block",
    flex: "0 1 auto",
    alignSelf: "auto",
    borderRadius: radius.indicator,
    textDecorationLine: "underline",
    textDecorationColor: {
      default: "transparent",
      ":hover": { [media.hover]: "currentColor" },
      ":focus-visible": "currentColor",
    },
    transitionProperty: "text-decoration-color",
    transitionDuration: {
      default: motion.durationFast,
      ":hover": { [media.hover]: "0s" },
      ":focus-visible": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  agentIcon: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "1em",
    height: "1em",
    verticalAlign: "-0.0714em",
    marginInlineEnd: "0.2857em",
    userSelect: "none",
  },
});

function reportWord(end: Report["end"]): string {
  switch (end) {
    case "failed":
      return taskLabel("failed");
    case "stopped":
      return "Stopped";
    case "completed":
    case undefined:
      return taskLabel("done");
  }
}

function EndWord({ end }: { readonly end: Report["end"] }): ReactElement {
  return (
    <span {...props(end === "failed" ? [intent.danger, styles.failed] : toolLineStyles.action)}>
      {reportWord(end)}
    </span>
  );
}

function WaitingNote({ waiting }: { readonly waiting: Waiting | undefined }): ReactElement | null {
  switch (waiting) {
    case "held":
      return (
        <span {...props(intent.warning, toolLineStyles.outcome)}>
          · Held until your next message
        </span>
      );
    case "next":
      return <span {...props(toolLineStyles.outcome)}>· Lands at the next response</span>;
    case undefined:
      return null;
  }
}

export function ReportLine({
  source,
  waiting,
}: {
  readonly source: Exclude<MessageSource, { readonly kind: "owner" | "agent" }>;
  readonly waiting?: Waiting;
}): ReactElement {
  const parent = useTranscriptScope()?.chatId;
  const subagents = useContext(SubagentsContext);
  const open = subagents?.open;

  if (source.kind === "answer") {
    return (
      <div {...props(toolLineStyles.line)}>
        <span {...props(toolLineStyles.action)}>Answered</span>
        <span {...props(toolLineStyles.details)}>{source.question}</span>
        <span {...props(toolLineStyles.outcome)}>· after the agent moved on</span>
        <WaitingNote waiting={waiting} />
      </div>
    );
  }

  if (source.kind === "job") {
    return (
      <div {...props(toolLineStyles.line)}>
        <EndWord end={source.end} />
        <span {...props(truncate, toolLineStyles.details)}>{source.command}</span>
        <WaitingNote waiting={waiting} />
      </div>
    );
  }

  const agent = subagents?.family.rows.find((row) => row.id === source.from);
  const name = (
    <>
      <span aria-hidden="true" {...props(styles.agentIcon)}>
        <Icon name="agent" size="sm" />
      </span>
      {agent?.title ?? "Subagent"}
    </>
  );

  return (
    <div
      {...props(
        toolLineStyles.line,
        parent !== undefined && open !== undefined && toolLineStyles.clickable,
      )}
    >
      <EndWord end={source.end} />
      <span {...props(toolLineStyles.details, styles.detailsRow)}>
        {parent === undefined || open === undefined ? (
          <span {...props(truncate, styles.agent)}>{name}</span>
        ) : (
          <Row.Primary
            onClick={() => open(source.from, parent, agent)}
            xstyle={[truncate, styles.agent, styles.agentButton, focus.ring]}
          >
            {name}
          </Row.Primary>
        )}
      </span>
      <WaitingNote waiting={waiting} />
    </div>
  );
}
