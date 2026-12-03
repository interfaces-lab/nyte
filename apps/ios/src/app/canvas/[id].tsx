import { useLocalSearchParams } from "expo-router";
import { CanvasNotFound, CanvasScreen } from "../../chat/canvas-screen.tsx";
import { parsePartId, parseSessionId } from "../../chat/view-helpers.ts";

export default function Canvas() {
  const params = useLocalSearchParams<{ id: string; part?: string }>();
  const sessionId = parseSessionId(Array.isArray(params.id) ? params.id[0] : params.id);
  const part = parsePartId(Array.isArray(params.part) ? params.part[0] : params.part);

  if (sessionId === undefined || part === undefined) return <CanvasNotFound />;

  return <CanvasScreen sessionId={sessionId} part={part} />;
}
