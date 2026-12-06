import type { ReactElement } from "react";
import type { SessionId } from "@nyte-ai/sdk";
import { asId } from "@nyte-ai/schema";
import type { PartView } from "@nyte-ai/schema";
import type { PartMessage } from "@nyte-ai/plugin/client/presentation";
import { drawPart } from "../../canvas/client-plugins.tsx";
import { chatStore } from "../../data/chat-store.ts";
import { useWatchSelect } from "../../data/watch-store.ts";
import { Tray } from "./tray.tsx";

const TRAY = { kind: "tray" } as const;

/** Every part a plugin placed in the tray, newest first, drawn by its renderer or its host view. */
export function PluginTrays({
  sessionId,
  viewport,
}: {
  readonly sessionId: SessionId;
  readonly viewport: HTMLElement | null;
}): ReactElement {
  const parts = useWatchSelect(chatStore(sessionId), (state) => state.value?.parts);

  const trays = (parts ?? [])
    .filter((part) => part.placement.kind === TRAY.kind && part.status.kind !== "failed")
    .toReversed();

  return (
    <Tray open={trays.length > 0} label="Pinned" viewport={viewport}>
      <Tray.List>
        {trays.map((part) => (
          <div key={part.id}>{drawPart(sessionId, trayMessage(part), TRAY)}</div>
        ))}
      </Tray.List>
    </Tray>
  );
}

function trayMessage(part: PartView): PartMessage {
  return {
    id: asId<"message">(`tray:${part.id}`),
    turn: asId<"turn">(`tray:${part.id}`),
    at: 0,
    kind: "part",
    part: part.id,
    partKind: part.partKind,
    role: "note",
    state: part.state,
    version: part.version,
    status: part.status,
  };
}
