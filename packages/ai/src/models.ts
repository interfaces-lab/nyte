import { lazyStream } from "./api/lazy.ts";
import type { ApiStreamOptions } from "./api-options.ts";
import { AccountLimitsCache } from "./account-limits-cache.ts";
import { BUILTIN_APIS, BUILTIN_PROVIDERS, BUILTIN_SIGN_INS } from "./builtin.ts";
import { configureModels, configureRows } from "./catalog/config.ts";
import type { ModelsConfig } from "./catalog/config.ts";
import { readCatalog } from "./catalog/schemas.ts";
import type { CatalogFile } from "./catalog/schemas.ts";
import { defaultProviderAuthContext } from "./auth/context.ts";
import { InMemoryCredentialStore } from "./auth/credential-store.ts";
import { resolveHeaders } from "./auth/config-value.ts";
import { envApiKeyAuth } from "./auth/helpers.ts";
import { ModelsError, resolveProviderAuth } from "./auth/resolve.ts";
import type { AuthResolutionOverrides } from "./auth/resolve.ts";
import type {
  AuthCheck,
  AuthContext,
  AuthInteraction,
  AuthOperationOptions,
  AuthResult,
  AuthType,
  Credential,
  CredentialInfo,
  CredentialStore,
  ProviderAuth,
} from "./auth/types.ts";
import { InMemoryModelsStore } from "./models-store.ts";
import type { ModelsStore } from "./models-store.ts";
import { baseModel, providerRequest, withModeVariants } from "./model-variants.ts";
import type { ProviderRow, SignInFlow, WireApi } from "./plugin.ts";
import type {
  AccountLimits,
  AccountLimitsResult,
  Api,
  AssistantMessage,
  AssistantMessageEventStream,
  Context,
  FetchFunction,
  Model,
  ProviderHeaders,
  ProviderRequestOptions,
  SimpleStreamOptions,
} from "./types.ts";
import { operationSignal, raceWithAbortSignal } from "./utils/abort.ts";
import { mergeProviderHeaders } from "./utils/headers.ts";
import { serial } from "./utils/serial.ts";
import { normalizeContext } from "./utils/transcript.ts";
import { uuidv7 } from "./utils/uuid.ts";

export { ModelsError, type ModelsErrorCode } from "./auth/resolve.ts";

export {
  calculateCost,
  clampThinkingLevel,
  getSupportedThinkingLevels,
  hasApi,
  modelsAreEqual,
} from "./model-capabilities.ts";

/** Where Nyte's catalog Worker publishes `catalog.json`. */
export const NYTE_CATALOG_URL = "https://nyte-catalog.daniel-fu90.workers.dev/v1/catalog.json";

const CATALOG_KEY = "catalog";

export interface ModelsRefreshOptions {
  /** False restores the stored copy without any network request. */
  allowNetwork?: boolean;
  signal?: AbortSignal;
}

export interface ModelsRefreshResult {
  aborted: boolean;
  /** Why the catalog couldn't be updated. The last good copy stays. */
  error?: Error;
}

export interface ModelsRequestTransforms {
  transformHeaders?: (headers: ProviderHeaders) => ProviderHeaders | Promise<ProviderHeaders>;
}

export type ModelsApiStreamOptions<TApi extends Api> = ApiStreamOptions<TApi> &
  ModelsRequestTransforms;

export type ModelsSimpleStreamOptions = SimpleStreamOptions & ModelsRequestTransforms;

export interface CreateModelsOptions {
  credentials?: CredentialStore;
  modelsStore?: ModelsStore;
  authContext?: AuthContext;
  /** Used for the catalog and for requests that bring no fetch of their own. Defaults to `globalThis.fetch`. */
  fetch?: FetchFunction;
  /** Where to download `catalog.json`. Tests point it elsewhere. */
  catalogUrl?: string;
  /** False leaves out the built-in provider rows; the built-in wire formats and sign-ins are always there. */
  builtinProviders?: boolean;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error), { cause: error });
}

/**
 * The providers, their models and accounts, and the calls to them. A plugin
 * extends it with `addProvider`, `addApi` and `addSignIn`.
 */
