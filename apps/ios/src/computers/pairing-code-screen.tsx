import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { AccessibilityInfo } from "react-native";
import { Redirect, router } from "expo-router";
import { HStack, ProgressView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  font,
  foregroundStyle,
  frame,
  kerning,
  monospacedDigit,
  multilineTextAlignment,
  navigationBarTitleDisplayMode,
  navigationTitle,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { connect } from "@nyte-ai/sdk/server";
import { rowHeights } from "../ui/row.tsx";
import { space, typeScale, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { CONFIRM_ON_MAC, pairFailure } from "./connect-copy.ts";
import type { ConnectCopy, PairResult } from "./connect-copy.ts";
import { requestPairing } from "@nyte-ai/sdk/connect";
import type { AskToPair, PairingLink } from "@nyte-ai/sdk/connect";
import { displayAddress } from "./connection.ts";
import { DEVICE } from "../ui/device.ts";
import { ProminentButton, SheetFrame } from "./grouped-sheet.tsx";
import { controlDial, savePairedHost } from "./host-context.tsx";
import { tailnet } from "./tailnet.ts";
import { waitForGate } from "./tailnet-gate.ts";
import type { TailnetGate } from "./tailnet-gate.ts";

type Stage =
  | { readonly kind: "connecting" }
  | { readonly kind: "waiting"; readonly code: string }
  | { readonly kind: "failed"; readonly result: PairResult; readonly copy: ConnectCopy };

const CODE_TRACKING = typeScale.greeting.fontSize * 0.14;

const STATUS_CARD_RADIUS = 26;

const pairedTokens = new Set<string>();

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
    <SheetFrame>
      <VStack
        spacing={0}
        modifiers={[
          navigationTitle(`Pair with ${name}`),
          navigationBarTitleDisplayMode("inline"),
          padding({ horizontal: space.gutter, bottom: space.control }),
          frame({ maxWidth: Infinity, maxHeight: Infinity }),
          background(theme.groupedPage),
        ]}
      >
        {stage.kind === "waiting" ? (
          <Statement title={CONFIRM_ON_MAC} body={`Pair only if ${name} shows the same code.`}>
            <Text
              modifiers={[
                font({ textStyle: "largeTitle", weight: "bold" }),
                monospacedDigit(),
                kerning(CODE_TRACKING),
                accessibilityLabel(stage.code.split("").join(" ")),
              ]}
            >
              {stage.code}
            </Text>
          </Statement>
        ) : null}
        {stage.kind === "failed" ? (
          <Statement title={stage.copy.title} body={stage.copy.body} />
        ) : null}
        <Spacer minLength={space.sheet} />
        {stage.kind === "failed" ? (
          <ProminentButton
            label={retryLabel(stage.result)}
            onPress={() => retry(stage.result, start)}
          />
        ) : (
          <VStack alignment="leading" spacing={space.control}>
            <HStack
              spacing={space.slot}
              modifiers={[
                padding({ horizontal: space.gutter }),
                frame({ maxWidth: Infinity, minHeight: rowHeights.single, alignment: "leading" }),
                background(
                  theme.groupedCard,
                  shapes.roundedRectangle({
                    cornerRadius: STATUS_CARD_RADIUS,
                    roundedCornerStyle: "continuous",
                  }),
                ),
              ]}
            >
              <ProgressView />
              <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>
                {stage.kind === "waiting"
                  ? `Waiting for ${name}\u2026`
                  : `Connecting to ${name}\u2026`}
              </Text>
            </HStack>
            <Text
              modifiers={[
                font({ textStyle: "footnote" }),
                foregroundStyle(theme.secondaryLabel),
                padding({ horizontal: space.gutter }),
              ]}
            >
              {displayAddress(link.host)}
            </Text>
          </VStack>
        )}
      </VStack>
    </SheetFrame>
  );
}

function Statement({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children?: ReactNode;
}) {
  const theme = useTheme();

  return (
    <VStack
      spacing={space.glyphLabel}
      modifiers={[padding({ top: space.control, horizontal: space.control })]}
    >
      {children}
      <Text modifiers={[font({ textStyle: "headline" }), multilineTextAlignment("center")]}>
        {title}
      </Text>
      <Text
        modifiers={[
          font({ textStyle: "subheadline" }),
          foregroundStyle(theme.secondaryLabel),
          multilineTextAlignment("center"),
        ]}
      >
        {body}
      </Text>
    </VStack>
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
    outcome = await requestPairing(ask, { token: link.token, name: DEVICE, signal, onCode });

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
