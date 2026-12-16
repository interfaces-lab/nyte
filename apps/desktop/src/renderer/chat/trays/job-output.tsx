import type { Connection } from "@nyte-ai/sdk/connect";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { DATA_PATH, TERMINAL_SUBPROTOCOL, TerminalLane } from "@nyte-ai/sdk/server/terminal";
import type { LanePosition } from "@nyte-ai/sdk/server/terminal";
import { terminalText } from "@nyte-ai/sdk/view";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { terminalHost } from "../../terminal/terminal-host.ts";
import { tray } from "../../theme/schema.stylex.ts";
import { errorMessage } from "../../../shared/error-message.ts";

const KEPT_BYTES = 256 * 1024;
const RETRY_MS = 1000;
const TERMINAL_GONE = 4012;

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

interface Output {
  readonly raw: string;
  readonly cut: boolean;
  readonly error?: string;
}

/**
 * Follows a job's terminal over `/api/data` from its first byte the server still keeps, and shows
 * it as plain text, following the end while the view is scrolled to it.
 */
export function JobOutput({
  connection,
  terminal,
}: {
  readonly connection: Connection;
  readonly terminal: TerminalsTerminal | undefined;
}): ReactElement {
  const [output, setOutput] = useState<Output>({ raw: "", cut: false });
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const id = terminal?.id;
  const epoch = terminal?.epoch;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Follows the terminal's output for as long as the view shows it.
  useEffect(() => {
    if (id === undefined) return undefined;

    const host = terminalHost(connection);
    const fail = (error: string) => setOutput((current) => ({ ...current, error }));
    let stopped = false;
    let lane: TerminalLane | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let decoder = new TextDecoder();
    let position: LanePosition | undefined = epoch === undefined ? undefined : { epoch, after: 0 };

    const connect = async (): Promise<void> => {
      let ticket: string;
      try {
        ({ ticket } = await connection.call("terminals.connect", {}));
      } catch (cause: unknown) {
        if (!stopped) fail(errorMessage(cause));
        return;
      }
      if (stopped) return;

      const socket = host.open(DATA_PATH, TERMINAL_SUBPROTOCOL);
      let closedWith: number | undefined;
      socket.addEventListener("close", (event) => {
        closedWith = event.code;
      });
      const opened: TerminalLane = new TerminalLane(
        socket,
        {
          ticket,
          terminal: id,
          client: `job:${id}`,
          name: host.name,
          ...(position === undefined ? {} : { resume: position }),
        },
        (frame) => {
          if (frame.type === "snapshot") {
            decoder = new TextDecoder();
            setOutput((current) => ({ raw: "", cut: current.cut || frame.offset > 0 }));
          } else if (frame.type === "data") {
            const printed = decoder.decode(frame.bytes, { stream: true });
            setOutput((current) => {
              const raw = current.raw + printed;

              return { raw: raw.slice(-KEPT_BYTES), cut: current.cut || raw.length > KEPT_BYTES };
            });
          }
        },
        (end) => {
          position = opened.position ?? position;
          if (stopped || end === "exited") return;
          if (closedWith === TERMINAL_GONE) fail("The server no longer has this job.");
          else if (end instanceof Error) fail(end.message);
          else retry = setTimeout(() => void connect(), RETRY_MS);
        },
      );
      lane = opened;
    };
    void connect();

    return () => {
      stopped = true;
      clearTimeout(retry);
      lane?.close();
    };
  }, [connection, id, epoch]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the view at the end as output arrives, before paint
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [output.raw]);

  const shown = terminalText(output.raw);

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
      {output.cut && <p {...props(text.sm, styles.note)}>Earlier output is no longer kept.</p>}
      <pre {...props(text.code, styles.output)}>
        {shown.length > 0
          ? shown
          : id === undefined || output.error !== undefined
            ? ""
            : "No output yet."}
      </pre>
      {output.error !== undefined && (
        <p {...props(text.sm, styles.note)}>Couldn’t read the output: {output.error}</p>
      )}
    </div>
  );
}