export class Models {
  private readonly registered = new Map<string, ProviderRow>();
  private rows = new Map<string, ProviderRow>();
  private published = new Map<string, CatalogFile["providers"][number]>();
  private catalog: CatalogFile | undefined;
  private ownConfig: ModelsConfig = { providers: {} };
  private readonly apis = new Map<string, WireApi>();
  private readonly flows = new Map<string, SignInFlow>();
  private readonly built = new Map<string, readonly Model[]>();
  private readonly refreshes = serial();
  private readonly accountLimits = new AccountLimitsCache();
  private readonly activeAccounts = new Map<string, string | null>();
  private readonly credentials: CredentialStore;
  private readonly modelsStore: ModelsStore;
  private readonly authContext: AuthContext;
  private readonly fetch: FetchFunction;
  private readonly catalogUrl: string;

  constructor(options: CreateModelsOptions = {}) {
    this.credentials = options.credentials ?? new InMemoryCredentialStore();
    this.modelsStore = options.modelsStore ?? new InMemoryModelsStore();
    this.authContext = options.authContext ?? defaultProviderAuthContext();
    this.fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.catalogUrl = options.catalogUrl ?? NYTE_CATALOG_URL;

    for (const api of BUILTIN_APIS) this.apis.set(api.id, api);

    for (const flow of BUILTIN_SIGN_INS) this.flows.set(flow.id, flow);

    for (const row of options.builtinProviders === false ? [] : BUILTIN_PROVIDERS) {
      this.registered.set(row.id, row);
    }

    this.configure();
  }

  /** Registers a provider row, replacing one with the same id. It takes the catalog's address and models under its id. */
  addProvider(row: ProviderRow): void {
    this.registered.set(row.id, row);
    this.configure();
  }

  /** Registers a wire format, replacing one with the same id. */
  addApi(api: WireApi): void {
    this.apis.set(api.id, api);
    this.built.clear();
  }

  /** Registers a sign-in flow, replacing one with the same id. */
  addSignIn(flow: SignInFlow): void {
    this.flows.set(flow.id, flow);
  }

  /**
   * The owner's own config, in the shape of Pi's `models.json`, replacing the
   * previous one. It applies last, on top of Nyte's catalog, so it can change
   * a model, add one, or add a provider.
   */
  setModelsConfig(config: ModelsConfig): void {
    this.ownConfig = config;
    this.configure();
  }

  private configure(): void {
    this.published = new Map((this.catalog?.providers ?? []).map((each) => [each.row.id, each]));
    const rows = [
      ...[...this.published.values()].map(({ row }) => ({
        ...row,
        ...this.registered.get(row.id),
      })),
      ...[...this.registered.values()].filter((row) => !this.published.has(row.id)),
    ];
    this.rows = new Map(configureRows(rows, this.ownConfig).map((row) => [row.id, row]));
    this.built.clear();
  }

  getProviders(): readonly ProviderRow[] {
    return [...this.rows.values()];
  }

  getProvider(id: string): ProviderRow | undefined {
    return this.rows.get(id);
  }

  getSignIn(flow: string): SignInFlow | undefined {
    return this.flows.get(flow);
  }

  /** The last known models of one provider or all, with their fast and Daybreak variants. Never a network call. */
  getModels(provider?: string): readonly Model[] {
    const rows = provider === undefined ? this.getProviders() : [this.rows.get(provider)];

    return rows.flatMap((row) => (row === undefined ? [] : this.providerModels(row)));
  }

  getModel(provider: string, id: string): Model | undefined {
    return this.getModels(provider).find((model) => model.id === id);
  }

  private providerModels(row: ProviderRow): readonly Model[] {
    const cached = this.built.get(row.id);

    if (cached !== undefined) return cached;
    const usable = row.api === undefined || this.apis.has(row.api);
    const catalog = (this.published.get(row.id)?.models ?? []).filter(
      (model) => model.api === row.api,
    );
    const models = usable ? withModeVariants(configureModels(catalog, row, this.ownConfig)) : [];
    this.built.set(row.id, models);

    return models;
  }

