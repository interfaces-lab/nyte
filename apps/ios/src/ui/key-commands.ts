import { useEffect, useEffectEvent } from "react";
import type { EventSubscription } from "expo";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";

/** ⌘N, ⌘K, ⌘Return, Esc or ⌘., ⌘, and ⌘[ on a hardware keyboard. */
export type KeyCommand = "newAgent" | "palette" | "send" | "stop" | "settings" | "back";

interface Binding {
  command: KeyCommand;
  run: () => void;
}

let bindings: Binding[] = [];

let subscription: EventSubscription | undefined;

function press(event: { command: string }) {
  bindings.findLast((binding) => binding.command === event.command)?.run();
}

function publish() {
  nyteNative?.setKeyCommands([...new Set(bindings.map((binding) => binding.command))]);
}

/**
 * Runs `handler` when the command's keys are pressed, even while a text field has focus.
 * The command shows in the ⌘-hold overlay only while some handler is bound. The latest
 * mounted binding wins, so pass `undefined` while the screen isn't focused.
 */
export function useKeyCommand(command: KeyCommand, handler: (() => void) | undefined) {
  const run = useEffectEvent(() => handler?.());
  const bound = handler !== undefined;

  // oxlint-disable-next-line nyte-code/no-direct-effect -- keeps the native key command set in step with bound handlers
  useEffect(() => {
    if (!bound) return;

    const binding: Binding = { command, run: () => run() };
    bindings = [...bindings, binding];
    if (subscription === undefined) subscription = nyteNative?.addListener("onKeyCommand", press);
    publish();

    return () => {
      bindings = bindings.filter((entry) => entry !== binding);
      publish();
    };
  }, [command, bound]);
}
