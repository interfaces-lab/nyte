import type { IdTerminal } from "@nyte-ai/sdk/server";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { defineTabKind } from "../workbench/kinds.ts";

export type TerminalOwner = "user" | "job";

declare module "../workbench/model.ts" {
  interface TabFields {
    readonly terminal: { readonly terminal: IdTerminal; readonly owner: TerminalOwner };
  }
}

const TerminalState = Type.Object({ owner: Type.Enum(["user", "job"]) });

export const TERMINAL = defineTabKind({
  kind: "terminal",
  label: "Terminal",
  icon: "console",
  read: ({ id, refs, state }) =>
    refs?.terminal !== undefined && Value.Check(TerminalState, state)
      ? { id, kind: "terminal", terminal: refs.terminal, owner: state.owner }
      : undefined,
  write: ({ terminal, owner }) => ({ refs: { terminal }, state: { owner } }),
});
