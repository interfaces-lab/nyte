interface Offered<Mode extends string> {
  readonly id: string;
  readonly modes?: readonly Mode[];
}

/** The offered model an ID names, with the modes the ID adds to it, as in `gpt-6-fast`. */
export function resolveModes<Mode extends string, Model extends Offered<Mode>>(
  models: readonly (Model & Offered<Mode>)[],
  id: string,
): { readonly model: Model; readonly modes: readonly Mode[] } | undefined {
  const exact = models.find((model) => model.id === id);

  if (exact !== undefined) return { model: exact, modes: [] };
  for (const model of models) {
    if (!id.startsWith(`${model.id}-`)) continue;
    const named = id.slice(model.id.length + 1).split("-");
    const modes = (model.modes ?? []).filter((mode) => named.includes(mode));

    if (modes.length > 0 && modes.join("-") === named.join("-")) return { model, modes };
  }

  return undefined;
}
