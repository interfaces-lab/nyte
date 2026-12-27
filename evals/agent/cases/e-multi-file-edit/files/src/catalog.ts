export type Model = {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly hidden: boolean;
};

export type CatalogOptions = {
  readonly showHidden: boolean;
  readonly wait: number;
};

/** Lists the models a picker may offer. */
export function offered(models: readonly Model[], options: CatalogOptions): readonly Model[] {
  return options.showHidden ? models : models.filter((model) => !model.hidden);
}
