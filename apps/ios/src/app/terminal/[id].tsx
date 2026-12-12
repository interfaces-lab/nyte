import { useLocalSearchParams } from "expo-router";
import { NotFound } from "../../ui/not-found.tsx";
import { firstParam } from "../../ui/route-params.ts";
import { TerminalScreen } from "../../terminal/terminal-screen.tsx";
import { useHost } from "../../computers/host-context.tsx";

export default function TerminalRoute() {
  const params = useLocalSearchParams<{ id: string; take?: string }>();
  const id = firstParam(params.id);
  const { connection, host } = useHost();

  if (id === undefined || !id.startsWith("term_")) {
    return <NotFound title="Terminal not found" description="This terminal doesn’t exist." />;
  }

  return (
    <TerminalScreen
      key={id}
      id={id}
      connection={connection}
      address={host.address}
      take={firstParam(params.take) === "1"}
    />
  );
}
