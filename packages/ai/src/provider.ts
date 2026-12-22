import { Type } from "typebox";
import type { Static } from "typebox";
import type { Api, Model } from "./model.ts";

const AgentCommandSchema = Type.Object({
  package: Type.Optional(Type.String()),
  archive: Type.Optional(Type.String()),
  cmd: Type.Optional(Type.String()),
  args: Type.Optional(Type.Array(Type.String())),
  env: Type.Optional(Type.Record(Type.String(), Type.String())),
  sha256: Type.Optional(Type.String()),
});

/**
 * How an ACP agent is installed and started, as the ACP registry writes it:
 * through `npx` or `uvx` with a package, or as a binary per platform such as
 * `darwin-aarch64`. https://agentclientprotocol.com/registry
 */
export const AgentLaunchSchema = Type.Object({
  version: Type.String(),
  description: Type.Optional(Type.String()),
  icon: Type.Optional(Type.String()),
  distribution: Type.Object({
    npx: Type.Optional(AgentCommandSchema),
    uvx: Type.Optional(AgentCommandSchema),
    binary: Type.Optional(Type.Record(Type.String(), AgentCommandSchema)),
  }),
});

export type AgentLaunch = Static<typeof AgentLaunchSchema>;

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
  readonly agent?: AgentLaunch;
}

export interface Provider extends Omit<ProviderRow, "api" | "agent"> {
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
