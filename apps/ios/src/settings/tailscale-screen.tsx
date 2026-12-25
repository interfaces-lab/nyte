import { Alert } from "react-native";
import { Button, Form, LabeledContent, Picker, Section, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  pickerStyle,
  tag,
  textSelection,
  truncationMode,
} from "@expo/ui/swift-ui/modifiers";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { TailscaleStatus } from "@nyte-ai/sdk/server";
import {
  nodeStatusLabel,
  routeFooter,
  SHARE_LOCATION,
  SIGN_OUT_CONFIRM,
} from "../computers/connect-copy.ts";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { displayAddress } from "../computers/connection.ts";
import { tailnet, useTailnet } from "../computers/tailnet.ts";
import type { TailnetRoute } from "../computers/tailnet-gate.ts";
import { DEVICE } from "../ui/device.ts";
import { toast } from "../ui/toast.tsx";
import { cards, useTheme } from "../ui/theme.ts";
import { HostStatusBadge } from "../ui/host-status-badge.tsx";
import { firstSectionMargin, formModifiers } from "../ui/form-sheet.tsx";

export function TailscalePage() {
  const theme = useTheme();
  const { host, connection } = useHost();
  const { copy } = useHostStatus();
  const server = useSnapshotFeed(
    `${host.id}:tailscale`,
    (signal) => connection.watch("server.tailscale.watch", {}, { signal }),
    [connection],
  );
  const tailnetState = useTailnet();
  const route = tailnetState.route ?? "builtIn";
  const status = tailnetState.status;
  const builtIn = route === "builtIn";
  const signedIn = builtIn && (status.state === "running" || status.state === "needsApproval");

  return (
    <Form modifiers={formModifiers("Tailscale", theme)}>
      <Section
        title="Connect Through"
        modifiers={[firstSectionMargin]}
        footer={<Text>{routeFooter(route)}</Text>}
      >
        <Picker
          selection={route}
          onSelectionChange={(next: TailnetRoute) => {
            if (next !== route) tailnet.choose(next);
          }}
          modifiers={[pickerStyle("segmented"), accessibilityLabel("Connect through")]}
        >
          <Text modifiers={[tag("builtIn")]}>Nyte</Text>
          <Text modifiers={[tag("app")]}>Tailscale App</Text>
        </Picker>
      </Section>
      {builtIn ? (
        <Section title="This Device">
          <LabeledContent label="Tailscale">
            <Text>{nodeStatusLabel(status)}</Text>
          </LabeledContent>
          {status.state === "running" ? (
            <>
              <LabeledContent label="Account">
                <Text modifiers={[textSelection(true)]}>{status.login}</Text>
              </LabeledContent>
              <LabeledContent label="Device Name">
                <Text modifiers={[textSelection(true)]}>{status.name}</Text>
              </LabeledContent>
              <LabeledContent label="Tailnet">
                <Text modifiers={[textSelection(true)]}>{status.tailnet}</Text>
              </LabeledContent>
            </>
          ) : null}
          {status.state === "needsLogin" ? (
            <Button label="Sign In to Tailscale" onPress={() => void signIn()} />
          ) : null}
          {status.state === "stopped" || status.state === "error" ? (
            <Button label="Start Tailscale" onPress={() => void signIn()} />
          ) : null}
          {status.state === "error" ? (
            <Text modifiers={[foregroundStyle(theme.secondaryLabel)]}>{status.message}</Text>
          ) : null}
          {status.state === "needsApproval" ? (
            <Text
              modifiers={[foregroundStyle(theme.secondaryLabel)]}
            >{`Ask your tailnet admin to approve this ${DEVICE} at login.tailscale.com/admin/machines.`}</Text>
          ) : null}
        </Section>
      ) : null}
      <Section
        title="Active Host"
        footer={<Text>{`Manage Remote Access on ${host.name} in Nyte › ${SHARE_LOCATION}.`}</Text>}
      >
        <LabeledContent
          label={
            <VStack alignment="leading" spacing={cards.headerGap}>
              <Text>{host.name}</Text>
              <Text
                modifiers={[
                  font({ textStyle: "footnote" }),
                  foregroundStyle(theme.secondaryLabel),
                  textSelection(true),
                  lineLimit(1),
                  truncationMode("middle"),
                ]}
              >
                {displayAddress(host)}
              </Text>
            </VStack>
          }
        >
          <HostStatusBadge copy={copy} />
        </LabeledContent>
        {server.status === "ready" ? <ServerTailscale status={server.data} /> : null}
      </Section>
      {signedIn ? (
        <Section>
          {/* oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role */}
          <Button role="destructive" onPress={confirmSignOut}>
            <Text modifiers={[frame({ maxWidth: Infinity })]}>Sign Out…</Text>
          </Button>
        </Section>
      ) : null}
    </Form>
  );
}

function ServerTailscale({ status }: { status: TailscaleStatus }) {
  return (
    <>
      {status.login_name === undefined ? null : (
        <LabeledContent label="Mac Account">
          <Text modifiers={[textSelection(true)]}>{status.login_name}</Text>
        </LabeledContent>
      )}
      <LabeledContent label="Secure Address">
        <Text>{HTTPS_LABELS[status.https]}</Text>
      </LabeledContent>
    </>
  );
}

const HTTPS_LABELS: Readonly<Record<TailscaleStatus["https"], string>> = {
  available: "Ready",
  pending: "Getting ready\u2026",
  unavailable: "Off",
};

async function signIn(): Promise<void> {
  const result = await tailnet.signIn();

  if (result.kind === "failed") toast.error("Couldn’t sign in to Tailscale", result.message);
}

function confirmSignOut(): void {
  Alert.alert(SIGN_OUT_CONFIRM.title, SIGN_OUT_CONFIRM.body, [
    { text: "Cancel", style: "cancel" },
    {
      text: "Sign Out",
      style: "destructive",
      onPress: () =>
        void tailnet
          .signOut()
          .catch(() => toast.error("Couldn’t sign out of Tailscale", "Try again.")),
    },
  ]);
}
