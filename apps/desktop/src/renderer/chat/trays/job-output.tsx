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
import { holdsTerminal, LANE_RESET } from "../../terminal/holds-terminal.ts";
import { terminalHost } from "../../terminal/terminal-host.ts";
import { tray } from "../../theme/schema.stylex.ts";

const KEPT_BYTES = 256 * 1024;
const RETRY_MS = 1000;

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
  readonly run: string;
  readonly raw: string;
  readonly cut: boolean;
  readonly error?: string;
}

interface Followed {
  readonly run: string;
  position: LanePosition | undefined;
  decoder: TextDecoder;
}

export function JobOutput({
  connection,
  terminal,
  fallback,
}: {
  readonly connection: Connection;
  readonly terminal: TerminalsTerminal | undefined;
  readonly fallback?: string;
}): ReactElement {
  const id = terminal?.id;
  const epoch = terminal?.epoch;
  const run = `${id ?? ""} ${String(epoch)}`;
  const [kept, setOutput] = useState<Output>({ run, raw: "", cut: false });
  const output = kept.run === run ? kept : { run, raw: "", cut: false };
  const followed = useRef<Followed | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- Follows the terminal's output for as long as the view shows it.
  useEffect(() => {
    if (id === undefined) return undefined;

    const host = terminalHost(connection);
    const held: Followed =
      followed.current?.run === run
        ? followed.current
        : {
            run,
            position: epoch === undefined ? undefined : { epoch, after: 0 },
            decoder: new TextDecoder(),
          };
    const show = (change: (current: Output) => Output): void =>
      setOutput((current) => change(current.run === run ? current : { run, raw: "", cut: false }));
    const print = (printed: string): void =>
      show((current) => {
        const raw = current.raw + printed;

        return { run, raw: raw.slice(-KEPT_BYTES), cut: current.cut || raw.length > KEPT_BYTES };
      });
    let stopped = false;
    let lane: TerminalLane | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    followed.current = held;

    const connect = async (): Promise<void> => {
      const connected = await connection.call("terminals.connect", {}).catch(() => undefined);

      if (stopped) return;
      if (connected === undefined) {
        retry = setTimeout(() => void connect(), RETRY_MS);

        return;
      }

      const socket = host.open(DATA_PATH, TERMINAL_SUBPROTOCOL);
      let closedWith: number | undefined;
      let failed = false;
      socket.addEventListener("close", (event) => {
        closedWith = event.code;
      });
      const opened: TerminalLane = new TerminalLane(
        socket,
        {
          ticket: connected.ticket,
          terminal: id,
          client: `job:${id}`,
          name: host.name,
          ...(held.position === undefined ? {} : { resume: held.position }),
        },
        (frame) => {
          held.position = opened.position ?? held.position;
          if (frame.type === "snapshot") {
            held.decoder = new TextDecoder();
            show((current) => ({ run, raw: "", cut: current.cut || frame.offset > 0 }));
          } else if (frame.type === "data") {
            print(held.decoder.decode(frame.bytes, { stream: true }));
          } else if (frame.type === "exit") {
            print(held.decoder.decode());
          }
        },
        (end) => {
          if (stopped || failed || end === "exited") return;
          if (end instanceof Error) {
            failed = true;
            clearTimeout(retry);
            show((current) => ({ ...current, error: end.message }));
          } else if (closedWith === LANE_RESET) {
            void holdsTerminal(connection, id)
              .catch(() => true)
              .then((holds) => {
                if (stopped) return;
                if (holds) retry = setTimeout(() => void connect(), RETRY_MS);
                else {
                  show((current) => ({ ...current, error: "The server no longer has this job." }));
                }
              });
          } else {
            retry = setTimeout(() => void connect(), RETRY_MS);
          }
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
  }, [connection, id, epoch, run]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the view at the end as output arrives, before paint
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && atEnd.current) element.scrollTop = element.scrollHeight;
  }, [output.raw]);

  const shown = terminalText(output.raw);
  const display =
    shown.length > 0 ? shown : output.error !== undefined ? "" : (fallback ?? "No output yet.");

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
      <pre {...props(text.code, styles.output)}>{display}</pre>
      {output.error !== undefined && (
        <p {...props(text.sm, styles.note)}>Couldn’t read the output: {output.error}</p>
      )}
    </div>
  );
}
