import { useEffect, useEffectEvent } from "react";
import type { EventSubscription } from "expo";
import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";

type KeyCommand =
  | "newAgent"
  | "palette"
  | "send"
  | "stop"
  | "back"
  | "palettePrevious"
  | "paletteNext";

interface Binding {
  command: KeyCommand;
  run: () => void;
}

let bindings: Binding[] = [];

let subscription: EventSubscription | undefined;

function press(event: { command: string }) {
  runKeyCommand(event.command);
}

export function runKeyCommand(command: string) {
  bindings.findLast((binding) => binding.command === command)?.run();
}

function publish() {
  nyteNative.setKeyCommands([...new Set(bindings.map((binding) => binding.command))]);
}

export function useKeyCommand(command: KeyCommand, handler: (() => void) | undefined) {
  const run = useEffectEvent(() => handler?.());
  const bound = handler !== undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the native key command set in step with bound handlers
  useEffect(() => {
    if (!bound) return;

    const binding: Binding = { command, run: () => run() };
    bindings = [...bindings, binding];

    if (subscription === undefined) subscription = nyteNative.addListener("onKeyCommand", press);
    publish();

    return () => {
      bindings = bindings.filter((entry) => entry !== binding);
      publish();
    };
  }, [command, bound]);
}
