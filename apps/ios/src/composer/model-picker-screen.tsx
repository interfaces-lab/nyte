import { useState } from "react";
import { router } from "expo-router";
import type { ConfigureOutcome, HeadName, ModelInfo, ModelRef, SessionId } from "@nyte-ai/sdk";
import {
  Button,
  ContentUnavailableView,
  Form,
  HStack,
  Host,
  Image,
  NavigationStack,
  ProgressView,
  Section,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
  useNativeState,
} from "@expo/ui/swift-ui";
import {
  disabled,
  font,
  foregroundStyle,
  navigationBarTitleDisplayMode,
  navigationTitle,
  searchable,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { describeHostError } from "../computers/connection.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { hostUnavailableReason } from "../computers/host-status.ts";
import { useChat } from "../computers/live.ts";
import { useDefaultModel } from "../settings/agent-defaults.ts";
import { useTheme } from "../ui/theme.ts";
import { useModelCatalog } from "./remote-models.ts";

/** Whose model the picker sets: the default for new agents, or one head of a chat. */
export type ModelPickerTarget =
  | { readonly kind: "defaults" }
  | { readonly kind: "chat"; readonly session: SessionId; readonly head: HeadName };

type Choosing =
  | { readonly kind: "idle" }
  | { readonly kind: "saving"; readonly model: ModelRef }
  | { readonly kind: "failed"; readonly message: string };

const fill = { flex: 1 } as const;

/** The model picker sheet: a native title, search and close, and the host's models with the current one checked. */
export function ModelPickerScreen({ target }: { target: ModelPickerTarget }) {
  const theme = useTheme();
  const client = useHost().client;
  const { catalog, refresh } = useModelCatalog(client);
  const current = useCurrentModel(target);
  const choose = useChooseModel(target);
  const query = useNativeState("");
  const [search, setSearch] = useState("");
  const models = catalog.kind === "ready" ? catalog.models : [];
  const selected = current ?? (catalog.kind === "ready" ? catalog.defaultModel?.ref : undefined);
  const needle = search.trim().toLocaleLowerCase();

  const matches = models.filter((model) =>
    `${model.name} ${model.ref.provider} ${model.ref.id}`.toLocaleLowerCase().includes(needle),
  );

  return (
    <Host style={fill}>
      <NavigationStack>
        <Toolbar>
          <Form
            modifiers={[
              navigationTitle("Choose Model"),
              navigationBarTitleDisplayMode("inline"),
              tint(theme.link),
              searchable(query, { prompt: "Search models or providers", onChange: setSearch }),
            ]}
          >
            {choose.refusal === undefined ? null : (
              <Section>
                <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{choose.refusal}</Text>
              </Section>
            )}
            {choose.state.kind === "failed" ? (
              <Section>
                <Text modifiers={[foregroundStyle(theme.errorInk)]}>{choose.state.message}</Text>
              </Section>
            ) : null}
            {catalog.kind === "loading" ? (
              <Section>
                <HStack spacing={8}>
                  <ProgressView />
                  <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>Loading models…</Text>
                </HStack>
              </Section>
            ) : null}
            {catalog.kind === "failed" ? (
              <ContentUnavailableView
                title="Couldn't load models"
                description={catalog.message}
                systemImage="exclamationmark.triangle"
                actions={<Button label="Try Again" onPress={() => void refresh()} />}
              />
            ) : null}
            {catalog.kind === "ready" && matches.length === 0 ? (
              <ContentUnavailableView
                title={models.length === 0 ? "No models available" : "No matching models"}
                description={
                  models.length === 0
                    ? "Enable a model on your Mac, then come back."
                    : "Try another name or provider."
                }
                systemImage="cpu"
              />
            ) : null}
            {matches.length === 0 ? null : (
              <Section>
                {matches.map((model) => (
                  <ModelRow
                    key={JSON.stringify([model.ref.provider, model.ref.id])}
                    model={model}
                    checked={sameModel(model.ref, selected)}
                    saving={
                      choose.state.kind === "saving" && sameModel(model.ref, choose.state.model)
                    }
                    inactive={choose.state.kind === "saving" || choose.refusal !== undefined}
                    onPress={() => choose.pick(model, selected)}
                  />
                ))}
              </Section>
            )}
          </Form>
          <Toolbar.Content>
            <ToolbarItem placement="topBarTrailing">
              {/* oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role */}
              <Button role="close" onPress={() => router.back()} />
            </ToolbarItem>
          </Toolbar.Content>
        </Toolbar>
      </NavigationStack>
    </Host>
  );
}

function ModelRow({
  model,
  checked,
  saving,
  inactive,
  onPress,
}: {
  model: ModelInfo;
  checked: boolean;
  saving: boolean;
  inactive: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Button onPress={onPress} modifiers={[disabled(inactive)]}>
      <HStack>
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[foregroundStyle(theme.label)]}>{model.name}</Text>
          <Text
            modifiers={[font({ textStyle: "footnote" }), foregroundStyle(theme.secondaryLabel)]}
          >
            {`${model.ref.provider} / ${model.ref.id}`}
          </Text>
        </VStack>
        <Spacer />
        {saving ? <ProgressView /> : null}
        {checked && !saving ? (
          <Image systemName="checkmark" modifiers={[foregroundStyle(theme.link)]} />
        ) : null}
      </HStack>
    </Button>
  );
}

function useCurrentModel(target: ModelPickerTarget): ModelRef | undefined {
  const client = useHost().client;
  const defaults = useDefaultModel();
  const chat = useChat(
    client,
    target.kind === "chat" ? target.session : undefined,
    target.kind === "chat" ? target.head : undefined,
  );

  if (target.kind === "defaults") return defaults.model?.ref;
  const configuration = chat?.view.configuration;

  return (configuration?.selected ?? configuration?.effective)?.model;
}

function useChooseModel(target: ModelPickerTarget) {
  const { client, host, newerHost } = useHost();
  const status = useHostStatus().status;
  const defaults = useDefaultModel().defaults;
  const [state, setState] = useState<Choosing>({ kind: "idle" });
  const away = target.kind === "chat" ? hostUnavailableReason(status, host.name) : undefined;

  const pick = (model: ModelInfo, current: ModelRef | undefined) => {
    if (sameModel(model.ref, current)) {
      router.back();

      return;
    }

    if (target.kind === "defaults") {
      defaults.chooseModel(model);
      router.back();

      return;
    }

    if (state.kind === "saving" || away !== undefined) return;
    setState({ kind: "saving", model: model.ref });

    void client
      .session(target.session)
      .head(target.head)
      .configure({ model: model.ref })
      .then(configureFailure, (cause: unknown) => describeHostError(cause, newerHost))
      .then((failure) => {
        if (failure === undefined) router.back();
        else setState({ kind: "failed", message: failure });
      });
  };

  return {
    state,
    refusal: away === undefined ? undefined : `Can't change the model. ${away}`,
    pick,
  };
}

function configureFailure(outcome: ConfigureOutcome): string | undefined {
  switch (outcome.kind) {
    case "configured":
      return undefined;
    case "unknown-model":
      return "That model is no longer available on your Mac. Refresh the model list.";
    default:
      return "Your Mac couldn't apply that model choice.";
  }
}

function sameModel(model: ModelRef, other: ModelRef | undefined): boolean {
  return model.provider === other?.provider && model.id === other.id;
}
