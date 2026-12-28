import { Result, SnapshotDecoderData } from "./constants.ts";
import { check } from "./memory.ts";

import type { Layout } from "./layout.ts";
import type { Memory } from "./memory.ts";
import type { Native } from "./native.ts";
import type { Callback } from "./trampoline.ts";

export interface Backfill {
  readonly read: Callback;
  restore(screen: Uint8Array, size: number, reader: number): number;
  add(bytes: Uint8Array): void;
  dispose(): void;
}

interface Filling {
  readonly kind: "filling";
  readonly decoder: number;
  readonly size: number;
  previous: number;
  received: number;
}

type State = { readonly kind: "idle" } | Filling;

export function createBackfill(native: Native, memory: Memory, layout: Layout): Backfill {
  const queue: Uint8Array[] = [];
  const value = memory.allocate(4);
  let state: State = { kind: "idle" };

  const offset = (decoder: number) => {
    check(
      native.ghostty_snapshot_decoder_get(decoder, SnapshotDecoderData.SOURCE_OFFSET, value),
      "snapshot offset",
    );

    return memory.view().getUint32(value, true);
  };

  const stop = (filling: Filling) => {
    native.ghostty_snapshot_decoder_free(filling.decoder);
    queue.length = 0;
    state = { kind: "idle" };
  };

  const advance = (filling: Filling) => {
    const complete = filling.received === filling.size;

    while (complete || offset(filling.decoder) < filling.previous) {
      const result = native.ghostty_snapshot_decoder_next(filling.decoder);

      if (result === Result.SUCCESS) continue;
      stop(filling);
      if (result !== Result.NO_VALUE) check(result, "snapshot history");

      return;
    }
  };

  return {
    read: (_userdata, buffer, capacity, out) => {
      let written = 0;

      for (let head = queue[0]; head !== undefined && written < capacity; head = queue[0]) {
        const taken = head.subarray(0, capacity - written);

        memory.bytes().set(taken, buffer + written);
        written += taken.length;
        if (taken.length === head.length) queue.shift();
        else queue[0] = head.subarray(taken.length);
      }

      memory.view().setUint32(out, written, true);

      return 1;
    },
    restore: (screen, size, reader) => {
      const source = memory.allocate(layout.reader.size);

      memory.view().setUint32(source + layout.reader.read, reader, true);

      try {
        const decoder = memory.handle(
          (slot) => native.ghostty_snapshot_decoder_new(0, slot, source),
          "snapshot decoder create",
        );
        const filling: Filling = {
          kind: "filling",
          decoder,
          size,
          previous: screen.length,
          received: screen.length,
        };

        queue.push(screen);

        let terminal: number;

        try {
          terminal = memory.handle(
            (slot) => native.ghostty_snapshot_decoder_ready(decoder, slot),
            "snapshot ready",
          );
        } catch (error) {
          stop(filling);
          throw error;
        }

        state = filling;
        advance(filling);

        return terminal;
      } finally {
        native.ghostty_wasm_free(source, layout.reader.size);
      }
    },
    add: (bytes) => {
      if (state.kind === "idle") return;
      queue.push(bytes);
      state.previous = state.received;
      state.received += bytes.length;
      advance(state);
    },
    dispose: () => {
      if (state.kind === "filling") stop(state);
      native.ghostty_wasm_free(value, 4);
    },
  };
}
