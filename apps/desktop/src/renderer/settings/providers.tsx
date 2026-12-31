import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { StoreModel } from "@nyte-ai/sdk/server";
import { useEffectEvent, useRef, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { toast } from "@nyte-ai/ui/toast";
import { Icon } from "@nyte-ai/ui/icon";
import { Badge } from "@nyte-ai/ui/badge";
import { Button } from "@nyte-ai/ui/button";
import { Card } from "@nyte-ai/ui/card";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@nyte-ai/ui/menu";
import { Input } from "@nyte-ai/ui/input";
import { PasswordField } from "@nyte-ai/ui/password-field";
import { Switch } from "@nyte-ai/ui/switch";
import { providerIcon } from "../models/picker-state.ts";
import type { ModelCatalog, ModelOption, ModelListing, ProviderStatus } from "@nyte-ai/sdk/view";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { openExternal } from "../lib/open-external.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { settingsPatterns } from "../theme/settings-patterns.stylex.ts";
import { ConnectionMenu, ConnectionRow } from "./connection-list.tsx";
import {
  cancelLogin,
  startLogin,
  useGoingLogins,
  useLoginAttempt,
} from "../account/login-attempts.ts";
import type { LoginMethod } from "../account/login-attempts.ts";
import { AddProviderDialog } from "./add-provider.tsx";
import { AgentUpdateControl, AgentUpdateDetail, AgentUpdates } from "./agent-updates.tsx";
import { providerGroups, providerState } from "./provider-state.ts";
import { modelsSettingsStyles as styles } from "./providers.stylex.ts";
import { signInStyles } from "../account/sign-in.stylex.ts";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { signInPanel } from "../account/sign-in-panels.tsx";
import { formatTokens, listingParams, modelSummary, runsOwnLoop } from "@nyte-ai/sdk/view";
import { Notice } from "./usage-parts.tsx";

const popularProviders = [
  { id: "opencode-go", description: "Subscription plan", recommended: true },
  {
    id: "opencode",
    description: "Claude, GPT, Gemini, and others",
    recommended: true,
  },
  {
    id: "github-copilot",
    description: "Coding models through your GitHub Copilot subscription",
    recommended: false,
  },
  { id: "google", description: "Gemini models", recommended: false },
  { id: "anthropic", description: "Claude models", recommended: false },
  { id: "openai", description: "GPT and reasoning models", recommended: false },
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

const starterProviders: ReadonlySet<string> = new Set(["opencode", "anthropic", "openai"]);

const installableAgents = [
  { id: "claude-code", name: "Claude Code", url: "https://code.claude.com" },
  { id: "codex-cli", name: "Codex", url: "https://developers.openai.com/codex" },
];

const FILTER_FROM = 12;

function ModelList({
  connection,
  provider,
  models,
}: {
  connection: Connection;
  provider: ProviderStatus;
  models: readonly ModelOption[];
}): ReactElement {
  const setListing = useMutation({
    mutationFn: (input: {
      readonly models: readonly StoreModel[];
      readonly listing: ModelListing;
    }) =>
      connection.call("models.set_listings", {
        listings: input.models.map((model) => listingParams(model, input.listing)),
      }),
    onError: (error: Error) =>
      toast.add({
        type: "error",
        title: "Couldn't change the models shown.",
        description: error.message,
      }),
  });
  const [query, setQuery] = useState("");
  const ownLoop = runsOwnLoop(provider.kind);
  const needle = query.trim().toLowerCase();
  const listed = models.filter((option) =>
    `${option.name} ${option.id}`.toLowerCase().includes(needle),
  );
  const hidden = listed.filter((option) => option.listing === "hidden");

  return (
    <Card variant="outline" padding={0} gap={0}>
      <div {...props(text.sm, styles.modelPanelHeader)}>
        <span>Starred models appear first</span>
        {listed.length > 1 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setListing.mutate({
                models: (hidden.length > 0
                  ? hidden
                  : listed.filter((option) => option.listing !== "favorite")
                ).map((option) => ({ provider: option.provider, id: option.id })),
                listing: hidden.length > 0 ? "shown" : "hidden",
              })
            }
          >
            {hidden.length > 0 ? "Show All" : "Hide All"}
          </Button>
        )}
      </div>
      {models.length > FILTER_FROM && (
        <div {...props(styles.modelFilter)}>
          <Input
            size="sm"
            icon="search"
            aria-label={`Filter ${provider.name} models`}
            autoComplete="off"
            spellCheck={false}
            placeholder={`Filter ${String(models.length)} models`}
            value={query}
            onValueChange={setQuery}
          />
        </div>
      )}
      <ul aria-label={`${provider.name} models`} {...props(styles.modelList)}>
        {listed.map((option) => {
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
    </Card>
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
  const fieldProps = {
    "aria-label": label,
    autoComplete: "off",
    spellCheck: false,
    placeholder,
    value: draft,
    disabled: pending,
    xstyle: signInStyles.keyInput,
    onValueChange: setDraft,
  };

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
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }}
    >
      <div {...props(signInStyles.keyRow)}>
        {secret ? (
          <PasswordField ref={field} variant="code" toggleLabel={`Show ${label}`} {...fieldProps} />
        ) : (
          <Input ref={field} {...fieldProps} />
        )}
        <Button type="submit" variant="solid" tone="primary" loading={pending} disabled={!ready}>
          {submitLabel}
        </Button>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {hint !== undefined && <span {...props(text.sm, styles.keyHint)}>{hint}</span>}
    </form>
  );
}

export function ProviderRow({
  connection,
  provider,
  models,
  switchedOff = false,
  adding = false,
  updatable = false,
  onDismiss,
}: {
  connection: Connection;
  provider: ProviderStatus;
  models: readonly ModelOption[];
  switchedOff?: boolean;
  adding?: boolean;
  /** Whether the row itself offers the agent's update. */
  updatable?: boolean;
  onDismiss?: () => void;
}): ReactElement {
  const [keyFormOpen, setKeyFormOpen] = useState(
    adding && provider.sign_in.every((method) => method.method === "api_key"),
  );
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
      if (adding) setModelsOpen(true);
      toast.add(
        outcome.note === undefined
          ? { type: "success", title: `Connected to ${provider.name}` }
          : { type: "warning", title: `Saved the ${provider.name} key`, description: outcome.note },
      );
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: `Couldn’t sign in to ${provider.name}.`,
        description: error.message,
      }),
  });

  const logout = useMutation({
    mutationFn: async (account: string) => {
      await connection.call("accounts.remove", { provider: provider.id, account });
    },
    onSuccess: () => toast.add({ type: "success", title: `Signed out of ${provider.name}` }),
    onError: () => toast.add({ type: "error", title: `Couldn’t sign out of ${provider.name}.` }),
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
        title: "Couldn’t rename the account.",
        description: error.message,
      }),
  });

  const switchAccount = useMutation({
    mutationFn: async (account: string) => {
      await connection.call("accounts.select", { provider: provider.id, account });
    },
    onError: () =>
      toast.add({ type: "error", title: `Couldn’t switch ${provider.name} accounts.` }),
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

  const switchOn = useMutation({
    mutationFn: (enabled: boolean) =>
      connection.call("models.set_enabled", { provider: provider.id, enabled }),
    onError: (error: Error) =>
      toast.add({
        type: "error",
        title: `Couldn't switch ${provider.name} on or off.`,
        description: error.message,
      }),
  });

  const busy = login.isPending || logout.isPending;
  const harness = provider.kind === "harness";
  const agent = provider.kind === "acp";
  const flows = provider.sign_in.filter((method) => method.method !== "api_key");
  const browser = flows[0];
  const apiKey = provider.sign_in.find((method) => method.method === "api_key");

  const waiting =
    attempt?.cancelling === true
      ? "Cancelling"
      : attempt?.asked?.kind === "choice"
        ? "Choose an option to continue"
        : attempt?.asked?.kind === "prompt"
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
      ? "Configured via models.json or environment"
      : !disconnected
        ? models.length > 0
          ? `${modelSummary(models)}${provider.version === undefined ? "" : ` \u00B7 Version ${provider.version}`}`
          : harness
            ? `Sign in via ${provider.name}`
            : undefined
        : agent || harness
          ? signsInHere
            ? "Sign in to connect"
            : `Sign in via ${provider.name}`
          : (popular?.description ??
            (browser !== undefined && apiKey !== undefined
              ? "Sign in or add an API key"
              : apiKey !== undefined
                ? "Add an API key to connect"
                : browser !== undefined
                  ? "Sign in to connect"
                  : "Configured via environment")));

  const update = updatable ? provider.update : undefined;
  const connect = agent ? "Sign In" : "Connect Provider";
  const signInLabel = (name: string): string =>
    flows.length > 1 ? `Sign In with ${name}…` : "Sign In…";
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
          <MenuSeparator />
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
      {agent ? undefined : provider.sign_in.length === 1 ? (
        <MenuItem
          icon="plus"
          onClick={() => (browser === undefined ? addKey() : signIn(browser.method))}
        >
          Add Account…
        </MenuItem>
      ) : (
        <MenuSub>
          <MenuSubTrigger icon="plus">Add Account</MenuSubTrigger>
          <MenuSubContent finalFocus={() => keyField.current ?? true}>
            {flows.map((flow) => (
              <MenuItem key={flow.method} layout="plain" onClick={() => signIn(flow.method)}>
                {signInLabel(flow.name)}
              </MenuItem>
            ))}
            {apiKey !== undefined && (
              <MenuItem layout="plain" onClick={addKey}>
                Add API Key…
              </MenuItem>
            )}
          </MenuSubContent>
        </MenuSub>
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
  ) : undefined;

  return (
    <ConnectionRow
      glyph={<Icon name={providerIcon(provider.id)} size="lg" />}
      title={
        <span {...props(styles.providerTitle)}>
          {provider.name}
          {badge !== undefined && <Badge>{badge}</Badge>}
        </span>
      }
      detail={
        update === undefined ? (
          detail
        ) : (
          <AgentUpdateDetail
            update={update}
            before={`${detail ?? ""}. Version ${update.latest} is available`}
          />
        )
      }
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
          <span {...props(styles.controls)}>
            {update !== undefined && (
              <AgentUpdateControl connection={connection} agent={provider} update={update} />
            )}
            {adding && !keyFormOpen && onDismiss !== undefined && (
              <Button variant="ghost" disabled={busy} onClick={onDismiss}>
                Cancel
                <span {...props(srOnly)}> adding {provider.name}</span>
              </Button>
            )}
            {!signsInHere ? undefined : flows.length + (apiKey === undefined ? 0 : 1) > 1 ? (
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
                    signIn(browser.method);
                  } else {
                    login.reset();
                    setKeyFormOpen((open) => !open);
                  }
                }}
              >
                {browser === undefined ? connect : `${connect}…`}
                <span {...props(srOnly)}>
                  {agent ? " to " : " "}
                  {provider.name}
                </span>
              </Button>
            )}
          </span>
        ) : (
          <span {...props(styles.controls)}>
            {status}
            {(harness || agent) && (
              <Switch
                label={`Use ${provider.name}`}
                checked={!switchedOff}
                onCheckedChange={(enabled) => switchOn.mutate(enabled)}
              />
            )}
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
        signInPanel(provider.id, attempt) ??
        (keyFormOpen && apiKey !== undefined ? (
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
              if (disconnected) onDismiss?.();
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
        ) : undefined)
      }
    />
  );
}

