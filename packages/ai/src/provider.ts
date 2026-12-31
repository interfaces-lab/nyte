import type { Api, Model } from "./model.ts";

/** The credentials a provider accepts. */
export type SignIn =
  | {
      readonly method: "api_key";
      readonly env: readonly string[];
    }
  | {
      readonly method: "oauth";
      readonly flow: string;
    };

/** A catalog provider's public connection settings. */
export interface ProviderRow {
  readonly id: string;
  readonly name: string;
  readonly api: Api;
  readonly address?: string;
  readonly signIn: readonly SignIn[];
  readonly headers?: Readonly<Record<string, string>>;
}

/** A provider with its models and local authentication settings. */
export interface Provider extends ProviderRow {
  readonly key?: string;
  readonly authHeader?: boolean;
  readonly models: readonly Model[];
}

/** The catalog published by the worker. */
export interface CatalogFile {
  readonly version: 1;
  readonly providers: readonly {
    readonly row: ProviderRow;
    readonly models: readonly Model[];
  }[];
}
