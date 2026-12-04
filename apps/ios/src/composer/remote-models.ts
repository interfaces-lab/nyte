import type { ModelInfo } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { useQuery } from "@tanstack/react-query";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { modelsRecord } from "../store/records.ts";

type ModelCatalogState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; models: readonly ModelInfo[]; defaultModel: ModelInfo | undefined };

/** The host's models: the saved catalog at once, then the host's own once it answers, which is saved in turn. */
export function useModelCatalog(client: HostClient, enabled = true) {
  const { newerHost, store } = useHost();
  const saved = modelsRecord.read(store.records);

  const query = useQuery({
    queryKey: ["models"],
    enabled,
    queryFn: async () => {
      const catalog = await client.models.list();

      const value = {
        models: catalog.providers.flatMap((provider) => provider.models),
        defaultRef: catalog.default ?? undefined,
      };

      modelsRecord.write(store.records, { savedAt: Date.now(), value });

      return value;
    },
    initialData: saved?.value,
    initialDataUpdatedAt: saved?.savedAt,
  });

  const data = query.data;

  const catalog: ModelCatalogState =
    data !== undefined
      ? {
          kind: "ready",
          models: data.models,
          defaultModel: data.models.find(
            (model) =>
              model.ref.provider === data.defaultRef?.provider &&
              model.ref.id === data.defaultRef.id,
          ),
        }
      : query.status === "error"
        ? { kind: "failed", message: describeHostError(query.error, newerHost) }
        : { kind: "loading" };

  return { catalog, refresh: query.refetch };
}
