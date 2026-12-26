import type { Api, Model } from "./model.ts";

export type SignIn =
  | {
      readonly method: "api_key";
      readonly env: readonly string[];
    }
  | {
      readonly method: "oauth";
      readonly flow: string;
    };

export interface ProviderRow {
  readonly id: string;
  readonly name: string;
  readonly api?: Api;
  readonly address?: string;
  readonly signIn: readonly SignIn[];
  readonly headers?: Readonly<Record<string, string>>;
}

export interface Provider extends Omit<ProviderRow, "api"> {
  readonly api: Api;
  readonly key?: string;
  readonly authHeader?: boolean;
  readonly models: readonly Model[];
}

export interface CatalogFile {
  readonly version: 1;
  readonly providers: readonly {
    readonly row: ProviderRow;
    readonly models: readonly Model[];
  }[];
}
