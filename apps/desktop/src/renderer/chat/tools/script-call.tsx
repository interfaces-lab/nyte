import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { IconName } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import type { ToolClass, ToolMessage } from "@nyte-ai/sdk/view";
import { ToolCard, ToolMark, ToolVerb, brandName } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";
import { readMcpCall, toolFacts, transcriptSlot } from "@nyte-ai/sdk/view";
import { ToolImages, toolImages } from "./tool-images.tsx";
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
  custom: "bolt",
} as const satisfies Readonly<Record<ToolClass["kind"], IconName>>;

export function ScriptCallView({
  message,
  calls,
}: {
  readonly message: ToolMessage;
  readonly calls: readonly ToolMessage[];
}): ReactElement {
  const [open, setOpen] = useState(false);
  const code = useFullInput(message, open)?.["code"];
  const { status, running } = toolFacts(message);
  const more = message.moreCalls ?? 0;
  const count = calls.length + more;
  const images = toolImages(message);
  const rows = calls.filter((call) => transcriptSlot(call).kind !== "agents");

  const places = [...new Set(calls.map((call) => callName(call).place))].filter(
    (place) => place !== undefined,
  );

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

function ScriptCallRow({ call }: { readonly call: ToolMessage }): ReactElement {
  const { status, running, output } = toolFacts(call);
  const name = callName(call);
  const args = call.state.args;

  return (
    <div {...props(toolCardStyles.stack)}>
      <div {...props(toolCardStyles.line)}>
        <ToolMark
          brand={name.server}
          icon={name.server === undefined ? CLASS_ICONS[call.state.class.kind] : "mcp"}
          running={running}
        />
        <span {...props(toolCardStyles.subject)}>{name.title}</span>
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

function callName(call: ToolMessage) {
  const mcp = readMcpCall(
    call.state.name,
    call.state.class.kind === "custom" ? call.state.class.label : "",
  );

  return mcp === null
    ? { title: call.state.name, server: undefined, place: undefined }
    : { title: mcp.title, server: mcp.server, place: brandName(mcp.server) };
}
