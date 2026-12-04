import { useLocalSearchParams } from "expo-router";
import { ChangesScreen } from "../../changes/changes-screen.tsx";
import { parseSessionId } from "../../chat/view-helpers.ts";
import { useHost } from "../../computers/host-context.tsx";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function Changes() {
  const client = useHost().client;
  const params = useLocalSearchParams<{ id: string; path?: string; source?: string }>();
  const sessionId = parseSessionId(firstParam(params.id));
  const path = firstParam(params.path);

  if (sessionId === undefined) {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  return (
    <ChangesScreen
      client={client}
      sessionId={sessionId}
      initialPath={path === "" ? undefined : path}
      initialSource={firstParam(params.source) === "mac" ? "mac" : undefined}
    />
  );
}
