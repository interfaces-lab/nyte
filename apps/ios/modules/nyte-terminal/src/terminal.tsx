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
  readonly fontSize?: number;
  readonly readOnly?: boolean;
}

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
