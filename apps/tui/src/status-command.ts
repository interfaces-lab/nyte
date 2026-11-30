import type { Connection, ModelCatalogView } from "@nyte-ai/sdk";
import { formatCommand, formatTable } from "./cli/format.ts";
import { parseCommandArgs } from "./cli/options.ts";
import type { Output } from "./cli/output.ts";

const CHECK_WAIT_MS = 5000;

export async function statusCommand(input: {
  readonly args: readonly string[];
  readonly output: Output;
  readonly signal: AbortSignal;
  readonly connection: () => Promise<Connection>;
}): Promise<void> {
  const json = parseCommandArgs("status", input.args, 0).has("json");
  const out = input.output;
  const host = await input.connection();

  const catalog = await checkedCatalog(
    host,
    AbortSignal.any([input.signal, AbortSignal.timeout(CHECK_WAIT_MS)]),
  );

  input.signal.throwIfAborted();

  const credentials = catalog.providers
    .filter((provider) => provider.credential !== "missing")
    .map((provider) => ({
      provider: provider.id,
      credential: provider.credential === "unknown" ? "checking" : provider.credential,
    }));

  if (json) {
    out.json({ credentials });

    return;
  }

  if (credentials.length === 0) {
    out.say("No stored credentials.");
    out.say("");
    out.say("  Sign in to a provider:");
    out.say(formatCommand(["nyte", "login"], out.mode.stderr));

    return;
  }

  const table = formatTable(
    ["Provider", "Credential"],
    credentials.map((row) => [row.provider, row.credential]),
    out.mode.stdout,
  );

  out.result(`${table.join("\n")}\n`);
}

async function checkedCatalog(host: Connection, signal: AbortSignal): Promise<ModelCatalogView> {
  let catalog = await host.models.list();

  if (!catalog.providers.some((provider) => provider.credential === "unknown")) return catalog;

  const views = host.watch()[Symbol.asyncIterator]();
  const stopped = Promise.withResolvers<undefined>();
  signal.addEventListener("abort", () => stopped.resolve(undefined), { once: true });

  try {
    while (
      !signal.aborted &&
      catalog.providers.some((provider) => provider.credential === "unknown")
    ) {
      const next = await Promise.race([views.next(), stopped.promise]);

      if (next === undefined || next.done === true) return catalog;

      if (next.value.catalog !== catalog.generation) catalog = await host.models.list();
    }

    return catalog;
  } finally {
    void views.return?.();
  }
}
