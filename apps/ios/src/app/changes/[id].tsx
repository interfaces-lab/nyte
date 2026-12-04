import { useLocalSearchParams } from "expo-router";
import { ChangedFilesScreen } from "../../changes/changed-files-screen.tsx";
import { parseSessionId } from "../../chat/view-helpers.ts";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function ChangedFiles() {
  const params = useLocalSearchParams<{ id: string; path?: string }>();
  const sessionId = parseSessionId(firstParam(params.id));
  const path = firstParam(params.path);

  if (sessionId === undefined) {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  return <ChangedFilesScreen sessionId={sessionId} initialPath={path === "" ? undefined : path} />;
}