  /**
   * Restores the stored catalog, then, with the network allowed, asks Nyte's
   * catalog whether it changed and keeps the new copy if it did. A failure
   * is returned, not thrown, and leaves the last good copy.
   */
  async refresh(options: ModelsRefreshOptions = {}): Promise<ModelsRefreshResult> {
    const signal = operationSignal(options.signal);

    if (signal.aborted) return { aborted: true };
    const run = this.refreshes.run(() => this.update(options.allowNetwork ?? true, signal));

    try {
      const error = await raceWithAbortSignal(run, signal);

      return error === undefined ? { aborted: false } : { aborted: false, error };
    } catch (error) {
      if (!signal.aborted) throw error;

      return { aborted: true };
    }
  }

  private async update(allowNetwork: boolean, signal: AbortSignal): Promise<Error | undefined> {
    const stored = await this.modelsStore.read(CATALOG_KEY, { signal });

    if (this.catalog === undefined) {
      this.catalog = readCatalog(stored?.data);
      this.configure();
    }

    if (!allowNetwork) return undefined;

    try {
      const headers = new Headers({ Accept: "application/json" });

      if (this.catalog !== undefined && stored?.etag !== undefined) {
        headers.set("If-None-Match", stored.etag);
      }

      const response = await this.fetch(this.catalogUrl, { headers, signal });

      if (response.status === 304) return undefined;

      if (!response.ok) {
        await response.body?.cancel();
        throw new ModelsError("model_source", `Nyte's catalog answered HTTP ${response.status}`);
      }

      const data: unknown = await response.json();
      const catalog = readCatalog(data);

      if (catalog === undefined) {
        throw new ModelsError("model_source", "Nyte's catalog sent a file of an unexpected shape");
      }

      const etag = response.headers.get("ETag");
      await this.modelsStore.write(CATALOG_KEY, etag === null ? { data } : { data, etag }, {
        signal,
      });
      this.catalog = catalog;
      this.configure();

      return undefined;
    } catch (error) {
      signal.throwIfAborted();

      return asError(error);
    }
  }

  private flow(row: ProviderRow | undefined): SignInFlow | undefined {
    for (const signIn of row?.signIn ?? []) {
      if (signIn.method === "oauth") return this.flows.get(signIn.flow);
    }

    return undefined;
  }

  private auth(row: ProviderRow): ProviderAuth {
    const apiKey = row.signIn.find((signIn) => signIn.method === "api_key");
    const oauth = this.flow(row);

    return {
      ...(apiKey?.method === "api_key"
        ? { apiKey: envApiKeyAuth(`${row.name} API key`, apiKey.env ?? [], apiKey.key) }
        : {}),
      ...(oauth === undefined ? {} : { oauth }),
    };
  }

  /** The account state a provider last reported on one of this collection's requests. Never a network call. */
  getAccountLimits(providerId: string, accountId?: string | null): AccountLimits | undefined {
    return this.accountLimits.get(
      providerId,
      accountId === undefined ? this.activeAccounts.get(providerId) : accountId,
    );
  }

  /** Read cached subscription windows, joining a bounded fetch when they are stale. */
  async fetchAccountLimits(
    providerId: string,
    options?: AuthOperationOptions,
  ): Promise<AccountLimitsResult> {
    const signal = operationSignal(options?.signal);
    signal.throwIfAborted();
    const scope = this.accountLimits.scope(providerId);
    const flow = this.flow(this.rows.get(providerId));

    if (flow?.fetchAccountLimits === undefined) {
      return scope.fetch(this.activeAccounts.get(providerId) ?? undefined, async () => undefined, {
        signal,
      });
    }

    const accounts = await this.listAccounts(providerId, { signal });
    const account = accounts.find((entry) => entry.active);

    if (
      (accounts.length > 0 && !account) ||
      (!account && (await this.checkAuth(providerId, { signal })) === undefined)
    ) {
      return {
        kind: "unavailable",
        reason: "unconfigured",
        message: "Sign in to view account usage.",
      };
    }

    return scope.fetch(
      account?.id,
      async (fetchSignal) => {
        const resolution = await this.getAuth(providerId, { signal: fetchSignal });

        if (!resolution || resolution.accountId !== account?.id) {
          this.accountLimits.invalidate(providerId);

          return undefined;
        }

        return flow.fetchAccountLimits?.({
          providerId,
          auth: resolution.auth,
          signal: fetchSignal,
        });
      },
      { signal },
    );
  }

