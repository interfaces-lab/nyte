import { useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { Redirect, router } from "expo-router";
import { Button, HStack, ProgressView, Section, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  font,
  foregroundStyle,
  frame,
  listRowBackground,
  monospacedDigit,
} from "@expo/ui/swift-ui/modifiers";
import { connect } from "@nyte-ai/sdk/server";
import { FormSheet, firstSectionMargin } from "../ui/form-sheet.tsx";
import { space, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { CONFIRM_ON_MAC, pairFailure } from "./connect-copy.ts";
import type { ConnectCopy } from "./connect-copy.ts";
import { displayAddress } from "./connection.ts";
import type { PairingLink } from "./connection.ts";
import { controlDial, DEVICE_NAME, savePairedHost } from "./host-context.tsx";
import { requestPairing } from "./pairing.ts";
import type { AskToPair, PairResult } from "./pairing.ts";
import { tailnet } from "./tailnet.ts";
import { waitForGate } from "./tailnet-gate.ts";
import type { TailnetGate } from "./tailnet-gate.ts";

type Stage =
  | { readonly kind: "connecting" }
  | { readonly kind: "waiting"; readonly code: string }
  | { readonly kind: "failed"; readonly result: PairResult; readonly copy: ConnectCopy };

const pairedTokens = new Set<string>();

/**
 * Pairs with the server a link names: dials it on the tailnet, shows the code the Mac shows, and
 * saves the server once the owner confirms it there. The app then opens on it. Closing the sheet
 * gives up.
 */
export function PairingCodeScreen({ link }: { link: PairingLink }) {
  return pairedTokens.has(link.token) ? <Redirect href="/" /> : <PairingSheet link={link} />;
}

function PairingSheet({ link }: { link: PairingLink }) {
  const theme = useTheme();
  const name = link.host.name;
  const [stage, setStage] = useState<Stage>({ kind: "connecting" });
  const attempt = useRef<AbortController>(undefined);

  async function start() {
    attempt.current?.abort();
    const controller = new AbortController();
    attempt.current = controller;
    setStage({ kind: "connecting" });
    const result = await pairWith(link, controller.signal, (code) => {
      setStage({ kind: "waiting", code });
      AccessibilityInfo.announceForAccessibility(`${CONFIRM_ON_MAC}: ${code.split("").join(" ")}`);
    });

    if (attempt.current !== controller) return;
    const copy = pairFailure(result, name);
    if (copy === undefined) return;
    setStage({ kind: "failed", result, copy });
    AccessibilityInfo.announceForAccessibility(copy.title);
  }

  useMountEffect(() => {
    void start();
    return () => attempt.current?.abort();
  });

  return (
    <FormSheet title={`Pair with ${name}`}>
      {stage.kind === "waiting" ? (
        <Section modifiers={[firstSectionMargin, listRowBackground("clear")]}>
          <VStack spacing={space.control} modifiers={[frame({ maxWidth: Infinity })]}>
            <Text
              modifiers={[
                font({ textStyle: "largeTitle", weight: "bold", design: "monospaced" }),
                monospacedDigit(),
                accessibilityLabel(stage.code.split("").join(" ")),
              ]}
            >
              {stage.code}
            </Text>
            <Text modifiers={[font({ textStyle: "headline" })]}>{CONFIRM_ON_MAC}</Text>
            <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>
              {`Pair only if ${name} shows the same code.`}
            </Text>
          </VStack>
        </Section>
      ) : null}
      {stage.kind === "failed" ? (
        <Section title={stage.copy.title} modifiers={[firstSectionMargin]}>
          <Text>{stage.copy.body}</Text>
          <Button label={retryLabel(stage.result)} onPress={() => retry(stage.result, start)} />
        </Section>
      ) : (
        <Section
          modifiers={stage.kind === "connecting" ? [firstSectionMargin] : undefined}
          footer={<Text>{displayAddress(link.host)}</Text>}
        >
          <HStack spacing={space.control}>
            <ProgressView />
            <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>
              {stage.kind === "waiting"
                ? `Waiting for ${name}\u2026`
                : `Connecting to ${name}\u2026`}
            </Text>
          </HStack>
        </Section>
      )}
    </FormSheet>
  );
}

async function pairWith(
  link: PairingLink,
  signal: AbortSignal,
  onCode: (code: string) => void,
): Promise<PairResult> {
  const blocked = await readyTailnet(link.host.address, signal);
  if (blocked !== undefined) return blocked;

  const server = connect(controlDial(link.host.address)());
  const ask: AskToPair = (params, signal) =>
    server.watch("server.pairing.request", params, { signal });
  let outcome;

  try {
    outcome = await requestPairing(ask, { token: link.token, name: DEVICE_NAME, signal, onCode });

    if (
      outcome.kind === "denied" &&
      (await server.call("server.version", {}, { signal }).then(
        (said) => said.id === link.host.id,
        () => false,
      ))
    ) {
      outcome = { kind: "paired" } as const;
    }
  } finally {
    server.close();
  }

  if (outcome.kind !== "paired") return outcome;

  try {
    pairedTokens.add(link.token);
    await savePairedHost(link.host);
    return outcome;
  } catch {
    pairedTokens.delete(link.token);
    return { kind: "notSaved" };
  }
}

async function readyTailnet(address: string, signal: AbortSignal): Promise<PairResult | undefined> {
  const gate = await waitForGate(tailnet, address, signal, settled);
  if (gate?.kind !== "signIn" && gate?.kind !== "stopped") return blocked(gate);

  const signedIn = await tailnet.signIn();
  if (signal.aborted) return { kind: "cancelled" };
  if (signedIn.kind === "failed") return { kind: "tailnetStopped", message: signedIn.message };
  if (signedIn.kind === "cancelled") return { kind: "signIn" };
  return blocked(await waitForGate(tailnet, address, signal, settled));
}

function settled(gate: TailnetGate): gate is Exclude<TailnetGate, { kind: "starting" }> {
  return gate.kind !== "starting";
}

function blocked(
  gate: Exclude<TailnetGate, { kind: "starting" }> | undefined,
): PairResult | undefined {
  switch (gate?.kind) {
    case undefined:
      return { kind: "cancelled" };
    case "ready":
      return undefined;
    case "approval":
      return { kind: "approval" };
    case "signIn":
      return { kind: "signIn" };
    case "stopped":
      return { kind: "tailnetStopped", message: gate.message };
  }
}

function needsNewCode(result: PairResult): boolean {
  return result.kind === "closed" || result.kind === "denied" || result.kind === "rejected";
}

function retryLabel(result: PairResult): string {
  if (result.kind === "signIn") return "Sign In to Tailscale";
  return needsNewCode(result) ? "Scan a New Code" : "Try Again";
}

function retry(result: PairResult, start: () => Promise<void>): void {
  if (needsNewCode(result)) router.replace("/scan");
  else void start();
}
