import { useQuery } from "@tanstack/react-query";
import { Host } from "@expo/ui";
import { Button, HStack, Image, Menu, Section, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import type { HostView } from "@nyte-ai/sdk";
import type { ClientConnection } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import { layout, space, useTheme } from "../ui/theme.ts";

const COMPUTER: SFSymbol = "desktopcomputer";

const MAC_MODELS = [
  ["macbook", "laptopcomputer"],
  ["macmini", "macmini"],
  ["macstudio", "macstudio"],
  ["macpro", "macpro.gen3"],
  ["imac", "desktopcomputer"],
] as const satisfies readonly (readonly [string, SFSymbol])[];

const chipFont = { textStyle: "body", weight: "semibold" } as const;

/** The header's host chip: the host's kind of computer and name, opening the host menu. */
export function HostMenu({ onScan, onAdd }: { onScan: () => void; onAdd: () => void }) {
  const theme = useTheme();
  const { connection, hosts, switchTo } = useHost();
  const symbol = useHostSymbol();

  return (
    <Host matchContents={{ horizontal: true }} style={chipHost}>
      <Menu
        label={
          <HStack
            spacing={layout.glyphLabelGap}
            modifiers={[
              padding({ horizontal: space.slot }),
              frame({ minHeight: layout.target, maxWidth: layout.chipMaxWidth }),
              contentShape(shapes.rectangle()),
            ]}
          >
            <Image systemName={symbol} modifiers={[font(chipFont), foregroundStyle(theme.label)]} />
            <Text modifiers={[font(chipFont), foregroundStyle(theme.label), lineLimit(1)]}>
              {connection.name}
            </Text>
          </HStack>
        }
        modifiers={[
          buttonStyle("plain"),
          accessibilityLabel(`Host ${connection.name}, switch host`),
        ]}
      >
        <Section title="Hosts">
          {hosts.map((host) => (
            <Button
              key={host.url}
              label={host.name}
              systemImage={host.url === connection.url ? "checkmark" : undefined}
              onPress={() => {
                if (host.url !== connection.url) void switchTo(host);
              }}
            />
          ))}
        </Section>
        <Section>
          <Button label="Scan Pairing Code" systemImage="qrcode.viewfinder" onPress={onScan} />
          <Button label="Add Host" systemImage="plus" onPress={onAdd} />
        </Section>
      </Menu>
    </Host>
  );
}

function useHostSymbol(): SFSymbol {
  const { client, connection } = useHost();

  const described = useQuery({
    queryKey: ["host-machine", connection.url],
    staleTime: Infinity,
    queryFn: () => describeMachine(client),
  });

  return described.data ?? COMPUTER;
}

async function describeMachine(client: ClientConnection): Promise<SFSymbol> {
  for await (const view of client.watch()) return machineSymbol(view);

  throw new Error("The host closed before it described itself.");
}

function machineSymbol({ name, platform }: Pick<HostView, "name" | "platform">): SFSymbol {
  if (platform === "linux") return "server.rack";

  if (platform === "win32") return "pc";

  if (platform !== "darwin") return COMPUTER;
  const model = name.toLowerCase().replaceAll(/[^a-z]/g, "");

  return MAC_MODELS.find(([word]) => model.includes(word))?.[1] ?? COMPUTER;
}

const chipHost = { height: layout.target } as const;
