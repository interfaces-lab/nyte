import { serverVersion } from "../../../../packages/sdk/src/server/api.gen.ts";
import type { Client } from "../../../../packages/sdk/src/server/method.ts";

/** The version line of the server card in Settings. */
export async function versionLine(client: Client): Promise<string> {
  const { version, revision } = await client.call(serverVersion);
  return `Nyte ${version}, API ${revision}`;
}
