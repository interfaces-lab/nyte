import { Settings } from "react-native";
import type { ChatsRow, WorkspacesWorkspace } from "@nyte-ai/sdk/server";
import { chatDisplayTitle } from "@nyte-ai/sdk/view";
import type { SavedHost } from "@nyte-ai/sdk/connect";
import { projectName } from "../composer/projects.ts";
import { parseJson } from "../store/saved.ts";

const CATALOG_KEY = "NyteIntentCatalog";

const RECENT_CHATS = 20;

interface CatalogHost {
  readonly server: string;
  readonly name: string;
  readonly chats: readonly { readonly id: string; readonly title: string }[];
  readonly projects: readonly { readonly id: string; readonly name: string }[];
}

let published: { readonly text: string; readonly hosts: readonly CatalogHost[] } | undefined;

export function publishIntentCatalog({
  host,
  hosts,
  chats,
  projects,
}: {
  host: SavedHost;
  hosts: readonly SavedHost[];
  chats: readonly ChatsRow[];
  projects: readonly WorkspacesWorkspace[];
}): void {
  published ??= readCatalog();
  const saved = new Set(hosts.map((one) => one.id));
  const next: CatalogHost[] = [
    {
      server: host.id,
      name: host.name,
      chats: chats
        .slice(0, RECENT_CHATS)
        .map((chat) => ({ id: chat.id, title: chatDisplayTitle(chat) })),
      projects: projects.map((project) => ({ id: project.id, name: projectName(project) })),
    },
    ...published.hosts.filter((one) => one.server !== host.id && saved.has(one.server)),
  ];
  const text = JSON.stringify({ active: host.id, hosts: next });

  if (text === published.text) return;
  published = { text, hosts: next };
  Settings.set({ [CATALOG_KEY]: text });
}

function readCatalog(): NonNullable<typeof published> {
  const stored: unknown = Settings.get(CATALOG_KEY);
  const catalog = typeof stored === "string" ? parseJson(stored) : undefined;

  return typeof catalog === "object" &&
    catalog !== null &&
    "hosts" in catalog &&
    Array.isArray(catalog.hosts)
    ? { text: "", hosts: catalog.hosts }
    : { text: "", hosts: [] };
}
