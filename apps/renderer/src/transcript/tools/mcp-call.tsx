import { create, props } from "@stylexjs/stylex";
import { Fragment, useState } from "react";
import type { ReactElement } from "react";
import type { ApiJSONObject } from "@nyte-ai/sdk/server";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { entrySpokenText, findCallInput, formatDuration, jsonObject } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { useTranscriptScope } from "../transcript-context.tsx";
import { ToolCard, ToolMark, ToolVerb, brandName, toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome } from "./tool-line.tsx";
import { ToolOutputText, outputExcerpt } from "./tool-output.tsx";

const styles = create({
  sections: { display: "flex", flexDirection: "column", gap: space.s2, padding: space.s2 },
  section: { display: "flex", flexDirection: "column", gap: space.s1, minWidth: 0 },
  heading: { margin: 0, color: role.contentTertiary },
  fields: {
    display: "grid",
    gridTemplateColumns: "max-content minmax(0, 1fr)",
    columnGap: space.s3,
    rowGap: space.s0_5,
    margin: 0,
  },
  key: { color: role.contentTertiary },
  value: { margin: 0 },
  output: {
    maxHeight: 160,
    paddingBlock: space.s1_5,
    paddingInline: space.s2,
    overflowY: "auto",
    borderRadius: radius.indicator,
    backgroundColor: role.bgMutedTranslucent,
  },
  fact: { color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
});

export function McpCallView({
  tool,
  server,
  title,
  durationMs,
}: {
  readonly tool: StepToolData;
  readonly server: string;
  readonly title: string;
  readonly durationMs?: number;
}): ReactElement {
  const scope = useTranscriptScope();
  const [loadedInput, setLoadedInput] = useState<ApiJSONObject | undefined>(undefined);
  const [loadedOutput, setLoadedOutput] = useState<string | undefined>(undefined);

  const { status } = tool;
  const running = status.tense === "running";
  const args = loadedInput ?? tool.input;
  const output = (
    loadedOutput ??
    (entrySpokenText(tool.resultEntry) || tool.step.text || "")
  ).trimEnd();

  const handleOpenChange = (open: boolean): void => {
    if (!open || scope === undefined) return;

    if (args === undefined) {
      void scope.readEntry(tool.step.entry).then((entry) => {
        if (entry === undefined) return;
        const found = findCallInput(tool.step, new Map([[entry.id, entry]]));

        if (found !== undefined) setLoadedInput(found);
      });
    }

    if (
      loadedOutput === undefined &&
      tool.step.clipped !== undefined &&
      tool.step.clipped > 0 &&
      tool.step.result !== undefined
    ) {
      void scope.readEntry(tool.step.result).then((entry) => {
        if (entry !== undefined) setLoadedOutput(entrySpokenText(entry));
      });
    }
  };

  return (
    <ToolCard
      label={`${title} in ${brandName(server)}`}
      mark={<ToolMark brand={server} icon="mcp" running={running} />}
      onOpenChange={handleOpenChange}
      title={
        <>
          <ToolVerb running={running}>{running ? "Running" : "Ran"}</ToolVerb>
          <span {...props(toolCardStyles.subject)}>{title}</span>
          <span {...props(toolCardStyles.muted)}>in {brandName(server)}</span>
          <ToolOutcome status={status} />
        </>
      }
    >
      <div {...props(styles.sections)}>
        <section {...props(styles.section)}>
          <h4 {...props(text.sm, styles.heading)}>Input</h4>
          {jsonObject(args) ? (
            <dl {...props(text.sm, styles.fields)}>
              {Object.entries(args).map(([key, value]) => (
                <Fragment key={key}>
                  <dt {...props(toolCardStyles.mono, styles.key)}>{key}</dt>
                  <dd {...props(toolCardStyles.mono, styles.value)}>{JSON.stringify(value)}</dd>
                </Fragment>
              ))}
            </dl>
          ) : (
            <pre {...props(toolCardStyles.mono)}>{args === undefined ? "{}" : JSON.stringify(args)}</pre>
          )}
        </section>
        {output !== "" && (
          <section {...props(styles.section)}>
            <h4 {...props(text.sm, styles.heading)}>
              {status.tone === "failure" ? "Error" : "Output"}
            </h4>
            <div
              role="region"
              aria-label="Tool output"
              data-nyte-scrollport
              {...props(toolCardStyles.mono, styles.output)}
            >
              <ToolOutputText raw={output} excerpt={outputExcerpt(output)} />
            </div>
            {durationMs !== undefined && (
              <span {...props(text.xs, styles.fact)}>{formatDuration(durationMs)}</span>
            )}
          </section>
        )}
      </div>
    </ToolCard>
  );
}
