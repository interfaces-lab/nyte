import { Settings } from "react-native";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { SessionInfo, WorkspaceInfo } from "@nyte-ai/sdk";
import { displayAddress } from "../computers/connection.ts";
import type { HostAddress } from "../computers/connection.ts";
import { projectName } from "../composer/projects.ts";

const CATALOG_KEY = "NyteIntentCatalog";

const RECENT_CHATS = 20;

const CatalogHostSchema = Type.Object({
  address: Type.String(),
  name: Type.String(),
  chats: Type.Array(Type.Object({ id: Type.String(), title: Type.String() })),
  projects: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
});

const CatalogSchema = Type.Object({
  active: Type.String(),
  hosts: Type.Array(CatalogHostSchema),
});

type CatalogHost = Static<typeof CatalogHostSchema>;

let written: string | undefined;

/**
 * Shares the recent chats and projects of `connection` with Siri, Spotlight and Shortcuts. Each
 * saved host keeps its last entry, so an intent can open a chat on a host that isn't active.
 */
export function publishIntentCatalog({
  connection,
  hosts,
  sessions,
  projects,
}: {
  connection: HostAddress;
  hosts: readonly HostAddress[];
  sessions: readonly SessionInfo[];
  projects: readonly WorkspaceInfo[];
}): void {
  const current: CatalogHost = {
    address: displayAddress(connection),
    name: connection.name,
    chats: sessions
      .filter((session) => !session.archived)
      .toSorted((left, right) => right.lastActivityAt - left.lastActivityAt)
      .slice(0, RECENT_CHATS)
      .map((session) => ({ id: session.id, title: session.name || "New chat" })),
    projects: projects.map((project) => ({ id: project.id, name: projectName(project) })),
  };

  const saved = new Set(hosts.map(displayAddress));

  const others = readCatalogHosts().filter(
    (host) => host.address !== current.address && saved.has(host.address),
  );

  const text = JSON.stringify({ active: current.address, hosts: [current, ...others] });

  if (text === written) return;
  written = text;
  Settings.set({ [CATALOG_KEY]: text });
}

function readCatalogHosts(): readonly CatalogHost[] {
  const stored: unknown = Settings.get(CATALOG_KEY);

  if (typeof stored !== "string") return [];
  const catalog: unknown = JSON.parse(stored);

  return Value.Check(CatalogSchema, catalog) ? catalog.hosts : [];
}
