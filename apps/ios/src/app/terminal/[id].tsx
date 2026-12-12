import { useLocalSearchParams } from "expo-router";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";
import { TerminalScreen } from "../../terminal/terminal-screen.tsx";

export default function TerminalRoute() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = firstParam(params.id);

  if (id === undefined || !id.startsWith("term_")) {
    return <NotFound title="Terminal not found" description="This terminal doesn’t exist." />;
  }

  return <TerminalScreen key={id} id={id} />;
}
