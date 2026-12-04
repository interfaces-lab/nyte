import { useLocalSearchParams } from "expo-router";
import { ToolActivitySheet } from "../../../chat/tool-activity-sheet.tsx";
import { parseHeadName, parseSessionId } from "../../../chat/view-helpers.ts";
import { EmptyState } from "../../../ui/empty-state.tsx";

export default function Activity() {
  const { id, run, head } = useLocalSearchParams<{ id: string; run?: string; head?: string }>();
  const parsed = parseSessionId(Array.isArray(id) ? id[0] : id);

  if (parsed === undefined) {
    return <EmptyState title="Chat not found" description="This chat doesn't exist." />;
  }

  return (
    <ToolActivitySheet
      sessionId={parsed}
      run={Array.isArray(run) ? run[0] : run}
      head={parseHeadName(Array.isArray(head) ? head[0] : head)}
    />
  );
}
