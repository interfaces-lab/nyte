import { useLocalSearchParams } from "expo-router";
import { RunSheetScreen } from "../../../../../chat/run-sheet.tsx";
import { parseHeadName, parseSessionId } from "../../../../../chat/view-helpers.ts";
import { NotFound } from "../../../../../ui/not-found.tsx";
import { firstParam } from "../../../../../ui/route-params.ts";

export default function Run() {
  const params = useLocalSearchParams<{ id: string; work?: string; head?: string }>();
  const session = parseSessionId(firstParam(params.id));
  const work = firstParam(params.work);

  if (session === undefined || work === undefined) {
    return <NotFound title="Work not found" description="This work isn't in a chat." />;
  }

  return (
    <RunSheetScreen session={session} head={parseHeadName(firstParam(params.head))} work={work} />
  );
}
