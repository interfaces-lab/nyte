import {
  Button,
  ContentUnavailableView,
  Form,
  HStack,
  LabeledContent,
  Overlay,
  ProgressView,
  Section,
  Spacer,
  Text,
  Toggle,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled,
  foregroundStyle,
  labelStyle,
  labelsHidden,
  lineLimit,
} from "@expo/ui/swift-ui/modifiers";
import type { ModelListing, ModelOption } from "@nyte-ai/sdk/view";
import type { ModelsAccount } from "@nyte-ai/sdk/server";
import { describeError } from "../computers/connection.ts";
import { useConnection, useHost } from "../computers/host-context.tsx";
import { useModels } from "../composer/remote-models.ts";
import { firstSectionMargin, formModifiers } from "../ui/form-sheet.tsx";
import { useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { listingParams, modelSummary } from "@nyte-ai/sdk/view";
import { providerModels, providerTitle } from "./model-listing.ts";
import { usePendingValue } from "./pending-value.ts";

const MODELS_FOOTER =
  "Starred models show first in the model menu. Turn a model off to leave it out of the menu.";

/**
 * Settings › Models: each signed-in provider's models, starred or hidden in the model menu, and the
 * account it uses. Providers are signed in to on the Mac.
 */
export function ModelsPage() {
  const theme = useTheme();
  const { host } = useHost();
  const models = useModels();
  const providers = models.kind === "ready" ? providerModels(models.catalog) : [];

  return (
    <Overlay>
      <Form modifiers={formModifiers("Models", theme)}>
        {providers.map(({ provider, models: options }, index) => (
          <Section
            key={provider.id}
            title={providerTitle(provider)}
            modifiers={index === 0 ? [firstSectionMargin] : []}
            footer={
              <Text>
                {index === providers.length - 1
                  ? `${modelSummary(options)}. ${MODELS_FOOTER}`
                  : modelSummary(options)}
              </Text>
            }
          >
            <ProviderAccounts accounts={provider.accounts} />
            {options.map((option) => (
              <ModelRow key={option.key} option={option} />
            ))}
          </Section>
        ))}
      </Form>
      {providers.length > 0 ? null : (
        <Overlay.Content>
          {models.kind === "loading" ? (
            <ProgressView />
          ) : models.kind === "failed" ? (
            <ContentUnavailableView
              title="Can’t load models"
              description={models.message}
              systemImage="exclamationmark.triangle"
            />
          ) : (
            <ContentUnavailableView
              title="No providers signed in"
              description={`Sign in to a provider in Nyte’s Settings on ${host.name}.`}
              systemImage="cpu"
            />
          )}
        </Overlay.Content>
      )}
    </Overlay>
  );
}

function ProviderAccounts({ accounts }: { accounts: readonly ModelsAccount[] }) {
  const [only] = accounts;

  if (only === undefined) return null;
  if (accounts.length === 1) {
    return (
      <LabeledContent label="Account">
        <Text modifiers={[lineLimit(1)]}>{only.label}</Text>
      </LabeledContent>
    );
  }

  return accounts.map((account) => (
    <LabeledContent key={account.id} label={account.label}>
      <Text>{account.active === true ? "In Use" : ""}</Text>
    </LabeledContent>
  ));
}

function ModelRow({ option }: { option: ModelOption }) {
  const theme = useTheme();
  const connection = useConnection();
  const pending = usePendingValue<ModelListing>(option.listing);
  const listing = pending.shown;
  const starred = listing === "favorite";
  const shown = listing !== "hidden";

  const list = (next: ModelListing) =>
    pending.change(next, () =>
      connection
        .call(
          "models.set_listing",
          listingParams({ provider: option.provider, id: option.id }, next),
        )
        .catch((cause: unknown) => {
          toast.error(`Couldn’t change ${option.name}`, describeError(cause));
          throw cause;
        }),
    );

  return (
    <HStack>
      <Text modifiers={[foregroundStyle(shown ? theme.label : theme.secondaryLabel), lineLimit(1)]}>
        {option.name}
      </Text>
      <Spacer />
      <Button
        label={starred ? `Unstar ${option.name}` : `Star ${option.name}`}
        systemImage={starred ? "star.fill" : "star"}
        onPress={() => list(starred ? "shown" : "favorite")}
        modifiers={[buttonStyle("borderless"), labelStyle("iconOnly"), disabled(!shown)]}
      />
      <Toggle
        label={`Show ${option.name}`}
        isOn={shown}
        onIsOnChange={(on) => list(on ? "shown" : "hidden")}
        modifiers={[labelsHidden(), accessibilityLabel(`Show ${option.name}`)]}
      />
    </HStack>
  );
}
