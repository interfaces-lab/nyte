import type { CliRenderer, KeyEvent, Renderable } from "@opentui/core";
import type { Keymap } from "@opentui/keymap";
import { registerCommaBindings } from "@opentui/keymap/addons";
import {
  registerBaseLayoutFallback,
  registerManagedTextareaLayer,
} from "@opentui/keymap/addons/opentui";
import { commandBindings } from "@opentui/keymap/extras";
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";
import type { Msg } from "../model/msg.ts";
import type { Store } from "./store.ts";

type AppKeymap = Keymap<Renderable, KeyEvent>;

interface Layer {
  readonly priority: number;
  readonly enabled: () => boolean;
  readonly messageByKey: Readonly<Record<string, Msg>>;
}

const ENTER = "return,kpenter";

export function createKeymap(renderer: CliRenderer): AppKeymap {
  const keymap = createDefaultOpenTuiKeymap(renderer);
  registerCommaBindings(keymap);
  registerBaseLayoutFallback(keymap);

  return keymap;
}

/**
 * Every key the app answers, in layers: a dialog's keys win over the composer's.
 * A key sends one message, and `reduce` decides what it does.
 */
export function installKeys(renderer: CliRenderer, keymap: AppKeymap, store: Store): () => void {
  const dialog = () => store.screen().dialog;
  const mention = (): boolean => dialog() === null && store.screen().completion !== null;

  const layers: readonly Layer[] = [
    {
      priority: 31,
      enabled: () => dialog()?.kind === "list",
      messageByKey: {
        "ctrl+d": { kind: "key", key: "^d" },
        "ctrl+s": { kind: "key", key: "^s" },
        "ctrl+u": { kind: "key", key: "^u" },
        "ctrl+x": { kind: "key", key: "^x" },
        left: { kind: "key", key: "left" },
        right: { kind: "key", key: "right" },
      },
    },
    {
      priority: 30,
      enabled: () => dialog()?.kind === "list" || dialog()?.kind === "prompt",
      messageByKey: {
        "up,ctrl+p": { kind: "move", by: -1 },
        "down,ctrl+n": { kind: "move", by: 1 },
        pageup: { kind: "move", by: -10 },
        pagedown: { kind: "move", by: 10 },
      },
    },
    {
      priority: 20,
      enabled: () => dialog() !== null,
      messageByKey: { [ENTER]: { kind: "accept" }, "escape,ctrl+c": { kind: "close" } },
    },
    {
      priority: 10,
      enabled: mention,
      messageByKey: { [`tab,${ENTER}`]: { kind: "accept" } },
    },
    {
      priority: 5,
      enabled: () => dialog() === null && store.screen().choosing,
      messageByKey: { up: { kind: "move", by: -1 }, down: { kind: "move", by: 1 } },
    },
    {
      priority: 1,
      enabled: () => dialog() === null,
      messageByKey: {
        [ENTER]: { kind: "submit", delivery: "steer" },
        "ctrl+return,ctrl+kpenter,tab": { kind: "submit", delivery: "queue" },
        escape: { kind: "interrupt" },
        "ctrl+c": { kind: "cancel" },
        "ctrl+k": { kind: "open", dialog: "commands" },
        "ctrl+r": { kind: "open", dialog: "chats" },
        "ctrl+q": { kind: "open", dialog: "inbox" },
        "ctrl+o": { kind: "toggle-tools" },
        "ctrl+g": { kind: "editor" },
        pageup: { kind: "scroll", to: "page-up" },
        pagedown: { kind: "scroll", to: "page-down" },
        "ctrl+end": { kind: "scroll", to: "latest" },
        "ctrl+home": { kind: "read-earlier" },
      },
    },
  ];

  const disposers = layers.map((layer) => {
    const names = Object.keys(layer.messageByKey);

    return keymap.registerLayer({
      priority: layer.priority,
      enabled: layer.enabled,
      commands: names.map((name) => ({
        name: `${String(layer.priority)}:${name}`,
        run() {
          const msg = layer.messageByKey[name];

          if (msg !== undefined) store.dispatch(msg);

          return true;
        },
      })),
      bindings: commandBindings<Renderable, KeyEvent>(
        Object.fromEntries(names.map((name) => [`${String(layer.priority)}:${name}`, name])),
      ),
    });
  });

  disposers.push(
    registerManagedTextareaLayer(keymap, renderer, {
      priority: -1,
      enabled: () => dialog() === null,
      bindings: [
        { key: "shift+return,shift+kpenter,meta+return,meta+kpenter,ctrl+j", cmd: "input.newline" },
      ],
    }),
    keymap.intercept("key", ({ event, consume }) => {
      store.dispatch({ kind: "seen" });
      if (!store.screen().letters || event.ctrl || event.meta || event.option) return;
      const first = event.sequence.codePointAt(0);

      if (first === undefined || first < 32 || first === 127) return;
      consume();
      store.dispatch({ kind: "key", key: event.sequence });
    }),
  );

  return () => {
    for (const dispose of disposers.splice(0).toReversed()) dispose();
  };
}
