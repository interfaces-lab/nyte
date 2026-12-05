import { useRef, useState } from "react";
import type { Ref } from "react";
import { AccessibilityInfo } from "react-native";
import {
  Button,
  HStack,
  Image,
  Picker,
  ProgressView,
  Section,
  Text,
  TextField,
  useNativeState,
} from "@expo/ui/swift-ui";
import type { TextFieldProps, TextFieldRef } from "@expo/ui/swift-ui";
import type { ViewModifier } from "@expo/ui/swift-ui/modifiers";
import {
  accessibilityHidden,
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
  textContentType,
  textInputAutocapitalization,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { closeSheet, FormSheet } from "../ui/form-sheet.tsx";
import { sizes, space, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { ADD_HOST_HINT, failureLine, ROUTE_CHOICES, tailnetHint } from "./connect-copy.ts";
import type { ShownFailure } from "./connect-copy.ts";
import { parseHostAddress } from "./connection.ts";
import type { HostAddress, SavedHost } from "./connection.ts";
import { pairWithin } from "./pairing.ts";
import { tailnet, useTailnet } from "./tailnet.ts";
import type { TailnetRoute } from "./tailnet-gate.ts";

/** Add Host, optionally filled from a pairing link or a scan that failed, or Edit Host for a saved one. */
export type HostFormMode =
  | { readonly kind: "add"; readonly address: string; readonly failure: ShownFailure | undefined }
  | { readonly kind: "edit"; readonly host: SavedHost };

type FormStage =
  | { readonly kind: "idle" }
  | { readonly kind: "connecting"; readonly name: string }
  | {
      readonly kind: "problem";
      readonly message: string;
      readonly signIn: boolean;
    };

const IDLE: FormStage = { kind: "idle" };

/**
 * Add Host and Edit Host as a native form: the address and name, then one full-width button that
 * saves once the host answers. Closing the sheet stops a connection in progress.
 */
export function HostFormScreen({ mode }: { mode: HostFormMode }) {
  const route = useTailnet().route ?? "builtIn";
  const initial = initialForm(mode, route);
  const editing = mode.kind === "edit" ? mode.host : undefined;
  const [url, setUrl] = useState(initial.url);
  const [name, setName] = useState(initial.name);
  const [stage, setStage] = useState(initial.stage);
  const urlText = useNativeState(initial.url);
  const nameText = useNativeState(initial.name);
  const nameField = useRef<TextFieldRef>(null);
  const attempt = useRef<AbortController>(undefined);
  const connecting = stage.kind === "connecting";
  const complete = url.trim().length > 0;

  useMountEffect(() => () => attempt.current?.abort());

  function showProblem(message: string, signIn = false) {
    setStage({ kind: "problem", message, signIn });
    AccessibilityInfo.announceForAccessibility(message);
  }

  async function connect() {
    if (attempt.current !== undefined || !complete) return;
    const target = readAddress({ name, url });

    if (typeof target === "string") {
      showProblem(target);

      return;
    }

    if (editing !== undefined && target.name === editing.name && target.url === editing.url) {
      closeSheet();

      return;
    }

    const controller = new AbortController();
    attempt.current = controller;
    setStage({ kind: "connecting", name: target.name });
    const outcome = await pairWithin(target, controller, editing);

    if (attempt.current !== controller) return;
    attempt.current = undefined;

    switch (outcome.kind) {
      case "paired":
        closeSheet();

        return;
      case "cancelled":
        setStage(IDLE);

        return;
      default:
        showProblem(failureLine(outcome, target.name, route), outcome.kind === "signIn");
    }
  }

  return (
    <FormSheet title={editing === undefined ? "Add Host" : "Edit Host"}>
      <Section
        title="Host"
        footer={<FormFooter stage={stage} adding={editing === undefined} route={route} />}
      >
        <FieldRow
          label="Address"
          input={{
            text: urlText,
            onTextChange: setUrl,
            placeholder: "studio.tailnet.ts.net",
            autoFocus: initial.url === "",
          }}
          modifiers={[
            keyboardType("url"),
            textContentType("URL"),
            textInputAutocapitalization("never"),
            autocorrectionDisabled(),
            submitLabel("next"),
            disabled(connecting),
          ]}
          onReturn={() => void nameField.current?.focus()}
        />
        <FieldRow
          label="Name"
          fieldRef={nameField}
          input={{
            text: nameText,
            onTextChange: setName,
            placeholder: hostLabel(url) || "Optional",
          }}
          modifiers={[submitLabel("go"), disabled(connecting)]}
          onReturn={() => void connect()}
        />
      </Section>
      {editing === undefined ? (
        <Section>
          <Picker
            label="Connect Through"
            selection={route}
            onSelectionChange={(next: TailnetRoute) => tailnet.choose(next)}
            modifiers={[pickerStyle("menu"), disabled(connecting)]}
          >
            {ROUTE_CHOICES.map((choice) => (
              <Text key={choice.value} modifiers={[tag(choice.value)]}>
                {choice.label}
              </Text>
            ))}
          </Picker>
        </Section>
      ) : null}
      <Section>
        <ConnectButton
          label={actionLabel(stage, editing !== undefined)}
          connecting={connecting}
          enabled={complete}
          onPress={() => void connect()}
        />
      </Section>
    </FormSheet>
  );
}

function FieldRow({
  label,
  input,
  modifiers,
  onReturn,
  fieldRef,
}: {
  label: string;
  input: Pick<TextFieldProps, "text" | "onTextChange" | "placeholder" | "autoFocus">;
  modifiers: ViewModifier[];
  onReturn: () => void;
  fieldRef?: Ref<TextFieldRef>;
}) {
  return (
    <HStack spacing={space.slot}>
      <Text
        modifiers={[
          frame({ minWidth: sizes.formLabel, alignment: "leading" }),
          accessibilityHidden(),
        ]}
      >
        {label}
      </Text>
      <TextField
        ref={fieldRef}
        {...input}
        modifiers={[accessibilityLabel(label), ...modifiers, onSubmit(onReturn)]}
      />
    </HStack>
  );
}

function FormFooter({
  stage,
  adding,
  route,
}: {
  stage: FormStage;
  adding: boolean;
  route: TailnetRoute;
}) {
  const theme = useTheme();

  if (stage.kind === "problem") {
    return (
      <HStack spacing={space.glyphLabel} alignment="firstTextBaseline">
        <Image systemName="exclamationmark.circle.fill" color={theme.errorInk} />
        <Text modifiers={[foregroundStyle(theme.errorInk)]}>{stage.message}</Text>
      </HStack>
    );
  }

  const hint = tailnetHint(route);

  return <Text>{adding ? `${ADD_HOST_HINT} ${hint}` : hint}</Text>;
}

function ConnectButton({
  label,
  connecting,
  enabled,
  onPress,
}: {
  label: string;
  connecting: boolean;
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
        disabled(!enabled || connecting),
        listRowBackground("clear"),
        listRowInsets({ top: 0, leading: 0, bottom: 0, trailing: 0 }),
      ]}
    >
      <HStack spacing={space.control} modifiers={[frame({ maxWidth: Infinity })]}>
        {connecting ? <ProgressView modifiers={[tint(theme.inkOnStrong)]} /> : null}
        <Text
          modifiers={[
            font({ textStyle: "body", weight: "semibold" }),
            foregroundStyle(theme.inkOnStrong),
          ]}
        >
          {label}
        </Text>
      </HStack>
    </Button>
  );
}