  /** List stored accounts without reading secrets or resolving auth. */
  async listAccounts(
    providerId?: string,
    options?: AuthOperationOptions,
  ): Promise<readonly CredentialInfo[]> {
    try {
      const rows = await this.credentials.list(options);
      const selected =
        providerId === undefined ? rows : rows.filter((row) => row.providerId === providerId);
      const providers = providerId === undefined ? this.rows.keys() : [providerId];

      for (const provider of providers) {
        this.activeAccounts.set(
          provider,
          selected.find((row) => row.providerId === provider && row.active)?.id ?? null,
        );
      }

      return selected;
    } catch (error) {
      throw new ModelsError(
        "auth",
        `Credential store list failed${providerId ? ` for ${providerId}` : ""}`,
        { cause: error },
      );
    }
  }

  /** Select the account used by new requests; already-started requests retain their account. */
  async selectAccount(
    providerId: string,
    accountId: string,
    options?: AuthOperationOptions,
  ): Promise<void> {
    const signal = operationSignal(options?.signal);
    signal.throwIfAborted();

    if (!this.rows.has(providerId)) {
      throw new ModelsError("provider", `Unknown provider: ${providerId}`);
    }

    let changed = false;

    await this.credentials.modify(
      providerId,
      async (current) => {
        if (!current?.accounts.some((account) => account.id === accountId)) {
          throw new ModelsError("auth", `Unknown account for ${providerId}: ${accountId}`);
        }

        if (current.active === accountId) return undefined;
        changed = true;

        return { ...current, active: accountId };
      },
      { signal },
    );

    this.activeAccounts.set(providerId, accountId);

    if (changed) this.accountLimits.invalidate(providerId);
  }

  /** Rename a stored account; the label is trimmed and must not be empty. */
  async renameAccount(
    providerId: string,
    accountId: string,
    label: string,
    options?: AuthOperationOptions,
  ): Promise<void> {
    const signal = operationSignal(options?.signal);
    signal.throwIfAborted();
    const name = label.trim();

    if (name === "") throw new ModelsError("auth", "Enter an account name.");

    if (!this.rows.has(providerId)) {
      throw new ModelsError("provider", `Unknown provider: ${providerId}`);
    }

    await this.credentials.modify(
      providerId,
      async (current) => {
        const account = current?.accounts.find((entry) => entry.id === accountId);

        if (!current || !account) {
          throw new ModelsError("auth", `Unknown account for ${providerId}: ${accountId}`);
        }

        if (account.label === name) return undefined;

        return {
          ...current,
          accounts: current.accounts.map((entry) =>
            entry.id === accountId ? { ...entry, label: name } : entry,
          ),
        };
      },
      { signal },
    );
  }

  /**
   * Check whether a provider has complete auth configuration without refreshing OAuth. A stored
   * credential answers from `CredentialStore.list()`, so no secret is read.
   */
  checkAuth(providerId: string, options?: AuthOperationOptions): Promise<AuthCheck | undefined> {
    const signal = operationSignal(options?.signal);

    const check = (async (): Promise<AuthCheck | undefined> => {
      signal.throwIfAborted();
      const row = this.rows.get(providerId);

      if (!row) return undefined;
      const accounts = await this.listAccounts(providerId, { signal });
      const stored = accounts.find((account) => account.active);
      const { apiKey, oauth } = this.auth(row);

      if (accounts.length > 0 && stored === undefined) return undefined;

      if (stored?.type === "api_key") {
        return apiKey ? { source: "stored credential", type: "api_key" } : undefined;
      }

      try {
        if (stored?.type === "oauth") {
          if (oauth?.check) return await oauth.check({ ctx: this.authContext, signal });

          return oauth && { source: "OAuth", type: "oauth" };
        }

        const input = { ctx: this.authContext, credential: undefined, signal };

        if (apiKey?.check) return await apiKey.check(input);
        const resolution = await apiKey?.resolve(input);

        return resolution && { source: resolution.source, type: "api_key" };
      } catch (error) {
        throw new ModelsError("auth", `Auth check failed for provider ${row.id}`, { cause: error });
      }
    })();

    return raceWithAbortSignal(check, signal);
  }

