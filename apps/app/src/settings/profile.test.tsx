import assert from "node:assert/strict";
import { asId } from "@nyte-ai/schema";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, test } from "vitest";
import type { GitHubAccountState, GitHubApi, GitHubState } from "@nyte-ai/sdk";
import type { HostState, NyteBridge } from "../contract/bridge.ts";
import { installBridge } from "../contract/nyte.ts";
import { keys } from "../data/query-client.ts";
import { createWebBridge } from "../web/bridge.ts";
import { ProfileSettings } from "./profile.tsx";

const web: NyteBridge = { ...createWebBridge().bridge, machineName: "Studio Mac" };

const pending = (): Promise<never> => new Promise<never>(() => undefined);

const github: GitHubApi = { repository: pending, state: pending, createPullRequest: pending };

installBridge(web);

const clients = new Set<QueryClient>();

afterEach(() => {
  for (const client of clients) client.clear();
  clients.clear();
});

const repository = {
  owner: "octocat",
  name: "repo",
  remoteName: "origin",
  url: "https://github.com/octocat/repo",
};

const folder: GitHubState = { repository, pullRequest: { kind: "none" } };

function render(state: GitHubAccountState): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.add(client);
  client.setQueryData(keys.host, {
    workspace: { id: asId<"workspace">("repo"), path: "/srv/repo", name: "repo" },
  } satisfies HostState);
  client.setQueryData(keys.githubCapability(asId<"workspace">("repo")), github);
  client.setQueryData(keys.githubAccount, state);
  client.setQueryData(keys.githubState(asId<"workspace">("repo")), folder);

  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ProfileSettings onOpenServer={() => undefined} />
    </QueryClientProvider>,
  );
}

test("a server's GitHub sign-in shows its device code with a way out", () => {
  const markup = render({
    kind: "signing_in",
    deviceCode: { userCode: "ABCD-1234", verificationUri: "https://github.com/login/device" },
  });

  assert.match(markup, /ABCD-1234/);
  assert.match(markup, /Waiting for approval/);
  assert.match(markup, /github\.com\/login\/device/);
  assert.match(markup, />Cancel</);
});
