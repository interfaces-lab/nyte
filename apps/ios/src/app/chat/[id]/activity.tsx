import { useLocalSearchParams } from "expo-router";
import { ToolActivitySheet } from "../../../chat/tool-activity-sheet.tsx";
import { parseHeadName, parseSessionId } from "../../../chat/view-helpers.ts";
import { NotFound } from "../../../ui/not-found.tsx";
import { firstParam } from "../../../ui/route-params.ts";

export default function Activity() {
  const params = useLocalSearchParams<{ id: string; run?: string; head?: string }>();
  const sessionId = parseSessionId(firstParam(params.id));

  if (sessionId === undefined) {
    return <NotFound title="Chat not found" description="This chat doesn’t exist." />;
  }

  return (
    <ToolActivitySheet
      sessionId={sessionId}
      run={firstParam(params.run)}
      head={parseHeadName(firstParam(params.head))}
    />
  );
}
