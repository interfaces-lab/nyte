import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { StoreModel } from "@nyte-ai/sdk/server";
import { useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { toast } from "@nyte-ai/ui/toast";
import { Icon } from "@nyte-ai/ui/icon";
import { Button } from "@nyte-ai/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Input } from "@nyte-ai/ui/input";
import { Switch } from "@nyte-ai/ui/switch";
import { providerIcon } from "../models/picker-state.ts";
import type { ModelCatalog, ModelOption, ModelListing, ProviderStatus } from "@nyte-ai/sdk/view";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useMutation } from "../lib/use-mutation.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { ConnectionMenu, ConnectionRow, ConnectionStatus } from "./connection-list.tsx";
import { cancelLogin, startLogin, useLoginAttempt } from "../account/login-attempts.ts";
import type { LoginMethod } from "../account/login-attempts.ts";
import { LimitCards } from "./limits.tsx";
import { providerGroups, providerState } from "./provider-state.ts";
import { modelsSettingsStyles as styles } from "./providers.stylex.ts";
import { signInStyles } from "../account/sign-in.stylex.ts";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import {
  BrowserSignInPanel,
  ChoicePanel,
  DeviceCodePanel,
  PastePanel,
} from "../account/sign-in-panels.tsx";
import { formatTokens, listingParams, modelSummary, runsOwnLoop } from "@nyte-ai/sdk/view";
import { Notice } from "./usage-parts.tsx";

function useSetListing(connection: Connection) {
  return useMutation({
    mutationFn: async (input: {
      readonly models: readonly StoreModel[];
      readonly listing: ModelListing;
    }) => {
      for (const model of input.models) {
        await connection.call("models.set_listing", listingParams(model, input.listing));
      }
    },
    onError: (error: Error) =>
      toast.add({
        type: "error",
        title: "Couldn't change the models shown.",
        description: error.message,
      }),
  });
}

export const popularProviders = [
  { id: "opencode-go", description: "Low-cost subscription for everyday use", recommended: true },
  {
    id: "opencode",
    description: "Curated models including Claude, GPT, Gemini, and more",
    recommended: true,
  },
  {
    id: "github-copilot",
    description: "Coding models through your GitHub Copilot subscription",
    recommended: false,
  },
  { id: "google", description: "Gemini models from Google", recommended: false },
  { id: "anthropic", description: "Claude models from Anthropic", recommended: false },
  { id: "openai", description: "GPT and reasoning models from OpenAI", recommended: false },
  {
    id: "openai-codex",
    description: "Codex through your ChatGPT subscription",
    recommended: false,
  },
  {
    id: "openrouter",
    description: "Models from multiple providers through one API",
    recommended: false,
  },
];

