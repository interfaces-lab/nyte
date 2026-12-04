import { useLocalSearchParams } from "expo-router";
import { CanvasScreen } from "../../chat/canvas-screen.tsx";
import { parseHeadName, parsePartId, parseSessionId } from "../../chat/view-helpers.ts";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function Canvas() {
  const params = useLocalSearchParams<{ id: string; part?: string; head?: string }>();
  const session = parseSessionId(firstParam(params.id));
  const part = parsePartId(firstParam(params.part));

  if (session === undefined || part === undefined) {
    return <NotFound title="Canvas not found" description="This canvas doesn’t exist." />;
  }

  return (
    <CanvasScreen session={session} part={part} head={parseHeadName(firstParam(params.head))} />
  );
}