  /** The models of every provider the owner is signed in to, and of every provider that keeps its own sign-in. */
  getAvailable(providerId?: string, options?: AuthOperationOptions): Promise<readonly Model[]> {
    const signal = operationSignal(options?.signal);

    const available = (async () => {
      signal.throwIfAborted();
      const rows =
        providerId === undefined
          ? this.getProviders()
          : [this.rows.get(providerId)].filter((row) => row !== undefined);
      const signedIn = await Promise.all(
        rows.map(
          async (row) =>
            row.signIn.length === 0 || (await this.checkAuth(row.id, { signal })) !== undefined,
        ),
      );

      return rows.flatMap((row, index) => (signedIn[index] ? this.providerModels(row) : []));
    })();

    return raceWithAbortSignal(available, signal);
  }

  /**
   * Resolve provider-scoped auth by provider id, or provider auth plus static
   * model headers when passed a model. Resolves `undefined` when the provider
   * is unknown or unconfigured. Rejects with `ModelsError`: code "oauth" when a
   * token refresh fails (the stored credential is kept for retry), code "auth"
   * when api-key resolution or the credential store fails.
   */
  getAuth(providerId: string, overrides?: AuthResolutionOverrides): Promise<AuthResult | undefined>;
  getAuth(model: Model, overrides?: AuthResolutionOverrides): Promise<AuthResult | undefined>;
  async getAuth(
    providerOrModel: string | Model,
    overrides?: AuthResolutionOverrides,
  ): Promise<AuthResult | undefined> {
    const signal = operationSignal(overrides?.signal);
    const providerId =
      typeof providerOrModel === "string" ? providerOrModel : providerOrModel.provider;
    const row = this.rows.get(providerId);

    if (!row) return undefined;
    const result = await resolveProviderAuth(
      { id: row.id, auth: this.auth(row) },
      this.credentials,
      this.authContext,
      { ...overrides, signal },
    );

    if (!result || typeof providerOrModel === "string" || !providerOrModel.headers) return result;
    const headers = await resolveHeaders(providerOrModel.headers, this.authContext, signal);

    return {
      ...result,
      auth: { ...result.auth, headers: mergeProviderHeaders(result.auth.headers, headers) },
    };
  }

