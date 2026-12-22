import { defineTabKind } from "../workbench/kinds.ts";

declare module "../workbench/model.ts" {
  interface TabFields {
    readonly side: Readonly<Record<never, never>>;
  }
}

defineTabKind({
  kind: "side",
  label: "Side Chat",
  icon: "bubble-question",
  read: ({ id }) => ({ id, kind: "side" }),
  write: () => ({}),
});
