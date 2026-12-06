import type { AuthContext, CredentialStore, OAuthCredential } from "../src/auth/types.ts";
import { createModels } from "../src/models.ts";
import type { Models } from "../src/models.ts";
import type { ProviderRow, SignInFlow, WireApi } from "../src/plugin.ts";
import type { AssistantMessage, Context, Model, StreamOptions } from "../src/types.ts";
import { AssistantMessageEventStream } from "../src/utils/event-stream.ts";

export function doneMessage(model: Model, text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  };
}

export interface ProviderCall {
  model: Model;
  options: StreamOptions | undefined;
}

/** A wire format that answers "ok" without a network and records each call. */
export function testApi(calls: ProviderCall[] = []): WireApi {
  const respond = (model: Model, options: StreamOptions | undefined) => {
    calls.push({ model, options });
    const stream = new AssistantMessageEventStream();
    const message = doneMessage(model, "ok");
    stream.push({ type: "start", partial: message });
    stream.push({ type: "done", reason: "stop", message });
    stream.end(message);
    return stream;
  };

  return {
    id: "test-api",
    stream: (model, _context, options) => respond(model, options),
    streamSimple: (model, _context, options) => respond(model, options),
  };
}

export function testFlow(overrides?: Partial<SignInFlow>): SignInFlow {
  return {
    id: "test-flow",
    name: "Test OAuth",
    login: async (): Promise<OAuthCredential> => {
      throw new Error("not used");
    },
    refresh: async (credential) => credential,
    toAuth: async (credential) => ({ apiKey: credential.access }),
    ...overrides,
  };
}

export function envContext(env: Record<string, string>): AuthContext {
  return { env: async (name) => env[name], fileExists: async () => false };
}

/** A provider row with one hand-listed model, signing in with `P1_KEY` or the test flow. */
export function testRow(id: string, signIn: ProviderRow["signIn"] = defaultSignIn): ProviderRow {
  return {
    id,
    name: id,
    api: "test-api",
    address: "https://example.test/v1",
    signIn,
    models: [{ id: "model-a", name: "Model A", contextWindow: 10_000, maxTokens: 1000 }],
  };
}

const defaultSignIn: ProviderRow["signIn"] = [
  { method: "api_key", env: ["P1_KEY"] },
  { method: "oauth", flow: "test-flow" },
];

export function testModels(input: {
  credentials?: CredentialStore;
  env?: Record<string, string>;
  flow?: SignInFlow;
  rows?: readonly ProviderRow[];
  calls?: ProviderCall[];
}): Models {
  const models = createModels({
    credentials: input.credentials,
    authContext: envContext(input.env ?? {}),
    builtinProviders: false,
  });
  models.addApi(testApi(input.calls));
  models.addSignIn(input.flow ?? testFlow());

  for (const row of input.rows ?? [testRow("p1")]) models.addProvider(row);

  return models;
}

export const context: Context = {
  messages: [{ role: "user", content: "hi", timestamp: Date.now() }],
};
