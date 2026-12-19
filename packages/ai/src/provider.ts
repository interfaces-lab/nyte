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

/** The launch information of an ACP agent. */
export type AgentLaunch = Static<typeof AgentLaunchSchema>;

/** One way to sign in to a provider: an API key, or a sign-in flow the client knows by name. */
export type SignIn =
  | {
      readonly method: "api_key";
      /** Variables read, in order, when no key is stored. */
      readonly env: readonly string[];
    }
  | {
      readonly method: "oauth";
      /** The sign-in flow's ID, such as `anthropic`. A client offers only the flows it knows. */
      readonly flow: string;
    };

/** A provider as the catalog lists it: Nyte calls it over `api`, or an ACP agent runs it. */
export interface ProviderRow {
  /** The ID chats and `models.json` name the provider by. */
  readonly id: string;
  /** The name shown to the owner. */
  readonly name: string;
  /** Absent when an agent runs this provider and Nyte never calls it. */
  readonly api?: Api;
  /** Base URL, for models that don't carry their own. */
  readonly address?: string;
  /** Empty when the provider keeps its own sign-in. */
  readonly signIn: readonly SignIn[];
  /** Sent with every request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Set on an ACP agent: the agent keeps its own sign-in and models, and the engine starts it with this. */
  readonly agent?: AgentLaunch;
}

/** A provider Nyte calls: its row and its models, with what `models.json` set on it. */
export interface Provider extends Omit<ProviderRow, "api" | "agent"> {
  readonly api: Api;
  /** The key `models.json` gave it, a value resolved as `models.json` describes. */
  readonly key?: string;
  /** Send the key as `Authorization: Bearer`, as `models.json`'s `authHeader` asks. */
  readonly authHeader?: boolean;
  readonly models: readonly Model[];
}

/**
 * `catalog.json`, the one file Nyte's catalog Worker publishes: a row for
 * every provider and ACP agent, each with its finished model records.
 */
export interface CatalogFile {
  readonly version: 1;
  readonly providers: readonly {
    readonly row: ProviderRow;
    readonly models: readonly Model[];
  }[];
}
