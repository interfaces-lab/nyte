import assert from "node:assert/strict";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, test } from "vitest";
import type { GitHubAccountState } from "@nyte-ai/sdk";
import type { HostState } from "../contract/bridge.ts";
import { installBridge } from "../contract/nyte.ts";
import { keys } from "../data/query-client.ts";
import { createWebBridge } from "../web/bridge.ts";
import { AccountFooterMenu } from "./account-footer.tsx";

installBridge({ ...createWebBridge().bridge, machineName: "Studio Mac" });

const clients = new Set<QueryClient>();

afterEach(() => {
  for (const client of clients) client.clear();
  clients.clear();
});

const GITHUB = {
  ready: {
    kind: "ready",
    account: { login: "octocat", name: "The Octocat", avatarUrl: undefined },
  },
  signedOut: { kind: "signed_out" },
  missing: { kind: "cli_missing" },
} satisfies Record<string, GitHubAccountState>;

function render(state: GitHubAccountState): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.add(client);
  client.setQueryData(keys.host, { workspace: undefined } satisfies HostState);

  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AccountFooterMenu
        account={state}
        anchor={{ current: null }}
        onOpenProfile={() => undefined}
      />
    </QueryClientProvider>,
  );
}

test("the footer names the GitHub login, else this Mac", () => {
  assert.match(render(GITHUB.ready), />octocat</);
  assert.match(render(GITHUB.signedOut), />Studio Mac</);
  assert.match(render(GITHUB.missing), />Studio Mac</);
  assert.doesNotMatch(render(GITHUB.ready), /The Octocat/);
});
