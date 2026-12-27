import { requireNativeView } from "expo";
import { useSyncExternalStore } from "react";
import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import type { InputParts, TerminalConnection, TerminalSurface } from "./terminal-connection.ts";

interface NativeProps extends Omit<TerminalProps, "terminal" | "readOnly"> {
  readonly ref?: Ref<TerminalSurface>;
  readonly typing: boolean;
  readonly accepting: boolean;
  readonly onInput: (event: NativeSyntheticEvent<{ readonly parts: InputParts }>) => void;
  readonly onFit: (
    event: NativeSyntheticEvent<{ readonly columns: number; readonly rows: number }>,
  ) => void;
  readonly onTitle: (event: NativeSyntheticEvent<{ readonly title: string }>) => void;
}

const NativeTerminal = requireNativeView<NativeProps>("NyteTerminal");

export interface TerminalProps extends ViewProps {
  readonly terminal: TerminalConnection;
  readonly colors: readonly string[];
  readonly fontSize?: number;
  readonly topInset?: number;
  readonly bottomInset?: number;
  readonly readOnly?: boolean;
  readonly preview?: boolean;
}

export function Terminal({ terminal, readOnly = false, preview = false, ...view }: TerminalProps) {
  const status = useSyncExternalStore(terminal.subscribe, terminal.snapshot);
  const live = status.phase === "live" && !readOnly && !preview;

  return (
    <NativeTerminal
      {...view}
      ref={terminal.mount}
      typing={live && status.size.yours}
      accepting={live}
      preview={preview}
      onInput={(event: NativeSyntheticEvent<{ readonly parts: InputParts }>) =>
        terminal.type(event.nativeEvent.parts)
      }
      onFit={(event: NativeSyntheticEvent<{ readonly columns: number; readonly rows: number }>) =>
        terminal.fitted(event.nativeEvent.columns, event.nativeEvent.rows)
      }
      onTitle={(event: NativeSyntheticEvent<{ readonly title: string }>) =>
        terminal.titled(event.nativeEvent.title)
      }
    />
  );
}
