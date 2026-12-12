import { requireNativeView } from "expo";
import { useSyncExternalStore } from "react";
import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { InputParts, TerminalConnection, TerminalSurface } from "./terminal-connection.ts";

interface NativeProps extends ViewProps {
  readonly ref?: Ref<TerminalSurface>;
  readonly typing: boolean;
  readonly accepting: boolean;
  readonly fontSize?: number;
  readonly onInput: (event: NativeSyntheticEvent<{ readonly parts: InputParts }>) => void;
  readonly onFit: (
    event: NativeSyntheticEvent<{ readonly columns: number; readonly rows: number }>,
  ) => void;
}

const NativeTerminal = requireNativeView<NativeProps>("NyteTerminal");

export interface TerminalProps extends ViewProps {
  readonly terminal: TerminalConnection;
  /** Point size of the terminal's text. */
  readonly fontSize?: number;
  /** Shows the terminal without taking typing, as for a job an agent started. */
  readonly readOnly?: boolean;
}

/**
 * A terminal on the host, drawn by this phone's own libghostty from the raw bytes of its lane on
 * `/api/data`. While another device owns the size it is drawn at that size, scaled to fit, with
 * pinch and pan; once this phone takes the size it reflows to the phone's grid and takes typing.
 */
export function Terminal({ terminal, fontSize, readOnly = false, ...view }: TerminalProps) {
  const status = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const live = status.phase === "live" && !readOnly;

  return (
    <NativeTerminal
      {...view}
      ref={terminal.mount}
      typing={live && status.size.yours}
      accepting={live}
      {...(fontSize === undefined ? {} : { fontSize })}
      onInput={(event: NativeSyntheticEvent<{ readonly parts: InputParts }>) =>
        terminal.type(event.nativeEvent.parts)
      }
      onFit={(event: NativeSyntheticEvent<{ readonly columns: number; readonly rows: number }>) =>
        terminal.fitted(event.nativeEvent.columns, event.nativeEvent.rows)
      }
    />
  );
}
