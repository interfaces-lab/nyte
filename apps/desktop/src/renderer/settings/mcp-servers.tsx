import { useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView } from "@nyte-ai/sdk/server";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { Button } from "@nyte-ai/ui/button";
import { McpServerList } from "./mcp-server-list.tsx";
import { McpServerDialog } from "./mcp-dialog.tsx";
import { ListLoading, matchesSearch, PageToolbar, ReadFailure } from "./list-parts.tsx";

interface McpSnapshot {
  readonly servers: readonly ExtensionsMCPView[];
}

/** The MCP servers the server runs, and how to read them again after a failure. */
export interface McpServers {
  readonly feed: FeedState<McpSnapshot>;
  readonly retry: () => void;
}

type McpDialog = { readonly kind: "add" } | { readonly kind: "edit"; readonly name: string };

/** Follows the server's MCP servers for as long as Settings is open. */
export function useMcpServers(connection: Connection): McpServers {
  const [attempt, setAttempt] = useState(0);
  const feed = useSnapshotFeed<McpSnapshot>(
    `mcp.watch#${String(attempt)}`,
    (signal) => connection.watch("mcp.watch", {}, { signal }),
    [connection],
  );

  return { feed, retry: () => setAttempt((was) => was + 1) };
}

/** The MCP Servers page of Settings: add, edit, turn on and off, and sign in to servers. */
export function McpServersPage({
  connection,
  mcp,
}: {
  readonly connection: Connection;
  readonly mcp: McpServers;
}): ReactElement {
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<McpDialog | undefined>();
  const term = search.trim();
  const servers = mcp.feed.status === "ready" ? mcp.feed.data.servers : undefined;
  const shown = servers?.filter((server) =>
    matchesSearch(term, [server.name, server.url, server.command, ...(server.args ?? [])]),
  );
  const editing =
    dialog?.kind === "edit" ? servers?.find((server) => server.name === dialog.name) : undefined;

  return (
    <>
      <PageToolbar
        label="Search MCP Servers"
        search={search}
        onSearch={setSearch}
        action={
          <Button
            variant="solid"
            tone="primary"
            icon="plus"
            disabled={servers === undefined}
            onClick={() => setDialog({ kind: "add" })}
          >
            Add Server…
          </Button>
        }
      />
      {mcp.feed.status === "error" ? (
        <ReadFailure
          title={"Couldn\u2019t load MCP servers."}
          message={mcp.feed.message}
          onRetry={mcp.retry}
        />
      ) : shown === undefined ? (
        <ListLoading />
      ) : (
        <McpServerList
          connection={connection}
          servers={shown}
          term={term}
          onEdit={(name) => setDialog({ kind: "edit", name })}
        />
      )}
      {(dialog?.kind === "add" || editing !== undefined) && servers !== undefined && (
        <McpServerDialog
          key={editing?.name ?? "add"}
          connection={connection}
          servers={servers}
          editing={editing}
          onClose={() => setDialog(undefined)}
        />
      )}
    </>
  );
}
