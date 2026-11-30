import { test } from "vitest";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeModels } from "@nyte-ai/bench";
import type { FakeModels } from "@nyte-ai/bench";
import type { HostEvent } from "@nyte-ai/app/contract/bridge.ts";
import type { Authority } from "@nyte-ai/schema";
import { TOKEN } from "@nyte-ai/core/server";
import { desktopSettingsPlugin } from "@nyte-ai/plugin/core/desktop-settings";
import { sdk } from "@nyte-ai/sdk";
import type { Connection, CredentialSource, Host, OpenHostOptions } from "@nyte-ai/sdk";
import { connect } from "@nyte-ai/sdk/client";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { appSocket } from "../../shared/host-client.ts";
import { HOST_PORT_ORIGIN } from "../../shared/host-port.ts";
import { DesktopHost } from "../desktop-host.ts";
import type { DesktopHostDependencies } from "../desktop-host.ts";

export interface TestDesktop {
  readonly host: DesktopHost;
  readonly connection: Promise<ClientConnection>;
  readonly served: Host;
  readonly client: ClientConnection;
  readonly home: string;
  readonly fake: FakeModels;
  readonly events: HostEvent[];
  reachable(answers: boolean): void;
  connect(credentials?: CredentialSource): Promise<Connection>;
  close(): Promise<void>;
}

export const socketTest = test.skipIf(process.platform === "win32");

export async function testDesktop(
  overrides: Partial<DesktopHostDependencies> = {},
  serving: Pick<OpenHostOptions, "clientPlugins"> & { readonly reachable?: boolean } = {},
): Promise<TestDesktop> {
  const home = overrides.home ?? (await realpath(await mkdtemp(join(tmpdir(), "nyte-desktop-"))));
  const fake = fakeModels();
  const events: HostEvent[] = [];

  const served = await sdk.open({
    home,
    models: fake.models,
    plugins: [desktopSettingsPlugin],
    clientPlugins: serving.clientPlugins,
  });

  const socket = join(home, ".nyte", "host.sock");

  const listener = {
    fetch: async (_request: Request): Promise<Response> => {
      throw new Error("Host.listen is removed; start nyte server instead.");
    },
    close: async () => undefined,
  };

  let answers = serving.reachable ?? true;

  const mainFetch = async (request: Request): Promise<Response> => {
    if (!answers) throw new TypeError("connect ECONNREFUSED host.sock");

    return listener.fetch(request);
  };

  const [model] = fake.provider.getModels();

  if (model !== undefined) {
    await served.models.setDefault({ provider: fake.provider.id, id: model.id });
  }

  const stop = new AbortController();

  const connection = connect({
    url: HOST_PORT_ORIGIN,
    client: { kind: "app", name: "Nyte", version: "test" },
    transport: {
      socket: appSocket(socket),
    },
    wait: stop.signal,
  });

  connection.catch(() => undefined);

  const client = await connect({
    url: HOST_PORT_ORIGIN,
    client: { kind: "app", name: "Nyte", version: "test" },
    transport: {
      socket: appSocket(socket),
    },
  });

  const host = new DesktopHost({
    home,
    connection,
    appVersion: "test",
    emitHostEvent: (event) => events.push(event),
    ...overrides,
  });

  const ports: MessagePort[] = [];

  return {
    host,
    connection,
    served,
    client,
    home,
    fake,
    events,
    reachable(next) {
      answers = next;
    },
    async connect(_credentials) {
      const endpoint = await host.call(1, "host.endpoint", undefined);

      return sdk.connect({
        url: endpoint.url,
      });
    },
    close: async () => {
      for (const port of ports) port.close();
      await host.close();
      stop.abort();
      await connection.then(
        (opened) => opened.close(),
        () => undefined,
      );
      await client.close();
      await listener.close();
      await served.close();

      if (overrides.home === undefined) await rm(home, { recursive: true, force: true });
    },
  };
}
