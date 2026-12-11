import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { entrySpokenText, jsonObject, readMcpCall, strField } from "../presentation.ts";
import type { StepToolData } from "../step-entries.ts";
import { ToolCard, ToolMark, ToolVerb, brandName, toolCardStyles } from "./tool-card.tsx";
import { ToolOutcome } from "./tool-line.tsx";

const styles = create({
  calls: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: space.s1,
    paddingInline: space.s2,
  },
  code: { paddingBlock: space.s2, paddingInline: space.s2, overflowX: "auto", whiteSpace: "pre" },
});

function callName(call: StepToolData) {
  const mcp = readMcpCall(
    call.step.name ?? "",
    call.toolClass.kind === "custom" ? call.toolClass.label : "",
  );

  return mcp === null
    ? { title: call.step.name ?? "Tool", server: undefined, place: undefined }
    : { title: mcp.title, server: mcp.server, place: brandName(mcp.server) };
}

function ScriptCallRow({ call }: { readonly call: StepToolData }): ReactElement {
  const running = call.status.tense === "running";
  const output = entrySpokenText(call.resultEntry) || call.step.text || "";
  const name = callName(call);
  const args = call.input;

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark brand={name.server} icon="mcp" running={running} />
        <span {...props(toolCardStyles.subject)}>{name.title}</span>
        {jsonObject(args) && (
          <span {...props(toolCardStyles.muted)}>
            {Object.values(args)
              .map((value) => JSON.stringify(value))
              .join(" · ")}
          </span>
        )}
        <ToolOutcome status={call.status} />
      </div>
      {call.status.tone === "failure" && (
        <p {...props(text.sm, toolCardStyles.failure, toolCardStyles.hang)}>{output}</p>
      )}
    </div>
  );
}

export function ScriptCallView({
  tool,
  calls,
}: {
  readonly tool: StepToolData;
  readonly calls: readonly StepToolData[];
}): ReactElement {
  const running = tool.status.tense === "running";
  const places = [...new Set(calls.map((call) => callName(call).place))].filter(
    (place): place is string => place !== undefined,
  );

  return (
    <ToolCard
      label="Script"
      mark={<ToolMark icon="script" />}
      title={
        <>
          <ToolVerb running={running}>{running ? "Running script" : "Ran script"}</ToolVerb>
          {calls.length > 0 && (
            <span {...props(toolCardStyles.muted)}>
              {calls.length} {calls.length === 1 ? "call" : "calls"}
              {places.length > 0 && ` in ${places.join(", ")}`}
            </span>
          )}
          <ToolOutcome status={tool.status} />
        </>
      }
      preview={
        calls.length === 0 ? undefined : (
          <div {...props(styles.calls, hairline.blockStart)}>
            {calls.map((call) => (
              <ScriptCallRow key={call.key} call={call} />
            ))}
          </div>
        )
      }
    >
      <pre {...props(toolCardStyles.mono, styles.code)}>{strField(tool.input, "code") ?? ""}</pre>
    </ToolCard>
  );
}
