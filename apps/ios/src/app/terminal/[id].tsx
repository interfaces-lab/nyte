import { useLocalSearchParams } from "expo-router";
import { TerminalsScreen } from "../../terminal/terminals-screen.tsx";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";

export default function TerminalRoute() {
  const params = useLocalSearchParams<{ id: string; take?: string }>();
  const id = firstParam(params.id);

  if (id === undefined || !id.startsWith("term_")) {
    return <NotFound title="Terminal not found" description="This terminal doesn’t exist." />;
  }

  return <TerminalsScreen key={id} opened={id} claim={firstParam(params.take) === "1"} />;
}
