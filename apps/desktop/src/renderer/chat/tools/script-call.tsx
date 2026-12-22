import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { IconName } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import type { ToolClass, ToolPart } from "@nyte-ai/sdk/view";
import { ToolCard, ToolMark, ToolVerb, brandName } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";
import { toolFacts, transcriptSlot } from "@nyte-ai/sdk/view";
import { ToolImages } from "./tool-images.tsx";
import { useFullInput } from "./use-full-input.ts";

const styles = create({
  calls: {
    display: "flex",
    flexDirection: "column",
    paddingBlock: space.s1,
    paddingInline: space.s2,
  },
  code: { paddingBlock: space.s2, paddingInline: space.s2, overflowX: "auto", whiteSpace: "pre" },
});

const CLASS_ICONS = {
  read: "file-text",
  list: "folder",
  search: "search",
  edit: "pencil",
  shell: "console",
  delegate: "agent",
  script: "script",
  mcp: "mcp",
  custom: "bolt",
} as const satisfies Readonly<Record<Exclude<ToolClass["kind"], "pending">, IconName>>;

/**
 * A script the agent ran as a card that counts the tool calls it made and the MCP servers they
 * reached. `calls` are the calls listed in its preview. The card opens to the script's code.
 */
export function ScriptCallView({
  call,
  calls,
}: {
  readonly call: ToolPart;
  readonly calls: readonly ToolPart[];
}): ReactElement {
  const [open, setOpen] = useState(false);
  const code = useFullInput(call, open)?.["code"];
  const { status, running } = toolFacts(call);
  const more = call.step?.more_calls ?? 0;
  const count = calls.length + more;
  const images = call.images;
  const rows = calls.filter((call) => transcriptSlot(call).kind !== "agents");

  const places = [
    ...new Set(
      calls.flatMap((call) => (call.class.kind === "mcp" ? [brandName(call.class.server)] : [])),
    ),
  ];

  return (
    <ToolCard
      label="Script"
      mark={<ToolMark icon="script" />}
      onOpenChange={setOpen}
      title={
        <>
          <ToolVerb running={running}>{running ? "Running script" : "Ran script"}</ToolVerb>
          {count > 0 && (
            <span {...props(toolCardStyles.muted)}>
              {count} {count === 1 ? "call" : "calls"}
              {places.length > 0 && ` in ${places.join(", ")}`}
            </span>
          )}
          <ToolOutcome status={status} />
        </>
      }
      preview={
        rows.length === 0 && images.length === 0 ? undefined : (
          <div {...props(styles.calls, hairline.blockStart)}>
            {rows.map((call) => (
              <ScriptCallRow key={call.id} call={call} />
            ))}
            {more > 0 && <span {...props(text.sm, toolCardStyles.muted)}>+{more} more</span>}
            <ToolImages images={images} />
          </div>
        )
      }
    >
      <pre {...props(toolCardStyles.mono, styles.code)}>{typeof code === "string" && code}</pre>
    </ToolCard>
  );
}

function ScriptCallRow({ call }: { readonly call: ToolPart }): ReactElement {
  const { status, running, output } = toolFacts(call);
  const called = call.class;
  const args = call.args;

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark
          brand={called.kind === "mcp" ? called.server : undefined}
          icon={CLASS_ICONS[called.kind === "pending" ? called.tool : called.kind]}
          running={running}
        />
        <span {...props(toolCardStyles.subject)}>
          {called.kind === "mcp" ? called.title : call.name}
        </span>
        {args !== null && (
          <span {...props(toolCardStyles.muted)}>
            {Object.values(args)
              .map((value) => JSON.stringify(value))
              .join(" · ")}
          </span>
        )}
        <ToolOutcome status={status} />
      </div>
      {status.tone === "failure" && (
        <p {...props(text.sm, toolCardStyles.failure, toolCardStyles.hang)}>{output}</p>
      )}
    </div>
  );
}
