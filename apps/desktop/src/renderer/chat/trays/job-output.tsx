import type { Connection } from "@nyte-ai/sdk/connect";
import type { Params, TerminalsOutput, TerminalsTerminal } from "@nyte-ai/sdk/server";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { tray } from "../../theme/schema.stylex.ts";

const KEPT_BYTES = 256 * 1024;

const styles = create({
  scroll: {
    flex: 1,
    minHeight: 0,
    overflow: "auto",
    overscrollBehavior: "contain",
    paddingBlock: space.s2,
    paddingInline: tray.paddingInline,
  },
  output: {
    margin: 0,
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  note: { color: role.contentTertiary },
});

const ESCAPES =
  // oxlint-disable-next-line no-control-regex -- terminal escape sequences start with ESC
  /\u001B\][\s\S]*?(?:\u0007|\u001B\\)|\u001B\[[0-?]*[ -/]*[@-~]|\u001B[()][0-9A-Za-z]|\u001B[@-Z\\-_]/gu;

// oxlint-disable-next-line no-control-regex -- the control characters a plain view drops
const CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F]/gu;

/**
 * A terminal's output as plain text: escape sequences and control characters dropped, and a line
 * rewritten with carriage returns, as a progress bar does, kept as it was last written.
 */
export function terminalText(raw: string): string {
  return raw
    .replaceAll(ESCAPES, "")
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => line.split("\r").findLast((part) => part.length > 0) ?? "")
    .join("\n")
    .replaceAll(CONTROLS, "");
}

function followOutput(
  connection: Pick<Connection, "watch">,
  params: Params<"terminals.attach">,
  onOutput: (event: TerminalsOutput) => void,
  onError: (message: string) => void,
): () => void {
  const controller = new AbortController();

  void (async () => {
    try {
      for await (const event of connection.watch("terminals.attach", params, {
        signal: controller.signal,
      })) {
        onOutput(event);
      }
    } catch (cause: unknown) {
      if (controller.signal.aborted) return;
      onError(cause instanceof Error ? cause.message : String(cause));
    }
  })();

  return () => controller.abort();
}

interface Output {
  readonly key: string;
  readonly raw: string;
  readonly cut: boolean;
  readonly error?: string;
}

const EMPTY_OUTPUT = (key: string): Output => ({ key, raw: "", cut: false });

/**
 * Follows a job's terminal with `terminals.attach` from its first byte the server still keeps, and
 * shows it as plain text, following the end while the view is scrolled to it.
 */
export function JobOutput({
  connection,
  terminal,
  fallback,
}: {
  readonly connection: Pick<Connection, "watch">;
  readonly terminal: TerminalsTerminal | undefined;
  readonly fallback?: string;
}): ReactElement {
  const id = terminal?.id;
  const epoch = terminal?.epoch;
  const streamKey = `${id ?? ""}:${String(epoch ?? "")}`;
  const [output, setOutput] = useState<Output>(() => EMPTY_OUTPUT(streamKey));
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const currentOutput = output.key === streamKey ? output : EMPTY_OUTPUT(streamKey);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Follows the terminal's output stream for as long as the view shows it.
  useEffect(() => {
    if (id === undefined) return undefined;

    return followOutput(
      connection,
      epoch === undefined ? { id } : { id, after: 0, epoch },
      (event) =>
        setOutput((previous) => {
          const base = previous.key === streamKey ? previous : EMPTY_OUTPUT(streamKey);
          const raw = event.reset === true ? event.data : base.raw + event.data;
          const cut = (event.reset === true && event.offset > 0) || raw.length > KEPT_BYTES;

          return { key: streamKey, raw: raw.slice(-KEPT_BYTES), cut: base.cut || cut };
        }),
      (error) =>
        setOutput((previous) => ({
          ...(previous.key === streamKey ? previous : EMPTY_OUTPUT(streamKey)),
          error,
        })),
    );
  }, [connection, id, epoch, streamKey]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the view at the end as output arrives, before paint
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [currentOutput.raw]);

  const shown = terminalText(currentOutput.raw);
  const display =
    shown.length > 0
      ? shown
      : currentOutput.error !== undefined
        ? ""
        : (fallback ?? "No output yet.");

  return (
    <div
      ref={scroller}
      tabIndex={0}
      aria-label="Output"
      onScroll={(event) => {
        const element = event.currentTarget;
        atEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 4;
      }}
      {...props(styles.scroll)}
    >
      {currentOutput.cut && (
        <p {...props(text.sm, styles.note)}>Earlier output is no longer kept.</p>
      )}
      <pre {...props(text.code, styles.output)}>{display}</pre>
      {currentOutput.error !== undefined && (
        <p {...props(text.sm, styles.note)}>Couldn’t read the output: {currentOutput.error}</p>
      )}
    </div>
  );
}
