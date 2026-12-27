import { useLocalSearchParams } from "expo-router";
import { parseWorkspaceId } from "../inbox/project-route.ts";
import { scopeKey } from "../terminal/terminal-list.ts";
import type { TerminalScope } from "../terminal/terminal-list.ts";
import { TerminalsScreen } from "../terminal/terminals-screen.tsx";
import { NotFound } from "../ui/not-found.tsx";
import { firstParam } from "../ui/route-params.ts";

export default function Terminals() {
  const params = useLocalSearchParams<{ workspace?: string; chat?: string; folder?: string }>();
  const workspace = parseWorkspaceId(firstParam(params.workspace));
  const chat = firstParam(params.chat);
  const scope: TerminalScope | undefined =
    workspace !== undefined
      ? { kind: "folder", workspace }
      : chat?.startsWith("chat_") === true
        ? { kind: "chat", chat }
        : undefined;

  if (scope === undefined) {
    return (
      <NotFound title="Terminals not found" description="Open terminals from a folder or a chat." />
    );
  }

  const folder = firstParam(params.folder);

  return (
    <TerminalsScreen
      key={scopeKey(scope)}
      scope={scope}
      {...(folder === undefined || folder === "" ? {} : { folder })}
    />
  );
}