function ModelList({
  connection,
  provider,
  models,
}: {
  connection: Connection;
  provider: ProviderStatus;
  models: readonly ModelOption[];
}): ReactElement {
  const setListing = useSetListing(connection);
  const ownLoop = runsOwnLoop(provider.kind);
  const hidden = models.filter((option) => option.listing === "hidden");

  return (
    <div {...props(styles.modelPanel)}>
      <div {...props(text.sm, styles.modelPanelHeader)}>
        <span>Pick a model from the composer’s model menu. Starred models show first</span>
        {models.length > 1 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setListing.mutate({
                models: (hidden.length > 0
                  ? hidden
                  : models.filter((option) => option.listing !== "favorite")
                ).map((option) => ({ provider: option.provider, id: option.id })),
                listing: hidden.length > 0 ? "shown" : "hidden",
              })
            }
          >
            {hidden.length > 0 ? "Show All" : "Hide All"}
          </Button>
        )}
      </div>
      <ul aria-label={`${provider.name} models`} {...props(styles.modelList)}>
        {models.map((option) => {
          const model = [{ provider: option.provider, id: option.id }];
          const favorite = option.listing === "favorite";
          const shown = option.listing !== "hidden";

          return (
            <li key={option.key} {...props(styles.modelRow)}>
              <span {...props(text.base, styles.modelName, !shown && styles.modelHidden)}>
                <span {...props(truncate)}>{option.name}</span>
                {!ownLoop && (
                  <span {...props(text.sm, styles.modelMeta)}>
                    {formatTokens(option.contextWindow)}
                  </span>
                )}
              </span>
              <Button
                iconOnly
                size="sm"
                aria-label={favorite ? `Unstar ${option.name}` : `Star ${option.name}`}
                aria-pressed={favorite}
                disabled={!shown}
                onClick={() =>
                  setListing.mutate({ models: model, listing: favorite ? "shown" : "favorite" })
                }
              >
                <Icon name="star" variant={favorite ? "filled" : "outlined"} size="sm" />
              </Button>
              <Switch
                label={`Show ${option.name}`}
                checked={shown}
                onCheckedChange={(show) =>
                  setListing.mutate({ models: model, listing: show ? "shown" : "hidden" })
                }
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function InlineForm({
  field,
  label,
  current = "",
  secret = false,
  placeholder,
  submitLabel,
  hint,
  pending,
  onSubmit,
  onCancel,
}: {
  readonly field: RefObject<HTMLInputElement | null>;
  readonly label: string;
  readonly current?: string;
  readonly secret?: boolean;
  readonly placeholder: string;
  readonly submitLabel: string;
  readonly hint?: string;
  readonly pending: boolean;
  readonly onSubmit: (value: string) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const [draft, setDraft] = useState(current);
  const value = draft.trim();
  const ready = value !== "" && value !== current;

  useMountEffect(() => {
    field.current?.focus();
    field.current?.select();
  });

  return (
    <form
      {...props(styles.keyForm)}
      onSubmit={(event) => {
        event.preventDefault();

        if (!pending && ready) onSubmit(value);
      }}
    >
      <div {...props(signInStyles.keyRow)}>
        <Input
          ref={field}
          variant={secret ? "code" : undefined}
          type={secret ? "password" : undefined}
          aria-label={label}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={draft}
          disabled={pending}
          xstyle={signInStyles.keyInput}
          onValueChange={setDraft}
        />
        <Button type="submit" variant="solid" tone="primary" loading={pending} disabled={!ready}>
          {submitLabel}
        </Button>
        <Button variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {hint !== undefined && <span {...props(text.sm, styles.keyHint)}>{hint}</span>}
    </form>
  );
}

function ProviderRow({
  connection,
  provider,
  models,
}: {
  connection: Connection;
  provider: ProviderStatus;
  models: readonly ModelOption[];
}): ReactElement {
  const [keyFormOpen, setKeyFormOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const keyField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const attempt = useLoginAttempt(provider.id);
  const state = providerState(provider);
  const disconnected = state === "disconnected";
  const unknown = state === "unknown";
  const accounts = provider.accounts;
  const active = accounts.find((account) => account.active === true);

  const login = useMutation({
    mutationFn: (method: LoginMethod) => startLogin(connection, provider.id, method),
    onSuccess: (outcome) => {
      if (outcome.kind === "cancelled") return;
      setKeyFormOpen(false);
      toast.add({ type: "success", title: `Connected to ${provider.name}` });
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: `Couldn't sign in to ${provider.name}. Try again.`,
        description: error.message,
      }),
  });

  const logout = useMutation({
    mutationFn: async (account: string) => {
      await connection.call("accounts.remove", { provider: provider.id, account });
    },
    onSuccess: () => toast.add({ type: "success", title: `Signed out of ${provider.name}` }),
    onError: () =>
      toast.add({ type: "error", title: `Couldn't sign out of ${provider.name}. Try again.` }),
  });

  const rename = useMutation({
    mutationFn: async (input: { readonly account: string; readonly label: string }) => {
      await connection.call("accounts.rename", { provider: provider.id, ...input });
    },
    onSuccess: (_result, input) => {
      setRenameOpen(false);
      toast.add({ type: "success", title: `Renamed account to ${input.label}` });
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: "Couldn't rename the account. Try again.",
        description: error.message,
      }),
  });

  const switchAccount = useMutation({
    mutationFn: async (account: string) => {
      await connection.call("accounts.select", { provider: provider.id, account });
    },
    onError: () =>
      toast.add({ type: "error", title: `Couldn't switch ${provider.name} accounts. Try again.` }),
  });

  const signIn = (method: string): void => {
    setRenameOpen(false);
    setModelsOpen(false);
    login.mutate({ kind: "browser", method });
  };

  const addKey = (): void => {
    login.reset();
    setRenameOpen(false);
    setModelsOpen(false);
    setKeyFormOpen(true);
  };

  const busy = login.isPending || logout.isPending;
  const harness = provider.kind === "harness";
  const agent = provider.kind === "acp";
  const flows = provider.sign_in.filter((method) =>
    agent ? method.method !== "api_key" : method.method === "oauth",
  );
  const browser = flows[0];
  const apiKey = provider.sign_in.find((method) => method.method === "api_key");

  const waiting =
    attempt?.cancelling === true
      ? "Cancelling"
      : attempt?.choice !== undefined
        ? "Choose an option to continue"
        : attempt?.prompt !== undefined
          ? "Waiting for your answer"
          : attempt?.deviceCode !== undefined
            ? "Waiting for approval"
            : attempt?.method === "browser"
              ? "Waiting for the browser"
              : undefined;

  const popular = popularProviders.find((entry) => entry.id === provider.id);

  const badge = disconnected && popular?.recommended === true ? "Recommended" : undefined;

  const signsInHere = browser !== undefined || apiKey !== undefined;

  const detail =
    waiting ??
    (unknown
      ? "Connects through the environment"
      : !disconnected
        ? models.length > 0
          ? modelSummary(models)
          : harness
            ? `No models yet. Sign in inside ${provider.name}`
            : undefined
        : agent
          ? signsInHere
            ? "Sign in to connect"
            : `Sign in from ${provider.name} itself`
          : (popular?.description ??
            (browser !== undefined && apiKey !== undefined
              ? "Sign in, or add an API key"
              : apiKey !== undefined
                ? "Add an API key to connect"
                : browser !== undefined
                  ? "Sign in to connect"
                  : "Connects through the environment")));

  const connect = agent ? "Sign In" : "Connect Provider";
  const signInLabel = (name: string): string =>
    flows.length > 1 ? `Sign In with ${name}` : "Sign In";
  const canSignOut = !disconnected && !unknown && signsInHere && accounts.length > 0;
  const browsable = !disconnected && !unknown && models.length > 0;

  const status = canSignOut ? (
    <ConnectionMenu
      label={provider.name}
      loading={logout.isPending || switchAccount.isPending}
      disabled={login.isPending}
      finalFocus={() => nameField.current ?? keyField.current ?? true}
    >
      {accounts.length > 1 && !agent ? (
        <MenuGroup>
          <MenuGroupLabel>Accounts</MenuGroupLabel>
          <MenuRadioGroup value={active?.id ?? null}>
            {accounts.map((account) => (
              <MenuRadioItem
                key={account.id}
                value={account.id}
                onClick={() => {
                  if (account.active === true) return;
                  setRenameOpen(false);
                  switchAccount.mutate(account.id);
                }}
              >
                {account.label}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
      ) : (
        active !== undefined && (
          <MenuGroup>
            <MenuGroupLabel>{active.label}</MenuGroupLabel>
          </MenuGroup>
        )
      )}
      {active !== undefined && !agent && (
        <MenuItem
          icon="pencil"
          onClick={() => {
            rename.reset();
            setModelsOpen(false);
            setRenameOpen(true);
          }}
        >
          Rename Account…
        </MenuItem>
      )}
      {!agent && (
        <MenuGroup>
          <MenuGroupLabel>Add Account</MenuGroupLabel>
          {flows.map((flow) => (
            <MenuItem key={flow.method} onClick={() => signIn(flow.method)}>
              {signInLabel(flow.name)}
            </MenuItem>
          ))}
          {apiKey !== undefined && (
            <MenuItem icon="key" onClick={addKey}>
              Add API Key…
            </MenuItem>
          )}
        </MenuGroup>
      )}
      <MenuSeparator />
      <MenuItem
        variant="danger"
        disabled={active === undefined}
        onClick={() => {
          if (active !== undefined) logout.mutate(active.id);
        }}
      >
        {agent ? "Sign Out" : accounts.length > 1 ? "Remove Account" : "Disconnect Provider"}
      </MenuItem>
    </ConnectionMenu>
  ) : (
    <ConnectionStatus tone="on">{harness ? "Installed" : "Connected"}</ConnectionStatus>
  );

  return (
    <ConnectionRow
      glyph={<Icon name={providerIcon(provider.id)} size="lg" />}
      title={
        <span {...props(styles.providerTitle)}>
          {provider.name}
          {badge !== undefined && <span {...props(text.sm, styles.providerBadge)}>{badge}</span>}
        </span>
      }
      detail={detail}
      control={
        unknown ? undefined : attempt !== undefined && attempt.method === "browser" ? (
          <Button
            variant="outline"
            loading={attempt.cancelling}
            onClick={() => cancelLogin(provider.id)}
          >
            Cancel
          </Button>
        ) : disconnected ? (
          !signsInHere ? undefined : flows.length + (apiKey === undefined ? 0 : 1) > 1 ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button variant="outline" loading={login.isPending} disabled={busy}>
                    {connect}
                    <span {...props(srOnly)}>
                      {agent ? " to " : " "}
                      {provider.name}
                    </span>
                    <Icon name="chevron-down" size="xs" />
                  </Button>
                }
              />
              <MenuContent align="end" finalFocus={() => keyField.current ?? true}>
                {flows.map((flow) => (
                  <MenuItem key={flow.method} onClick={() => signIn(flow.method)}>
                    {signInLabel(flow.name)}
                  </MenuItem>
                ))}
                {apiKey !== undefined && (
                  <MenuItem icon="key" onClick={addKey}>
                    Add API Key…
                  </MenuItem>
                )}
              </MenuContent>
            </Menu>
          ) : (
            <Button
              variant="outline"
              loading={login.isPending}
              disabled={logout.isPending}
              aria-expanded={apiKey !== undefined ? keyFormOpen : undefined}
              onClick={() => {
                if (browser !== undefined) {
                  login.mutate({ kind: "browser", method: browser.method });
                } else {
                  login.reset();
                  setKeyFormOpen((open) => !open);
                }
              }}
            >
              {connect}
              <span {...props(srOnly)}>
                {agent ? " to " : " "}
                {provider.name}
              </span>
            </Button>
          )
        ) : (
          <span {...props(styles.controls)}>
            {status}
            {browsable && (
              <Button
                variant="outline"
                aria-expanded={modelsOpen}
                onClick={() => {
                  setRenameOpen(false);
                  setModelsOpen((open) => !open);
                }}
              >
                Models
                <span {...props(srOnly)}> for {provider.name}</span>
                <Icon name={modelsOpen ? "chevron-down" : "chevron-right"} size="xs" />
              </Button>
            )}
          </span>
        )
      }
      expansion={
        attempt?.choice !== undefined ? (
          <ChoicePanel key={attempt.choice.step} login={provider.id} choice={attempt.choice} />
        ) : attempt?.prompt !== undefined ? (
          <PastePanel key={attempt.prompt.step} login={provider.id} prompt={attempt.prompt} />
        ) : attempt?.deviceCode !== undefined ? (
          <DeviceCodePanel deviceCode={attempt.deviceCode} />
        ) : attempt?.browser !== undefined ? (
          <BrowserSignInPanel login={provider.id} browser={attempt.browser} />
        ) : keyFormOpen && apiKey !== undefined ? (
          <InlineForm
            field={keyField}
            label="API key"
            secret
            placeholder="Paste your API key"
            submitLabel="Save API Key"
            hint="Stored on this Mac"
            pending={login.isPending}
            onSubmit={(key) => login.mutate({ kind: "api_key", key })}
            onCancel={() => {
              cancelLogin(provider.id);
              login.reset();
              setKeyFormOpen(false);
            }}
          />
        ) : renameOpen && canSignOut && active !== undefined ? (
          <InlineForm
            field={nameField}
            label={`${provider.name} account name`}
            current={active.label}
            placeholder="Account name"
            submitLabel="Save"
            pending={rename.isPending}
            onSubmit={(label) => rename.mutate({ account: active.id, label })}
            onCancel={() => setRenameOpen(false)}
          />
        ) : modelsOpen && browsable ? (
          <ModelList connection={connection} provider={provider} models={models} />
        ) : undefined
      }
    />
  );
}

export function ProvidersSettings({
  connection,
  catalog,
  error,
}: {
  readonly connection: Connection;
  readonly catalog: ModelCatalog | undefined;
  readonly error: string | undefined;
}): ReactElement | null {
  if (catalog === undefined) {
    if (error === undefined) return null;

    return (
      <div role="alert" title={error} {...props(text.sm, intent.danger, styles.alert)}>
        Couldn&rsquo;t load providers. Try again.
      </div>
    );
  }

  const groups = providerGroups(
    catalog.providers,
    popularProviders.map((entry) => entry.id),
  );

  const rows = (providers: typeof catalog.providers): ReactElement => (
    <div {...props(settingsPatterns.group, styles.providerList)}>
      {providers.map((provider) => (
        <ProviderRow
          key={provider.id}
          connection={connection}
          provider={provider}
          models={catalog.models.filter((option) => option.provider === provider.id)}
        />
      ))}
    </div>
  );

  const kindSection = (
    title: string,
    description: string,
    body: ReactElement | readonly (ReactElement | null)[],
  ): ReactElement => (
    <section aria-label={title} {...props(settingsPatterns.section)}>
      <div {...props(settingsPatterns.sectionHeader)}>
        <h3 {...props(settingsPatterns.sectionTitle)}>{title}</h3>
        <p {...props(settingsPatterns.sectionDescription)}>{description}</p>
      </div>
      {body}
    </section>
  );

  const emptyNote = (text: string): ReactElement => (
    <p {...props(settingsPatterns.note, styles.none)}>{text}</p>
  );

  const stands = [
    { title: "Connected", providers: groups.connected },
    { title: "Set up outside Nyte", providers: groups.unknown },
    { title: "Popular", providers: groups.popular },
    { title: "Other", providers: groups.other },
  ].filter((group) => group.providers.length > 0);

  return (
    <section {...props(styles.providers)}>
      {catalog.problems.length > 0 && (
        <section aria-label="Provider problems" {...props(styles.problems)}>
          {catalog.problems.map((problem) => (
            <Notice key={`${problem.provider ?? ""}\n${problem.message}`}>
              {problem.provider !== undefined && (
                <>
                  Provider <span {...props(styles.problemProvider)}>{problem.provider}</span>{" "}
                  isn&rsquo;t available.{" "}
                </>
              )}
              {problem.message}
            </Notice>
          ))}
        </section>
      )}
      <LimitCards connection={connection} providers={catalog.providers} />
      {kindSection(
        "Model providers",
        "Models that Nyte calls itself. Sign in with an API key or an account.",
        stands.length === 0
          ? emptyNote("No model providers available.")
          : stands.map((group) => (
              <section key={group.title} aria-label={group.title} {...props(styles.stand)}>
                <h4 {...props(text.sm, styles.standTitle)}>{group.title}</h4>
                {rows(group.providers)}
              </section>
            )),
      )}
      {kindSection(
        "Harnesses",
        "Agents that run on this computer. Sign in inside the agent itself. A harness has full access to this computer.",
        groups.harnesses.length === 0
          ? emptyNote("No harness found. Install Claude Code, Codex or Pi, and it shows here.")
          : rows(groups.harnesses),
      )}
      {kindSection(
        "ACP agents",
        "Command-line agents that Nyte talks to over the Agent Client Protocol. An agent has full access to this computer.",
        groups.agents.length === 0
          ? emptyNote("No ACP agent found. Install Antigravity or OpenCode, and it shows here.")
          : rows(groups.agents),
      )}
    </section>
  );
}