function initialForm(
  mode: HostFormMode,
  route: TailnetRoute,
): { url: string; name: string; stage: FormStage } {
  if (mode.kind === "edit") return { url: mode.host.url, name: mode.host.name, stage: IDLE };

  if (mode.failure === undefined) return { url: mode.address, name: "", stage: IDLE };

  const message = failureLine(mode.failure, hostLabel(mode.address) || "your computer", route);
  const signIn = mode.failure.kind === "signIn";

  return { url: mode.address, name: "", stage: { kind: "problem", message, signIn } };
}

function actionLabel(stage: FormStage, editing: boolean): string {
  switch (stage.kind) {
    case "connecting":
      return `Connecting to ${stage.name}\u2026`;
    case "problem":
      return stage.signIn ? "Sign In to Tailscale" : "Try Again";
    case "idle":
      return editing ? "Save" : "Connect";
    default: {
      const exhaustive: never = stage;

      return exhaustive;
    }
  }
}

function readAddress(typed: HostAddress): HostAddress | string {
  try {
    return parseHostAddress(typed);
  } catch (cause) {
    return cause instanceof Error ? cause.message : "Check the address.";
  }
}

function hostLabel(url: string): string {
  return (
    url
      .trim()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//iu, "")
      .split(/[./:]/u)[0] ?? ""
  );
}
