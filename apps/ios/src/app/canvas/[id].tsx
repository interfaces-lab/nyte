import { useLocalSearchParams } from "expo-router";
import { CanvasScreen } from "../../chat/canvas-screen.tsx";
import { useConnection } from "../../computers/host-context.tsx";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function Canvas() {
  const params = useLocalSearchParams<{ id: string; canvas?: string; version?: string }>();
  const chat = firstParam(params.id);
  const canvas = firstParam(params.canvas);
  const version = Number(firstParam(params.version));
  const connection = useConnection();

  if (chat === undefined || canvas === undefined) {
    return <NotFound title="Canvas not found" description="This canvas doesn’t exist." />;
  }

  return (
    <CanvasScreen
      connection={connection}
      chat={chat}
      canvas={canvas}
      version={Number.isInteger(version) && version > 0 ? version : undefined}
    />
  );
}
