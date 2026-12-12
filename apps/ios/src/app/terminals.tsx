import { useLocalSearchParams } from "expo-router";
import { parseWorkspaceId } from "../inbox/project-route.ts";
import { parseTerminalScope } from "../terminal/terminal-list.ts";
import { TerminalsScreen } from "../terminal/terminals-screen.tsx";
import { NotFound } from "../ui/not-found.tsx";
import { firstParam } from "../ui/route-params.ts";

export default function Terminals() {
  const params = useLocalSearchParams<{ workspace?: string; chat?: string; folder?: string }>();
  const scope = parseTerminalScope({
    workspace: parseWorkspaceId(firstParam(params.workspace)),
    chat: firstParam(params.chat),
  });

  if (scope === undefined) {
    return (
      <NotFound title="Terminals not found" description="Open terminals from a folder or a chat." />
    );
  }

  const folder = firstParam(params.folder);

  return <TerminalsScreen scope={scope} folder={folder === "" ? undefined : folder} />;
}
