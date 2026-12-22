import { useLocalSearchParams } from "expo-router";
import { RunSheetScreen } from "../../../../../chat/run-sheet.tsx";
import { NotFound } from "../../../../../ui/not-found.tsx";
import { firstParam } from "../../../../../ui/route-params.ts";

export default function Run() {
  const params = useLocalSearchParams<{ id: string; turn?: string }>();
  const chat = firstParam(params.id);
  const turn = firstParam(params.turn);

  if (chat === undefined || chat === "" || turn === undefined || turn === "") {
    return <NotFound title="Work not found" description="This work isn't in a chat." />;
  }

  return <RunSheetScreen chat={chat} turn={turn} />;
}