  async login(
    providerId: string,
    type: AuthType,
    interaction: AuthInteraction,
    label?: string,
  ): Promise<Credential> {
    const signal = operationSignal(interaction.signal);
    signal.throwIfAborted();
    const row = this.rows.get(providerId);

    if (!row) throw new ModelsError("provider", `Unknown provider: ${providerId}`);
    const auth = this.auth(row);
    const method = type === "oauth" ? auth.oauth : auth.apiKey;

    if (!method?.login) {
      throw new ModelsError("auth", `${row.name} does not support ${type} login`);
    }

    const accounts = await this.listAccounts(providerId, { signal });
    const name =
      label?.trim() || (accounts.length === 0 ? "Default" : `Account ${accounts.length + 1}`);
    const loginOperation: Promise<Credential> = method.login({ ...interaction, signal });
    const credential = await raceWithAbortSignal(loginOperation, signal);

    if (
      credential.type === "api_key" &&
      credential.key !== undefined &&
      credential.key.trim() === ""
    ) {
      throw new ModelsError("auth", "Enter an API key.");
    }

    let mutationStarted = false;
    let markMutationStarted: (() => void) | undefined;

    const started = new Promise<void>((resolve) => {
      markMutationStarted = resolve;
    });
    const id = uuidv7();

    const mutation = this.credentials.modify(
      providerId,
      async (current) => {
        mutationStarted = true;
        markMutationStarted?.();

        return {
          active: id,
          accounts: [...(current?.accounts ?? []), { id, label: name, credential }],
        };
      },
      { signal },
    );

    void mutation.catch(() => {});

    try {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          if (!mutationStarted) reject(signal.reason);
        };

        signal.addEventListener("abort", onAbort, { once: true });
        void Promise.race([started, mutation])
          .finally(() => signal.removeEventListener("abort", onAbort))
          .then(() => resolve(), reject);

        if (signal.aborted) onAbort();
      });
      await mutation;
    } catch (error) {
      signal.throwIfAborted();
      throw new ModelsError("auth", `Credential store modify failed for ${providerId}`, {
        cause: error,
      });
    }

    this.activeAccounts.set(providerId, id);
    this.accountLimits.invalidate(providerId);

    return credential;
  }

  /** Remove the active account, keeping other accounts without selecting a replacement. */
  async logout(providerId: string, options?: AuthOperationOptions): Promise<void> {
    const signal = operationSignal(options?.signal);
    signal.throwIfAborted();

    try {
      const post = await this.credentials.modify(
        providerId,
        async (current) => {
          const id = current?.active;

          if (!current || id === undefined || id === null) return undefined;
          const accounts = current.accounts.filter((account) => account.id !== id);

          return { active: accounts[0]?.id ?? null, accounts };
        },
        { signal },
      );
      this.activeAccounts.set(providerId, post?.active ?? null);
    } catch (error) {
      signal.throwIfAborted();
      throw new ModelsError("auth", `Credential store delete failed for ${providerId}`, {
        cause: error,
      });
    }

    this.accountLimits.invalidate(providerId);
  }

  private requireApi(model: Model): WireApi {
    const row = this.rows.get(model.provider);
    const api = row?.api === undefined ? undefined : this.apis.get(row.api);

    if (!row) throw new ModelsError("provider", `Unknown provider: ${model.provider}`);

    if (!api || api.id !== model.api) {
      throw new ModelsError(
        "provider",
        `${row.name} has no wire format registered for "${model.api}"`,
      );
    }

    return api;
  }

  private async applyAuth<
    TModel extends Model,
    TOptions extends ProviderRequestOptions & ModelsRequestTransforms,
  >(selected: TModel, selectedOptions: TOptions | undefined) {
    const { model, options } = providerRequest(selected, selectedOptions);
    const scope = this.accountLimits.scope(model.provider);
    const resolution = await this.getAuth(model, {
      apiKey: options?.apiKey,
      env: options?.env,
      signal: options?.signal,
    });

    if (!resolution) {
      throw new ModelsError("auth", `Provider is not configured: ${model.provider}`);
    }

    const auth = resolution.auth;
    let headers =
      auth.headers || options?.headers
        ? mergeProviderHeaders(auth.headers, options?.headers)
        : undefined;

    if (options?.transformHeaders) headers = await options.transformHeaders(headers ?? {});

    const env =
      resolution.env || options?.env
        ? { ...(resolution.env ?? {}), ...(options?.env ?? {}) }
        : undefined;
    const { transformHeaders: _transformHeaders, ...providerOptions } = options ?? {};
    const onAccountLimits: ProviderRequestOptions["onAccountLimits"] = async (
      limits,
      requested,
    ) => {
      scope.observe(resolution.accountId, limits);
      await options?.onAccountLimits?.(limits, requested);
    };

    return {
      requestModel: auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model,
      requestOptions: {
        ...providerOptions,
        fetch: options?.fetch ?? this.fetch,
        apiKey: options?.apiKey ?? auth.apiKey,
        headers,
        env,
        onAccountLimits,
      },
    };
  }

  stream<TApi extends Api>(
    model: Model<TApi>,
    context: Context,
    options?: ModelsApiStreamOptions<TApi>,
  ): AssistantMessageEventStream {
    const transcript = normalizeContext(context);

    return lazyStream(baseModel(model), async () => {
      const api = this.requireApi(model);
      const { requestModel, requestOptions } = await this.applyAuth(model, options);

      return api.stream(requestModel, transcript, requestOptions);
    });
  }

  async complete<TApi extends Api>(
    model: Model<TApi>,
    context: Context,
    options?: ModelsApiStreamOptions<TApi>,
  ): Promise<AssistantMessage> {
    return this.stream(model, context, options).result();
  }

  streamSimple(
    model: Model,
    context: Context,
    options?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream {
    const transcript = normalizeContext(context);

    return lazyStream(baseModel(model), async () => {
      const api = this.requireApi(model);
      const { requestModel, requestOptions } = await this.applyAuth(model, options);

      return api.streamSimple(requestModel, transcript, requestOptions);
    });
  }

  async completeSimple(
    model: Model,
    context: Context,
    options?: ModelsSimpleStreamOptions,
  ): Promise<AssistantMessage> {
    return this.streamSimple(model, context, options).result();
  }
}

/** A model collection with the built-in wire formats, sign-ins and, unless turned off, provider rows. */
export function createModels(options?: CreateModelsOptions): Models {
  return new Models(options);
}
