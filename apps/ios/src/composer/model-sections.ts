/** A model by its provider and id, as the host names it. */
export interface ModelRef {
  readonly provider: string;
  readonly id: string;
}

/** The part of a host model the sheet groups and searches by. */
export interface Listable {
  readonly ref: ModelRef;
  readonly name: string;
}

/** What the host says about one provider's models: its name, whether it's signed in, and the models hidden or starred in Settings › Providers. */
export interface ProviderListing {
  readonly id: string;
  readonly name: string;
  readonly signedIn: boolean;
  readonly listings: Readonly<Record<string, "hidden" | "favorite">>;
}

export interface ModelSection<M extends Listable> {
  readonly id: string;
  /** The heading over the section, or undefined for the pinned model and for a list with one section. */
  readonly label: string | undefined;
  readonly models: readonly M[];
}

/**
 * The model sheet's rows, the way the Mac's picker groups them: `pinned` first on its own, then
 * Starred, then one section per provider in the host's order. Hidden models and models of a
 * provider that isn't signed in are left out unless pinned. `search` matches the name, the id and
 * the provider's name.
 */
export function modelSections<M extends Listable>(
  models: readonly M[],
  providers: readonly ProviderListing[],
  pinned: ModelRef | undefined,
  search: string,
): ModelSection<M>[] {
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const matches = models.filter((model) => matchesSearch(model, byId, search));

  const top = matches.find((model) => sameModel(model.ref, pinned));

  const listed = matches.filter(
    (model) => model !== top && readListing(byId.get(model.ref.provider), model) !== "hidden",
  );

  const starred = listed.filter(
    (model) => readListing(byId.get(model.ref.provider), model) === "favorite",
  );

  const rest = listed.filter((model) => !starred.includes(model));
  const order = [...providers.map((provider) => provider.id), ...rest.map((m) => m.ref.provider)];

  const groups = [...new Set(order)].flatMap((id): ModelSection<M>[] => {
    const inProvider = rest.filter((model) => model.ref.provider === id);

    return inProvider.length === 0
      ? []
      : [{ id, label: byId.get(id)?.name ?? id, models: inProvider }];
  });

  const labelled = starred.length === 0 ? groups : [starredSection(starred), ...groups];
  const titled = labelled.length > 1 ? labelled : labelled.map(unlabelled);

  return top === undefined
    ? titled
    : [{ id: "pinned", label: undefined, models: [top] }, ...titled];
}

/**
 * The sheet's wheel: the listed models in one run, Starred first, then each provider in the host's
 * order. A model in `kept` holds its provider's place even when hidden, so the chosen one never
 * drops out from under the highlight. `search` matches as in `modelSections`.
 */
export function modelWheel<M extends Listable>(
  models: readonly M[],
  providers: readonly ProviderListing[],
  kept: readonly (ModelRef | undefined)[],
  search: string,
): M[] {
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const listing = (model: M) => readListing(byId.get(model.ref.provider), model);

  const listed = models.filter(
    (model) =>
      matchesSearch(model, byId, search) &&
      (kept.some((ref) => sameModel(model.ref, ref)) || listing(model) !== "hidden"),
  );

  const starred = listed.filter((model) => listing(model) === "favorite");
  const rest = listed.filter((model) => !starred.includes(model));
  const order = new Set([
    ...providers.map((provider) => provider.id),
    ...rest.map((m) => m.ref.provider),
  ]);

  return [...starred, ...[...order].flatMap((id) => rest.filter((m) => m.ref.provider === id))];
}

export function sameModel(model: ModelRef, other: ModelRef | undefined): boolean {
  return model.provider === other?.provider && model.id === other.id;
}

function matchesSearch(
  model: Listable,
  providers: ReadonlyMap<string, ProviderListing>,
  search: string,
): boolean {
  const provider = providers.get(model.ref.provider)?.name ?? model.ref.provider;

  return `${model.name}\n${model.ref.id}\n${provider}`
    .toLocaleLowerCase()
    .includes(search.trim().toLocaleLowerCase());
}

function readListing(
  provider: ProviderListing | undefined,
  model: Listable,
): "shown" | "hidden" | "favorite" {
  if (provider === undefined) return "shown";

  if (!provider.signedIn) return "hidden";

  return provider.listings[model.ref.id] ?? "shown";
}

function starredSection<M extends Listable>(models: readonly M[]): ModelSection<M> {
  return { id: "starred", label: "Starred", models };
}

function unlabelled<M extends Listable>(section: ModelSection<M>): ModelSection<M> {
  return { ...section, label: undefined };
}
