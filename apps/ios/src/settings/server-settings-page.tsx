import { useState } from "react";
import { Alert } from "react-native";
import {
  Button,
  Form,
  Picker,
  SecureField,
  Section,
  Text,
  TextField,
  Toggle,
  useNativeState,
  VStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  autocorrectionDisabled,
  font,
  foregroundStyle,
  keyboardType,
  onSubmit,
  pickerStyle,
  submitLabel,
  tag,
  textInputAutocapitalization,
} from "@expo/ui/swift-ui/modifiers";
import type { ApiJSON, SettingsSetting } from "@nyte-ai/sdk/server";
import { describeError } from "../computers/connection.ts";
import { useConnection } from "../computers/host-context.tsx";
import { firstSectionMargin, formModifiers } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { usePendingValue } from "./pending-value.ts";
import { parseSettingNumber, settingValue } from "@nyte-ai/sdk/view";
import { fieldText, switchValue } from "./server-settings.ts";
import type { SettingsPage } from "./server-settings.ts";

type Apply = (value: ApiJSON) => Promise<unknown>;

/**
 * A page of the server's settings, each drawn by its type as the desktop draws them: switches,
 * choices, text and number fields that save on return, and secrets with Remove. `settings.watch`
 * brings each change back.
 */
export function ServerSettingsPage({ page }: { page: SettingsPage }) {
  const theme = useTheme();

  return (
    <Form modifiers={formModifiers(page.title, theme)}>
      {page.groups.map((group, index) => (
        <Section
          key={`${String(index)}:${group.title ?? ""}`}
          title={group.title}
          modifiers={index === 0 ? [firstSectionMargin] : []}
        >
          {group.settings.map((setting) => (
            <SettingRow key={setting.id} setting={setting} />
          ))}
        </Section>
      ))}
    </Form>
  );
}

function useApply(setting: SettingsSetting): Apply {
  const connection = useConnection();

  return (value) =>
    connection.call("settings.set", { id: setting.id, value }).catch((cause: unknown) => {
      toast.error(`Couldn’t change ${setting.title}`, describeError(cause));
      throw cause;
    });
}

function SettingRow({ setting }: { setting: SettingsSetting }) {
  const apply = useApply(setting);

  switch (setting.type) {
    case "switch":
      return <SwitchRow setting={setting} apply={apply} />;
    case "choice":
      return <ChoiceRow setting={setting} apply={apply} />;
    case "multiple":
      return <MultipleRow setting={setting} apply={apply} />;
    case "text":
    case "number":
    case "integer":
      return <FieldRow key={fieldText(setting)} setting={setting} apply={apply} />;
    case "secret":
      return <SecretRow setting={setting} apply={apply} />;
    default: {
      const exhaustive: never = setting.type;

      return exhaustive;
    }
  }
}

function SettingLabel({ setting }: { setting: SettingsSetting }) {
  const theme = useTheme();

  return (
    <VStack alignment="leading" spacing={space.tight}>
      <Text modifiers={[foregroundStyle(theme.label)]}>{setting.title}</Text>
      {setting.description === undefined ? null : (
        <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle(theme.secondaryLabel)]}>
          {setting.description}
        </Text>
      )}
    </VStack>
  );
}

function SwitchRow({ setting, apply }: { setting: SettingsSetting; apply: Apply }) {
  const pending = usePendingValue(switchValue(setting));

  return (
    <Toggle isOn={pending.shown} onIsOnChange={(on) => pending.change(on, () => apply(on))}>
      <Text>{setting.title}</Text>
      {setting.description === undefined ? null : <Text>{setting.description}</Text>}
    </Toggle>
  );
}

function ChoiceRow({ setting, apply }: { setting: SettingsSetting; apply: Apply }) {
  const value = settingValue(setting);
  const pending = usePendingValue(typeof value === "string" ? value : "");

  return (
    <Picker
      label={<SettingLabel setting={setting} />}
      selection={pending.shown}
      onSelectionChange={(next: string) => pending.change(next, () => apply(next))}
      modifiers={[pickerStyle("menu")]}
    >
      {(setting.choices ?? []).map((choice) => (
        <Text key={choice.value} modifiers={[tag(choice.value)]}>
          {choice.title}
        </Text>
      ))}
    </Picker>
  );
}

function MultipleRow({ setting, apply }: { setting: SettingsSetting; apply: Apply }) {
  const value = settingValue(setting);
  const chosen = Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
  const pending = usePendingValue(chosen.join("\n"));
  const shown = pending.shown === "" ? [] : pending.shown.split("\n");
  const choices = setting.choices ?? [];

  return (
    <>
      <SettingLabel setting={setting} />
      {choices.map((choice) => (
        <Toggle
          key={choice.value}
          isOn={shown.includes(choice.value)}
          onIsOnChange={(on) => {
            const next = choices
              .map((each) => each.value)
              .filter((each) => (each === choice.value ? on : shown.includes(each)));

            pending.change(next.join("\n"), () => apply(next));
          }}
        >
          <Text>{choice.title}</Text>
        </Toggle>
      ))}
    </>
  );
}

function FieldRow({ setting, apply }: { setting: SettingsSetting; apply: Apply }) {
  const saved = fieldText(setting);
  const field = useNativeState(saved);
  const [draft, setDraft] = useState(saved);
  const [sent, setSent] = useState(saved);
  const numeric = setting.type !== "text";

  const send = (value: ApiJSON) => {
    setSent(draft);
    apply(value).catch(() => setSent(saved));
  };

  const commit = () => {
    if (draft === sent) return;

    if (!numeric) {
      send(draft);

      return;
    }

    const parsed = parseSettingNumber(setting, draft);

    if (parsed.kind === "invalid") {
      Alert.alert(`Couldn’t change ${setting.title}`, parsed.message);
      field.set(saved);
      setDraft(saved);

      return;
    }

    send(parsed.value);
  };

  return (
    <VStack alignment="leading" spacing={space.control}>
      <SettingLabel setting={setting} />
      <TextField
        text={field}
        onTextChange={setDraft}
        onFocusChange={(focused) => {
          if (!focused) commit();
        }}
        placeholder={numeric ? "Number" : setting.title}
        modifiers={[
          accessibilityLabel(setting.title),
          keyboardType(numeric ? "numbers-and-punctuation" : "default"),
          textInputAutocapitalization("never"),
          autocorrectionDisabled(),
          submitLabel("done"),
          onSubmit(commit),
        ]}
      />
    </VStack>
  );
}

function SecretRow({ setting, apply }: { setting: SettingsSetting; apply: Apply }) {
  const field = useNativeState("");
  const [draft, setDraft] = useState("");
  const typed = draft.trim();
  const saved = setting.set === true;

  const save = () => {
    if (typed === "") return;
    apply(typed).then(
      () => {
        field.set("");
        setDraft("");
      },
      () => undefined,
    );
  };

  return (
    <>
      <VStack alignment="leading" spacing={space.control}>
        <SettingLabel setting={setting} />
        <SecureField
          text={field}
          onTextChange={setDraft}
          placeholder={saved ? "Saved" : "Not set"}
          modifiers={[accessibilityLabel(setting.title), submitLabel("done"), onSubmit(save)]}
        />
      </VStack>
      {typed === "" ? null : <Button label={`Save ${setting.title}`} onPress={save} />}
      {saved ? (
        <Button
          // oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role
          role="destructive"
          label={`Remove ${setting.title}`}
          onPress={() => void apply(null).catch(() => undefined)}
        />
      ) : null}
    </>
  );
}
