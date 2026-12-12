import { create, props } from "@stylexjs/stylex";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { IconName } from "@nyte-ai/ui/icon";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useTranscriptScope } from "../transcript-context.ts";
import type { ToolClass } from "../work-to-messages.ts";
import { ToolCard, ToolMark, ToolVerb, brandName } from "./tool-card.tsx";
import { toolCardStyles } from "./tool-card.stylex.ts";
import { ToolOutcome } from "./tool-line.tsx";
import { toolFacts } from "./tool-facts.ts";
import { ToolImages, toolImages } from "./tool-images.tsx";
import { readMcpCall } from "./tool-words.ts";
import type { ToolMessage } from "./tool-words.ts";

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
  const source = useScriptSource(message, open);
  const { status, running } = toolFacts(message);
  const more = message.moreCalls ?? 0;
  const count = calls.length + more;
  const images = toolImages(message);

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
        calls.length === 0 && images.length === 0 ? undefined : (
          <div {...props(styles.calls, hairline.blockStart)}>
            {calls.map((call) => (
              <ScriptCallRow key={call.id} call={call} />
            ))}
            {more > 0 && <span {...props(text.sm, toolCardStyles.muted)}>+{more} more</span>}
            <ToolImages images={images} />
          </div>
        )
      }
    >
      <pre {...props(toolCardStyles.mono, styles.code)}>{source}</pre>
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

function useScriptSource(message: ToolMessage, open: boolean): string | undefined {
  const scope = useTranscriptScope();
  const [read, setRead] = useState<string>();
  const shown = message.state.args?.["code"];
  const entry = message.entry;
  const reads = open && typeof shown !== "string";
  const call = message.state.call.replace(/^call:/u, "");

  // oxlint-disable-next-line nyte-code/no-direct-effect -- reads the whole source once the card opens
  useEffect(() => {
    if (!reads || scope === undefined || entry === undefined) return;

    void scope.readEntry(entry).then(
      (held) => {
        const part = held.message.parts.find(
          (made) => made.type === "tool_call" && made.id === call,
        );
        const code = part?.input?.["code"];

        if (typeof code === "string") setRead(code);
      },
      () => undefined,
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- an entry never changes, so its id names the read
  }, [reads, scope, entry]);

  return typeof shown === "string" ? shown : read;
}
