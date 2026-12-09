import { useState } from "react";
import type { ModelInfo } from "@nyte-ai/sdk";
import { useQuery } from "@tanstack/react-query";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { modelsRecord } from "../store/records.ts";
import type { ProviderListing } from "./model-sections.ts";

type ModelCatalogState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | {
      kind: "ready";
      models: readonly ModelInfo[];
      providers: readonly ProviderListing[];
      defaultModel: ModelInfo | undefined;
    };

/** The host's models: the saved catalog at once, then the host's own once it answers, which is saved in turn. */
export function useModelCatalog() {
  const { client, newerHost, store } = useHost();
  const [saved] = useState(() => modelsRecord.read(store.records));

  const query = useQuery({
    queryKey: ["models"],
    queryFn: async () => {
      const catalog = await client.models.list();

      const value = {
        models: catalog.providers.flatMap((provider) => provider.models),
        providers: catalog.providers.map((provider): ProviderListing => ({
          id: provider.id,
          name: provider.name,
          signedIn: provider.credential !== "missing" && provider.credential !== "failed",
          listings: provider.listings,
        })),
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
          providers: data.providers,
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