/**
 * With `suggest`, a few providers to start with are rows before they are connected. So are Claude Code
 * and Codex when they aren't installed, once the engine has looked for them.
 */
export function ProvidersSettings({
  connection,
  catalog,
  error,
  suggest = false,
}: {
  readonly connection: Connection;
  readonly catalog: ModelCatalog | undefined;
  readonly error: string | undefined;
  readonly suggest?: boolean;
}): ReactElement | null {
  const [finding, setFinding] = useState(false);
  const [adding, setAdding] = useState<string>();
  const going = useGoingLogins();
  const signedOut =
    catalog?.providers.some(
      (provider) =>
        runsOwnLoop(provider.kind) && !provider.configured && provider.sign_in.length === 0,
    ) === true;
  const [looked, setLooked] = useState(false);
  const lookAgain = useEffectEvent((only: "changeable" | "any") => {
    if (only === "any" || signedOut || suggest) {
      void connection.call("models.refresh", {}).then(
        () => setLooked(true),
        () => undefined,
      );
    }
  });

  useMountEffect(() => {
    const onFocus = (): void => lookAgain("changeable");

    lookAgain("any");
    window.addEventListener("focus", onFocus);

    return () => window.removeEventListener("focus", onFocus);
  });

  if (catalog === undefined) {
    if (error === undefined) return null;

    return (
      <div role="alert" title={error} {...props(text.sm, intent.danger, styles.alert)}>
        Couldn&rsquo;t load providers.
      </div>
    );
  }

  const groups = providerGroups(
    catalog.providers,
    popularProviders.map((entry) => entry.id),
  );
  const starters = suggest ? starterProviders : new Set<string>();
  const suggestedRows = groups.suggested.filter(({ id }) => starters.has(id));
  const suggestedToAdd = groups.suggested.filter(({ id }) => !starters.has(id));
  const addable = [...suggestedToAdd, ...groups.rest];
  const pending = addable.filter(
    (provider) => provider.id === adding || going.includes(provider.id),
  );
  const modelProviders = [...groups.added, ...pending];

  const missing =
    suggest && looked
      ? installableAgents.filter(({ id }) => !catalog.providers.some((each) => each.id === id))
      : [];
  const rows = (providers: typeof catalog.providers): ReactElement => (
    <Card variant="filled" padding={0} gap={0} xstyle={settingsPatterns.groupClip}>
      {providers.map((provider) => (
        <ProviderRow
          key={provider.id}
          connection={connection}
          provider={provider}
          models={catalog.models.filter((option) => option.provider === provider.id)}
          switchedOff={catalog.disabled.includes(provider.id)}
          adding={pending.includes(provider)}
          updatable={suggest}
          onDismiss={() => setAdding(undefined)}
        />
      ))}
      {missing.map((agent) => (
        <ConnectionRow
          key={agent.id}
          glyph={<Icon name={providerIcon(agent.id)} size="lg" />}
          title={<span {...props(styles.providerTitle)}>{agent.name}</span>}
          detail="Not found on this Mac"
          control={
            <Button variant="outline" onClick={() => openExternal(agent.url)}>
              Install…<span {...props(srOnly)}> {agent.name}</span>
            </Button>
          }
        />
      ))}
    </Card>
  );

  const found = [...groups.harnesses, ...groups.agents];
  const listed = [...modelProviders, ...found, ...suggestedRows];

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
      {!suggest && (
        <AgentUpdates
          connection={connection}
          agents={catalog.providers.filter(
            ({ id, update }) => update !== undefined && !catalog.disabled.includes(id),
          )}
        />
      )}
      <section aria-label="Providers" {...props(settingsPatterns.section)}>
        <div {...props(styles.sectionBar)}>
          <div {...props(settingsPatterns.sectionHeader, styles.sectionBarTitle)}>
            <h2 {...props(text.base, settingsPatterns.sectionTitle)}>Providers</h2>
          </div>
          <Button
            variant="outline"
            icon="plus"
            disabled={addable.length === 0}
            onClick={() => setFinding(true)}
          >
            Add Provider…
          </Button>
        </div>
        {listed.length + missing.length > 0 && rows(listed)}
      </section>
      <AddProviderDialog
        open={finding}
        suggested={suggestedToAdd}
        rest={groups.rest}
        describe={(provider) =>
          popularProviders.find((entry) => entry.id === provider.id)?.description
        }
        onOpenChange={setFinding}
        onAdd={(provider) => setAdding(provider.id)}
      />
    </section>
  );
}
