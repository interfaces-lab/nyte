import { StyleSheet, View } from "react-native";
import { css, html } from "react-strict-dom";
import Svg, { G, Path } from "react-native-svg";
import { useHost, useHostStatus } from "../computers/host-context.tsx";
import { missingContentCopy } from "../computers/host-status.ts";
import type { MissingContent } from "../computers/host-status.ts";
import { NyteMark } from "../computers/nyte-mark.tsx";
import { signInToTailnet, tailnetSignInLabel } from "../computers/tailnet-sign-in.ts";
import { TailnetIllustration } from "./tailnet-illustration.tsx";
import { Button } from "./button.tsx";
import { space, textStyles, textTones, useTheme } from "./theme.ts";

export function OfflineEmptyState({ resource }: { resource: MissingContent }) {
  const { host, connection } = useHost();
  const { status, copy } = useHostStatus();
  const { title, detail } = missingContentCopy(resource, status, host.name, copy);
  const signIn = tailnetSignInLabel(status);
  return (
    <View style={frame.canvas}>
      <html.div style={styles.canvas}>
        {status.kind === "blocked" && status.reason.startsWith("tailscale-") ? (
          <TailnetIllustration />
        ) : (
          <ChatDrawer />
        )}
        <html.h2 style={[textStyles.title, styles.center]}>{title}</html.h2>
        {detail === undefined ? null : (
          <html.p style={[textStyles.content, textTones.secondaryLabel, styles.center]}>
            {detail}
          </html.p>
        )}
        {signIn === undefined ? null : (
          <html.div style={styles.action}>
            <Button
              variant="solid"
              size="lg"
              onClick={() => void signInToTailnet(() => connection.wake())}
            >
              {signIn}
            </Button>
          </html.div>
        )}
      </html.div>
    </View>
  );
}

const CARD = "M0 4Q0 0 4 2L50 25Q54 27 54 31V70L0 43Z";

function ChatDrawer() {
  const theme = useTheme();
  return (
    <Svg width={192} height={128} viewBox="0 0 240 160" accessible={false}>
      <G
        stroke={theme.secondaryLabel}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        fill={theme.paper}
      >
        <Path d="M87 108V118L157 153L209 127V115Z M157 143V153" />
        <Path d="M83 38V110L157 147L214 118.5V46Z" />
        <Path d="M83 38V110L157 147V75Z M81 36V41L157 79L216 49.5V44.5Z" fill={theme.elevated} />
        <Path d="M81 36L140 6.5L216 44.5L157 74Z M157 74V79" fill={theme.opaqueCard} />
        <Path d="M88 47L152 79V108L88 76Z M88 81L152 113V140L88 108Z" />
        <Path d="M110 96V103L130 113V106M114 112L126 118" fill="none" />
        <Path d="M26 72L83 43.5V77.5L26 106Z" fill={theme.elevated} />
        <Path d="M26 99.5L83 71L151 109L98 135.5Z" />
        <G stroke={theme.link}>
          {[0, 1, 2].map((i) => (
            <G key={i} x={79 - 18 * i} y={38 + 9 * i}>
              <Path d={CARD} />
              <Path d={CARD} fill={theme.link} opacity={0.1} />
            </G>
          ))}
          <Path d="M51 69L86 86.5M51 75L73 86M47 46L42 35M39 51L28 45M55 43L56 34" fill="none" />
        </G>
        <Path d="M98 108L151 81.5V109L98 135.5Z" fill={theme.elevated} />
        <Path d="M26 72V106L98 142V108Z" />
        <Path
          d="M49 91.5L74 104V115L64 110L58 112V107L49 102.5Z M52 113L71 122.5"
          fill={theme.elevated}
        />
      </G>
      <G transform="matrix(1 .5 -1 .5 148.5 29)">
        <NyteMark size={22} color={theme.secondaryLabel} />
      </G>
    </Svg>
  );
}

const frame = StyleSheet.create({
  canvas: { flexGrow: 1, justifyContent: "center" },
});

const styles = css.create({
  canvas: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.control,
    paddingInline: space.section,
    paddingBottom: space.section,
  },
  action: {
    display: "flex",
    flexDirection: "row",
    justifyContent: "center",
    paddingTop: space.control,
  },
  center: { margin: 0, maxWidth: 306, textAlign: "center" },
});
