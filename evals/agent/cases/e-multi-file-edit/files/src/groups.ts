import { type CatalogOptions, type Model, offered } from "./catalog.ts";

export type Group = { readonly provider: string; readonly models: readonly Model[] };

/** Groups the offered models by provider, in catalog order. */
export function pickerGroups(
  models: readonly Model[],
  options: CatalogOptions,
  query: string,
): readonly Group[] {
  const groups = new Map<string, Model[]>();
  for (const model of offered(models, options)) {
    if (!matchesQuery(model, query)) continue;
    const group = groups.get(model.provider);
    if (group === undefined) groups.set(model.provider, [model]);
    else group.push(model);
  }
  return [...groups].map(([provider, members]) => ({ provider, models: members }));
}

function matchesQuery(model: Model, query: string): boolean {
  return model.name.toLowerCase().includes(query.trim().toLowerCase());
}
