import { StyleSheet, Text, View } from "react-native";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import { ProviderTile } from "../ui/provider-tile.tsx";
import {
  providerPlates,
  providerTile,
  statusDot,
  tileTints,
  typeScale,
  useTheme,
} from "../ui/theme.ts";
import { terminalProgram, terminalState } from "./terminal-list.ts";

const metrics = providerTile.title;

export function TerminalTile({
  terminal,
  page,
}: {
  terminal: TerminalsTerminal | undefined;
  page?: string;
}) {
  const theme = useTheme();
  const program = terminal === undefined ? { kind: "shell" as const } : terminalProgram(terminal);
  const state = terminal === undefined ? "neutral" : terminalState(terminal).status;
  const dot = state === "working" ? theme.accent : state === "failed" ? tileTints.red : undefined;

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {program.kind === "agent" ? (
        <ProviderTile
          provider={program.agent === "claude" ? "claude-code" : "codex-cli"}
          size="title"
        />
      ) : (
        <View style={styles.plate}>
          <Text allowFontScaling={false} style={styles.letter}>
            {program.kind === "command" ? program.letter : ">_"}
          </Text>
        </View>
      )}
      {page === undefined || dot === undefined ? null : (
        <View style={[styles.dot, { backgroundColor: dot, borderColor: page }]} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  plate: {
    width: metrics.size,
    height: metrics.size,
    borderRadius: metrics.radius,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: providerPlates.agent.plate,
  },
  letter: {
    ...typeScale.code,
    fontWeight: "700",
    color: providerPlates.agent.ink,
  },
  dot: {
    position: "absolute",
    right: -statusDot.overhang,
    bottom: -statusDot.overhang,
    width: statusDot.size,
    height: statusDot.size,
    borderRadius: statusDot.size / 2,
    borderWidth: statusDot.ring,
  },
});
