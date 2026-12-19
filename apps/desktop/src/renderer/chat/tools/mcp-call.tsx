import { create, props } from "@stylexjs/stylex";
import { Fragment, useState } from "react";
import type { ReactElement } from "react";
import { formatStepDuration, toolFacts } from "@nyte-ai/sdk/view";
import type { ToolPart } from "@nyte-ai/sdk/view";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { ToolCard, ToolMark, ToolVerb, brandName } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolImages } from "./tool-images.tsx";
import { ToolOutcome } from "./tool-line.tsx";
import { ToolOutputText, outputExcerpt } from "./tool-output.tsx";
import { useFullInput } from "./use-full-input.ts";
import { useFullResult } from "./use-full-result.ts";

const styles = create({
  images: { paddingInline: space.s2 },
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

/**
 * A call to an MCP server's tool as a card titled with the tool's `title` and its `server`.
 * Opening it shows the arguments and the output, read in full on first open. Images the tool returned show as a preview.
 */
export function McpCallView({
  call,
  server,
  title,
}: {
  readonly call: ToolPart;
  readonly server: string;
  readonly title: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const args = Object.entries(useFullInput(call, open) ?? {});
  const { status, running, durationMs, ...facts } = toolFacts(useFullResult(call, open));
  const output = facts.output.trimEnd();
  const images = call.images;

  return (
    <ToolCard
      label={`${title} in ${brandName(server)}`}
      mark={<ToolMark brand={server} icon="mcp" running={running} />}
      onOpenChange={setOpen}
      title={
        <>
          <ToolVerb running={running}>{running ? "Running" : "Ran"}</ToolVerb>
          <span {...props(toolCardStyles.subject)}>{title}</span>
          <span {...props(toolCardStyles.muted)}>in {brandName(server)}</span>
          <ToolOutcome status={status} />
        </>
      }
      preview={
        images.length === 0 ? undefined : (
          <div {...props(styles.images, hairline.blockStart)}>
            <ToolImages images={images} />
          </div>
        )
      }
    >
      <div {...props(styles.sections)}>
        {args.length > 0 && (
          <section {...props(styles.section)}>
            <h4 {...props(text.sm, styles.heading)}>Input</h4>
            <dl {...props(text.sm, styles.fields)}>
              {args.map(([key, value]) => (
                <Fragment key={key}>
                  <dt {...props(toolCardStyles.mono, styles.key)}>{key}</dt>
                  <dd {...props(toolCardStyles.mono, styles.value)}>{JSON.stringify(value)}</dd>
                </Fragment>
              ))}
            </dl>
          </section>
        )}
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
              <span {...props(text.xs, styles.fact)}>{formatStepDuration(durationMs)}</span>
            )}
          </section>
        )}
      </div>
    </ToolCard>
  );
}
