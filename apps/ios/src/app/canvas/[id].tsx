import { useLocalSearchParams } from "expo-router";
import { CanvasNotFound, CanvasScreen } from "../../chat/canvas-screen.tsx";
import { parsePartId, parseSessionId } from "../../chat/view-helpers.ts";
import { firstParam } from "../../ui/route-params.ts";

export default function Canvas() {
  const params = useLocalSearchParams<{ id: string; part?: string }>();
  const sessionId = parseSessionId(firstParam(params.id));
  const part = parsePartId(firstParam(params.part));

  if (sessionId === undefined || part === undefined) return <CanvasNotFound />;

  return <CanvasScreen sessionId={sessionId} part={part} />;
}
