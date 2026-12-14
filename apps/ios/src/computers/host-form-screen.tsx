import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { router } from "expo-router";
import {
  Button,
  HStack,
  Image,
  LabeledContent,
  Picker,
  Section,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/swift-ui";
import type { TextFieldProps } from "@expo/ui/swift-ui";
import type { ViewModifier } from "@expo/ui/swift-ui/modifiers";
import {
  accessibilityLabel,
  autocorrectionDisabled,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  disabled,
  font,
  foregroundStyle,
  frame,
  keyboardType,
  listRowBackground,
  listRowInsets,
  onSubmit,
  pickerStyle,
  submitLabel,
  tag,
  textInputAutocapitalization,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { closeSheet, firstSectionMargin, FormSheet } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { ROUTE_CHOICES } from "./connect-copy.ts";
import { describeError, displayAddress, pairingParams, parsePairingLink } from "./connection.ts";
import type { SavedHost } from "./connection.ts";
import { useConnection, useHostUnavailable } from "./host-context.tsx";
import { tailnet, useTailnet } from "./tailnet.ts";
import type { TailnetRoute } from "./tailnet-gate.ts";

/** Pair by pasting the link the Mac shows, or rename the active host on the host itself. */
export type HostFormMode =
  | { readonly kind: "paste" }
  | { readonly kind: "rename"; readonly host: SavedHost };

/** The pasted-link form and the rename form, as native forms with one full-width button. */
export function HostFormScreen({ mode }: { mode: HostFormMode }) {
  return mode.kind === "paste" ? <PasteLinkForm /> : <RenameForm host={mode.host} />;
}

function PasteLinkForm() {
  const theme = useTheme();
  const route = useTailnet().route ?? "builtIn";
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const field = useNativeState("");

  function pair() {
    try {
      router.replace({ pathname: "/pair", params: pairingParams(parsePairingLink(text)) });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Check the link.";
      setProblem(message);
      AccessibilityInfo.announceForAccessibility(message);
    }
  }

  return (
    <FormSheet title="Paste Pairing Link">
      <Section
        modifiers={[firstSectionMargin]}
        footer={
          problem === undefined ? undefined : (
            <HStack spacing={space.glyphLabel} alignment="firstTextBaseline">
              <Image systemName="exclamationmark.circle.fill" color={theme.errorInk} />
              <Text modifiers={[foregroundStyle(theme.errorInk)]}>{problem}</Text>
            </HStack>
          )
        }
      >
        <Field
          label="Pairing link"
          input={{
            text: field,
            onTextChange: setText,
            placeholder: "nyte://pair?…",
            autoFocus: true,
          }}
          modifiers={[
            keyboardType("url"),
            textInputAutocapitalization("never"),
            autocorrectionDisabled(),
            submitLabel("go"),
          ]}
          onReturn={pair}
        />
        <Picker
          label="Connect Through"
          selection={route}
          onSelectionChange={(next: TailnetRoute) => tailnet.choose(next)}
          modifiers={[pickerStyle("menu")]}
        >
          {ROUTE_CHOICES.map((choice) => (
            <Text key={choice.value} modifiers={[tag(choice.value)]}>
              {choice.label}
            </Text>
          ))}
        </Picker>
      </Section>
      <Section>
        <WideButton label="Pair" enabled={text.trim() !== ""} onPress={pair} />
      </Section>
    </FormSheet>
  );
}

function RenameForm({ host }: { host: SavedHost }) {
  const connection = useConnection();
  const unavailable = useHostUnavailable();
  const [name, setName] = useState(host.name);
  const field = useNativeState(host.name);
  const trimmed = name.trim();
  const ready = trimmed !== "" && unavailable === undefined;

  function save() {
    if (!ready) return;
    connection
      .call("server.rename", { name: trimmed })
      .then(closeSheet, (cause: unknown) =>
        toast.error(`Couldn’t rename ${host.name}`, describeError(cause)),
      );
  }

  return (
    <FormSheet title="Rename Host">
      <Section
        modifiers={[firstSectionMargin]}
        footer={
          <Text>
            {unavailable ?? "The name is kept on the host. Every paired device shows it."}
          </Text>
        }
      >
        <Field
          label="Name"
          input={{ text: field, onTextChange: setName, placeholder: host.name }}
          modifiers={[submitLabel("done")]}
          onReturn={save}
        />
        <LabeledContent label="Address">
          <Text>{displayAddress(host)}</Text>
        </LabeledContent>
      </Section>
      <Section>
        <WideButton label="Save" enabled={ready} onPress={save} />
      </Section>
    </FormSheet>
  );
}

function Field({
  label,
  input,
  modifiers,
  onReturn,
}: {
  label: string;
  input: Pick<TextFieldProps, "text" | "onTextChange" | "placeholder" | "autoFocus">;
  modifiers: ViewModifier[];
  onReturn: () => void;
}) {
  return (
    <TextField
      {...input}
      modifiers={[accessibilityLabel(label), ...modifiers, onSubmit(onReturn)]}
    />
  );
}

function WideButton({
  label,
  enabled,
  onPress,
}: {
  label: string;
  enabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Button
      onPress={onPress}
      modifiers={[
        buttonStyle("borderedProminent"),
        buttonBorderShape("capsule"),
        controlSize("large"),
        tint(theme.strongAction),
        disabled(!enabled),
        listRowBackground("clear"),
        listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
      ]}
    >
      <Text
        modifiers={[
          font({ textStyle: "body", weight: "semibold" }),
          foregroundStyle(theme.inkOnStrong),
          frame({ maxWidth: Infinity }),
        ]}
      >
        {label}
      </Text>
    </Button>
  );
}
