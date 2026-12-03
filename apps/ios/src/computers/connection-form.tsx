import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { Keyboard, Pressable, TextInput } from "react-native";
import type { TextInputInstance } from "react-native";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { FormField, SettingsGroup } from "../ui/group.tsx";
import { Gutter } from "../ui/layout.tsx";
import { SheetHeader } from "../ui/sheet.tsx";
import { space, typeScale, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { displayAddress, parseConnection } from "./connection.ts";
import type { Connection } from "./connection.ts";
import { ADD_HOST_HINT, failureLine, TAILNET_HINT } from "./connect-copy.ts";
import type { ConnectFailure, ConnectStage } from "./connect-copy.ts";
import { connectHost } from "./host.ts";
import type { ConnectResult } from "./host.ts";

const VERIFY_TIMEOUT_MS = 10_000;

export type ConnectionFormMode =
  | {
      readonly kind: "connect";
      readonly initial: Connection | undefined;
      readonly replacing?: Connection;
      readonly failure?: ConnectFailure;
    }
  | { readonly kind: "edit"; readonly connection: Connection };

export function ConnectionForm({
  mode,
  onSaved,
  onClose,
}: {
  mode: ConnectionFormMode;
  onSaved: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const initial = mode.kind === "edit" ? mode.connection : mode.initial;
  const replacing = mode.kind === "edit" ? mode.connection : mode.replacing;
  const [name, setName] = useState(initial?.name ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");

  const [stage, setStage] = useState<ConnectStage>(
    mode.kind === "connect" && mode.failure !== undefined ? mode.failure : { kind: "idle" },
  );

  const attempt = useRef<AbortController>(undefined);
  const addressInput = useRef<TextInputInstance>(null);
  const nameInput = useRef<TextInputInstance>(null);
  const busy = stage.kind === "verifying";
  const complete = url.trim().length > 0;
  const shownName = name.trim() || hostLabel(url);
  const editing = replacing !== undefined;

  function readTarget(): Connection | undefined {
    try {
      return parseConnection({ name, url });
    } catch (cause) {
      setStage({
        kind: "rejected",
        reason: cause instanceof Error ? cause.message : "Check the address.",
      });

      return undefined;
    }
  }

  async function connect() {
    const target = readTarget();

    if (attempt.current !== undefined || target === undefined) return;

    if (
      mode.kind === "edit" &&
      target.name === mode.connection.name &&
      target.url === mode.connection.url
    ) {
      Keyboard.dismiss();
      onSaved();

      return;
    }

    const controller = new AbortController();
    attempt.current = controller;
    setStage({ kind: "verifying", address: displayAddress(target) });
    const outcome = await verifyConnection(target, controller, replacing);

    if (attempt.current !== controller) return;
    attempt.current = undefined;

    if (outcome.kind === "connected") {
      Keyboard.dismiss();
      onSaved();

      return;
    }

    setStage(outcome);
  }

  useMountEffect(() => () => {
    attempt.current?.abort();
    attempt.current = undefined;
  });

  const problem =
    stage.kind === "idle" || stage.kind === "verifying"
      ? undefined
      : stage.kind === "rejected"
        ? stage.reason
        : failureLine(stage, shownName);

  const input = { ...typeScale.rowLabel, color: theme.label };

  return (
    <html.div style={styles.sheet}>
      <SheetHeader
        title={editing ? "Edit Host" : "Add Host"}
        subtitle={editing ? undefined : ADD_HOST_HINT}
        onClose={onClose}
      />
      <SettingsGroup
        header="Host"
        footer={problem === undefined ? TAILNET_HINT : undefined}
        error={problem}
      >
        <Field label="Address" focus={() => addressInput.current?.focus()}>
          <TextInput
            ref={addressInput}
            accessibilityLabel="Address"
            value={url}
            onChangeText={setUrl}
            editable={!busy}
            style={input}
            placeholder="studio.tailnet.ts.net"
            placeholderTextColor={theme.secondaryLabel}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            textContentType="URL"
            autoFocus={initial === undefined}
            onSubmitEditing={() => nameInput.current?.focus()}
            submitBehavior="submit"
            returnKeyType="next"
          />
        </Field>
        <Field label="Name" last focus={() => nameInput.current?.focus()}>
          <TextInput
            ref={nameInput}
            accessibilityLabel="Name"
            value={name}
            onChangeText={setName}
            editable={!busy}
            style={input}
            placeholder={hostLabel(url) || "Optional"}
            placeholderTextColor={theme.secondaryLabel}
            autoComplete="off"
            textContentType="none"
            onSubmitEditing={() => {
              if (complete) void connect();
            }}
            enablesReturnKeyAutomatically
            returnKeyType="go"
          />
        </Field>
      </SettingsGroup>
      <html.div style={styles.actions}>
        <Gutter>
          <Button
            label={
              busy
                ? `Connecting to ${shownName}…`
                : problem === undefined
                  ? editing
                    ? "Save"
                    : "Connect"
                  : "Try Again"
            }
            busy={busy}
            disabled={!complete}
            onPress={() => void connect()}
          />
        </Gutter>
      </html.div>
    </html.div>
  );
}

function Field({
  label,
  last = false,
  focus,
  children,
}: {
  label: string;
  last?: boolean;
  focus: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable accessible={false} accessibilityRole="none" onPress={focus}>
      <FormField label={label} last={last}>
        {children}
      </FormField>
    </Pressable>
  );
}

export async function verifyConnection(
  target: Connection,
  controller: AbortController,
  replacing: Connection | undefined,
): Promise<ConnectResult> {
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, VERIFY_TIMEOUT_MS);

  try {
    const result = await connectHost({ connection: target, signal: controller.signal, replacing });

    return result.kind === "cancelled" && timedOut
      ? { kind: "silent", address: displayAddress(target) }
      : result;
  } catch (cause) {
    return { kind: "unexpected", detail: cause instanceof Error ? cause.message : String(cause) };
  } finally {
    clearTimeout(timer);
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

const styles = css.create({
  sheet: {
    display: "flex",
    flexDirection: "column",
    paddingBottom: space.sheet,
  },
  actions: { paddingTop: space.control },
});
