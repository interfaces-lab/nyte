import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsView, SettingsSetting, StoreModel, StoreThinking } from "@nyte-ai/sdk/server";
import { settingValue } from "@nyte-ai/sdk/view";
import type { ModelCatalog } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { ProvidersSettings } from "./providers.tsx";
import { OptionSelect, SettingsRow, SettingsSection } from "./rows.tsx";
import { SavedSecretsSection } from "./secrets.tsx";
import { PluginSetting, useApplySetting } from "./server-settings.tsx";

const SEARCH_PROVIDER = "web.search.provider";

const styles = create({
  controls: { display: "inline-flex", alignItems: "center", gap: space.s2, minWidth: 0 },
  dialog: { width: 520, maxWidth: "calc(100vw - 48px)" },
  secrets: { width: 640, maxWidth: "calc(100vw - 48px)" },
  key: { display: "flex", flexDirection: "column", gap: space.s3 },
});

function DefaultModel({
  connection,
  modelsView,
  catalog,
  catalogError,
}: {
  readonly connection: Connection;
  readonly modelsView: ModelsView | undefined;
  readonly catalog: ModelCatalog | undefined;
  readonly catalogError: string | undefined;
}): ReactElement {
  const setPreference = useMutation({
    mutationFn: (input: { readonly model: StoreModel; readonly thinking: StoreThinking }) =>
      connection.call("models.set_default", input),
    onError: () =>
      toast.add({ type: "error", title: "Couldn't save model preferences. Try again." }),
  });
  const listed = catalog?.models.some((option) => option.listed) ?? false;

  return (
    <SettingsSection>
      <SettingsRow
        title="Default model"
        controlWidth="wide"
        description={
          catalogError !== undefined
            ? "Couldn't load the model catalog. Try again"
            : catalog !== undefined && !listed
              ? "Add a provider below to choose one"
              : "For chats that don't pick their own"
        }
      >
        <ChatModelChip
          modelsView={modelsView}
          model={undefined}
          thinking={undefined}
          disabled={setPreference.isPending}
          onSelect={(model, thinking) => setPreference.mutate({ model, thinking })}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * Where web search goes and whether its key is saved, read from the provider and key settings.
 * `chosen` is the provider's value and `name` its title. `key` is that provider's API key
 * setting, when it has one. Returns `undefined` when the server has no web search provider setting.
 */
export function webSearch(settings: readonly SettingsSetting[]):
  | {
      readonly provider: SettingsSetting;
      readonly chosen: string;
      readonly name: string;
      readonly key: SettingsSetting | undefined;
    }
  | undefined {
  const provider = settings.find((setting) => setting.id === SEARCH_PROVIDER);

  if (provider === undefined) return undefined;
  const value = settingValue(provider);
  const chosen = typeof value === "string" ? value : "";
  const name = provider.choices?.find((choice) => choice.value === chosen)?.title ?? chosen;

  return {
    provider,
    chosen,
    name,
    key: settings.find((setting) => setting.id === `web.search.key.${chosen}`),
  };
}

function WebSearchRow({
  connection,
  settings,
}: {
  readonly connection: Connection;
  readonly settings: readonly SettingsSetting[];
}): ReactElement | null {
  const apply = useApplySetting(connection);
  const [keying, setKeying] = useState(false);
  const search = webSearch(settings);

  if (search === undefined) return null;
  const { provider, chosen, name, key } = search;

  return (
    <SettingsRow
      title="Web search"
      controlWidth="wide"
      description={
        key === undefined
          ? name
          : `${name} · ${key.set === true ? "API key saved" : "No API key, rate limited"}`
      }
    >
      <span {...props(styles.controls)}>
        <OptionSelect
          label="Web search provider"
          options={(provider.choices ?? []).map((choice) => ({
            value: choice.value,
            label: choice.title,
          }))}
          value={chosen === "" ? null : chosen}
          disabled={apply.isPending}
          onValueChange={(value) => apply.mutate({ id: provider.id, value })}
        />
        {key !== undefined && (
          <Button variant="outline" pill onClick={() => setKeying(true)}>
            {key.set === true ? "Change Key…" : "Add Key…"}
          </Button>
        )}
      </span>
      {keying && key !== undefined && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (!open) setKeying(false);
          }}
        >
          <Dialog.Popup xstyle={styles.dialog}>
            <Dialog.Header>
              <Dialog.Title>{key.title}</Dialog.Title>
              <Dialog.Description>{key.description}</Dialog.Description>
            </Dialog.Header>
            <div {...props(styles.key)}>
              <PluginSetting
                setting={key}
                disabled={apply.isPending}
                onApply={(value) => {
                  apply.mutate({ id: key.id, value });
                  setKeying(false);
                }}
              />
            </div>
          </Dialog.Popup>
        </Dialog.Root>
      )}
    </SettingsRow>
  );
}

function SavedSecretsRow({ connection }: { readonly connection: Connection }): ReactElement {
  const [count, setCount] = useState<number>();
  const [managing, setManaging] = useState(false);

  const read = (): void =>
    void connection.call("secrets.list", {}).then(
      (listed) => setCount(listed.secrets.length),
      (cause: unknown) => toast.add({ type: "error", title: errorMessage(cause) }),
    );

  useMountEffect(read);

  return (
    <SettingsRow
      title="Saved secrets"
      description={
        count === undefined
          ? undefined
          : count === 0
            ? "None saved for MCP servers and tools"
            : `${String(count)} ${count === 1 ? "secret" : "secrets"} for MCP servers and tools`
      }
    >
      <Button variant="outline" pill onClick={() => setManaging(true)}>
        Manage…
      </Button>
      {managing && (
        <Dialog.Root
          open
          onOpenChange={(open) => {
            if (open) return;
            setManaging(false);
            read();
          }}
        >
          <Dialog.Popup xstyle={styles.secrets}>
            <Dialog.Header>
              <Dialog.Title>Saved Secrets</Dialog.Title>
            </Dialog.Header>
            <SavedSecretsSection connection={connection} />
          </Dialog.Popup>
        </Dialog.Root>
      )}
    </SettingsRow>
  );
}

/**
 * The Models page: the model new chats start on, the providers that serve them, where web search
 * goes, and the secrets agents saved. The server keeps them, so every device shares them.
 */
export function ModelsSettings({
  connection,
  modelsView,
  catalog,
  catalogError,
  settings,
}: {
  readonly connection: Connection;
  readonly modelsView: ModelsView | undefined;
  readonly catalog: ModelCatalog | undefined;
  readonly catalogError: string | undefined;
  readonly settings: readonly SettingsSetting[];
}): ReactElement {
  return (
    <>
      <DefaultModel
        connection={connection}
        modelsView={modelsView}
        catalog={catalog}
        catalogError={catalogError}
      />
      <ProvidersSettings connection={connection} catalog={catalog} error={catalogError} />
      <SettingsSection>
        <WebSearchRow connection={connection} settings={settings} />
        <SavedSecretsRow connection={connection} />
      </SettingsSection>
    </>
  );
}
