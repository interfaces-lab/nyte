import type { OAuthAuth, ModelAuth } from "./auth/types.ts";
import type { ModelConfig } from "./catalog/config.ts";
import type { AgentLaunch } from "./catalog/schemas.ts";
import type { Api, Model } from "./model.ts";
import type {
  AccountLimits,
  AssistantMessageEventStream,
  SimpleStreamOptions,
  StreamOptions,
  TranscriptContext,
} from "./types.ts";

export type { AgentLaunch } from "./catalog/schemas.ts";

export type { ModelConfig } from "./catalog/config.ts";

/** One way to sign in to a provider: an API key, or a registered sign-in flow. */
export type SignIn =
  | {
      readonly method: "api_key";
      /** Variables read, in order, when no key is stored. */
      readonly env?: readonly string[];
      /** The key to use when none is stored and no variable is set, resolved like a `models.json` value. */
      readonly key?: string;
    }
  | { readonly method: "oauth"; readonly flow: string };

/**
 * A provider, as data. It needs code only when it names a wire format or a
 * sign-in flow nothing has registered. Its models come from Nyte's catalog
 * under the same id, then `models`, then the owner's `models.json`.
 */
export interface ProviderRow {
  readonly id: string;
  readonly name: string;
  /** The wire format, by `WireApi.id`. Absent when an agent runs this provider and Nyte never calls it. */
  readonly api?: string;
  /** Base URL, for models that don't carry their own. */
  readonly address?: string;
  /** Empty when the provider keeps its own sign-in. */
  readonly signIn: readonly SignIn[];
  /** Sent with every request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Models the catalog doesn't have, written as in `models.json`. */
  readonly models?: readonly ModelConfig[];
  /** Set on an ACP agent: the agent keeps its own sign-in and models, and the engine starts it with this. */
  readonly agent?: AgentLaunch;
}

/**
 * A wire format: how a request and its streamed answer look on the wire.
 * Registering one is what a plugin does when its provider speaks something new.
 */
export interface WireApi {
  /** What provider rows name in `api`. */
  readonly id: Api;
  stream(
    model: Model,
    context: TranscriptContext,
    options?: StreamOptions,
  ): AssistantMessageEventStream;
  streamSimple(
    model: Model,
    context: TranscriptContext,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStream;
}

/** A sign-in flow a provider row names in `signIn[].flow`. */
export interface SignInFlow extends OAuthAuth {
  readonly id: string;
  /** The account's subscription windows, for a flow that signs in to a subscription. */
  fetchAccountLimits?(input: {
    readonly providerId: string;
    readonly auth: ModelAuth;
    readonly signal: AbortSignal;
  }): Promise<AccountLimits | undefined>;
}
