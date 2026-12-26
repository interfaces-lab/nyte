import type { CanvasState } from "@nyte-ai/canvas/protocol";
import { readState } from "@nyte-ai/canvas/protocol";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { CanvasDrawn, IdChat } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { useSyncExternalStore } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { listenerSet } from "../lib/listener-set.ts";

export interface CanvasVersion {
  readonly chat: IdChat;
  readonly canvas: string;
  readonly version: number;
}

const NOTHING_SET: CanvasState = {};

const states = new Map<string, CanvasState>();

const listeners = listenerSet();

const ChangeMessage = Type.Object({ key: Type.String(), changes: Type.Unknown() });

let changed = 0;

let windows: BroadcastChannel | undefined;

function otherWindows(): BroadcastChannel | undefined {
  if (windows === undefined && typeof BroadcastChannel === "function") {
    windows = new BroadcastChannel("nyte-canvas-states");
    windows.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
      if (!Value.Check(ChangeMessage, data) || !states.has(data.key)) return;
      merge(data.key, readState(data.changes) ?? NOTHING_SET);
    });
  }

  return windows;
}

function formatVersion({ chat, canvas, version }: CanvasVersion): string {
  return `${chat}/${canvas}@${String(version)}`;
}

function merge(key: string, changes: CanvasState): CanvasState {
  const state = { ...states.get(key), ...changes };

  changed += 1;
  states.set(key, state);
  listeners.notify();

  return state;
}

/** Reads a canvas version, and takes what is saved in it unless a place here has set something since. */
export async function readCanvas(
  connection: Connection,
  shown: CanvasVersion,
): Promise<CanvasDrawn> {
  const before = changed;
  const key = formatVersion(shown);

  otherWindows();
  const drawn = await connection.call("canvas.read", { ...shown });

  if (before === changed || !states.has(key)) {
    states.set(key, readState(drawn.state) ?? NOTHING_SET);
    listeners.notify();
  }

  return drawn;
}

/** Saves what one place set, over what every place that draws the version has set. */
export function saveCanvas(
  connection: Connection,
  shown: CanvasVersion,
  changes: CanvasState,
): void {
  const key = formatVersion(shown);
  const state = merge(key, changes);

  otherWindows()?.postMessage({ key, changes });
  connection.call("canvas.state", { ...shown, state }).catch((cause: unknown) =>
    toast.add({
      type: "error",
      id: "canvas-state",
      title: "Couldn't save what you set in the canvas",
      description: errorMessage(cause),
    }),
  );
}

export function useCanvasSettings(shown: CanvasVersion | undefined): CanvasState | undefined {
  const read = (): CanvasState | undefined =>
    shown === undefined ? undefined : states.get(formatVersion(shown));

  return useSyncExternalStore(listeners.subscribe, read, read);
}
