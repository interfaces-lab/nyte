import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { Keyboard, TextInput } from "react-native";
import type { TextInputInstance } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { GlassButton } from "../ui/glass-button.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { displayAddress, parseConnection } from "./connection.ts";
import type { Connection } from "./connection.ts";
import { failureCopy, SHARE_LOCATION } from "./connect-copy.ts";
import type { ConnectStage } from "./connect-copy.ts";
import { connectHost } from "./host.ts";
import type { ConnectResult } from "./host.ts";
import { controls, radii, spacing, textStyles, tokens, typography, useTheme } from "../ui/theme.ts";
import type { Theme } from "../ui/theme.ts";

const VERIFY_TIMEOUT_MS = 10_000;

export type ConnectionFormMode =
  | {
      readonly kind: "connect";
      readonly initial: Connection | undefined;
      readonly now: boolean;
      readonly replacing?: Connection;
    }
  | { readonly kind: "edit"; readonly connection: Connection };

export function ConnectionForm({
  mode,
  onSaved,
}: {
  mode: ConnectionFormMode;
  onSaved: () => void;
}) {
  const theme = useTheme();
  const initial = mode.kind === "edit" ? mode.connection : mode.initial;
  const [name, setName] = useState(initial?.name ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [stage, setStage] = useState<ConnectStage>({ kind: "idle" });
  const attempt = useRef<AbortController>(undefined);
  const nameInput = useRef<TextInputInstance>(null);
  const busy = stage.kind === "verifying";
  const complete = url.trim().length > 0;
  const shownName = name.trim() || hostLabel(url);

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

  async function connect(target = readTarget()) {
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

    const outcome = await check(
      target,
      controller,
      mode.kind === "edit" ? mode.connection : mode.replacing,
    );

    if (attempt.current !== controller) return;
    attempt.current = undefined;

    if (outcome.kind === "connected") {
      Keyboard.dismiss();
      onSaved();
      return;
    }

    setStage(outcome);
  }

  useMountEffect(() => {
    if (mode.kind === "connect" && mode.now && initial !== undefined) void connect(initial);

    return () => {
      attempt.current?.abort();
      attempt.current = undefined;
    };
  });

  const problem =
    stage.kind === "idle" || stage.kind === "verifying"
      ? undefined
      : stage.kind === "rejected"
        ? { title: "Check the Address", body: stage.reason }
        : failureCopy(stage, shownName);

  return (
    <html.div style={styles.sheet}>
      <html.div style={styles.header}>
        <html.h2 style={[textStyles.title, styles.title]}>
          {mode.kind === "edit" ? "Edit Host" : "Add Host"}
        </html.h2>
        {mode.kind === "edit" ? null : (
          <html.p style={[textStyles.secondary, styles.centered]}>
            {`Enter the Remote Address from Nyte › ${SHARE_LOCATION} on your computer.`}
          </html.p>
        )}
      </html.div>
      <html.div style={[styles.fields, busy && styles.waiting]}>
        <Field label="Address">
          <TextInput
            accessibilityLabel="Address"
            value={url}
            onChangeText={setUrl}
            editable={!busy}
            style={inputStyle(theme)}
            placeholder="studio.tailnet.ts.net"
            placeholderTextColor={theme.muted}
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
        <html.div style={styles.separator} />
        <Field label="Name">
          <TextInput
            ref={nameInput}
            accessibilityLabel="Name"
            value={name}
            onChangeText={setName}
            editable={!busy}
            style={inputStyle(theme)}
            placeholder={hostLabel(url) || "Optional"}
            placeholderTextColor={theme.muted}
            autoComplete="off"
            textContentType="none"
            onSubmitEditing={() => {
              if (complete) void connect();
            }}
            enablesReturnKeyAutomatically
            returnKeyType="go"
          />
        </Field>
      </html.div>
      {problem === undefined ? (
        <html.p style={[textStyles.caption, styles.hint]}>
          This iPhone needs Tailscale on, signed in to the same tailnet.
        </html.p>
      ) : (
        <html.div role="alert" style={styles.problem}>
          <SymbolView
            name="exclamationmark.circle.fill"
            size={controls.icon}
            tintColor={theme.danger}
          />
          <html.div style={styles.problemText}>
            <html.p style={[textStyles.error, styles.flush]}>{problem.title}</html.p>
            <html.p style={[textStyles.caption, styles.flush]}>{problem.body}</html.p>
          </html.div>
        </html.div>
      )}
      <GlassButton
        label={
          busy
            ? `Connecting to ${shownName}…`
            : problem === undefined
              ? mode.kind === "edit"
                ? "Save"
                : "Connect"
              : "Try Again"
        }
        busy={busy}
        disabled={!complete}
        prominent={!busy}
        fill
        onPress={() => void connect()}
      />
    </html.div>
  );
}

async function check(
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

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <html.div style={styles.field}>
      <html.span style={[textStyles.body, styles.label]}>{label}</html.span>
      {children}
    </html.div>
  );
}

function inputStyle(theme: Theme) {
  return {
    fontSize: typography.body.fontSize,
    fontWeight: typography.body.fontWeight,
    flex: 1,
    minWidth: 0,
    color: theme.foreground,
    minHeight: controls.touchTarget,
  };
}

const styles = css.create({
  sheet: {
    display: "flex",
    flexDirection: "column",
    paddingInline: spacing.gutter,
    paddingTop: spacing.xl,
    paddingBottom: spacing.gutter,
  },
  header: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: spacing.xs,
    paddingBottom: spacing.xl,
  },
  title: { margin: 0, textAlign: "center" },
  centered: { margin: 0, textAlign: "center", textWrap: "balance" },
  fields: {
    backgroundColor: tokens.surface,
    borderRadius: radii.card,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  waiting: { opacity: 0.6 },
  field: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    minHeight: 52,
    paddingInline: spacing.lg,
  },
  label: { width: 84, flexShrink: 0 },
  separator: {
    height: controls.hairline,
    marginLeft: spacing.lg,
    backgroundColor: tokens.separator,
  },
  hint: {
    margin: 0,
    paddingInline: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.gutter,
  },
  problem: {
    display: "flex",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    paddingInline: spacing.xs,
    paddingTop: spacing.md,
    paddingBottom: spacing.gutter,
  },
  problemText: { display: "flex", flexDirection: "column", gap: spacing.xs, flexShrink: 1 },
  flush: { margin: 0 },
});
