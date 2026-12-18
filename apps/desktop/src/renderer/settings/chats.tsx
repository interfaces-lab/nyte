import { Slider } from "@nyte-ai/ui/slider";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { usePersisted } from "../lib/persisted.ts";
import { CHAT_WIDTH, preferences } from "../theme/appearance-store.ts";
import { SettingsRow, SettingsSection, SwitchRow } from "./rows.tsx";

const styles = create({
  width: {
    display: "flex",
    alignItems: "center",
    gap: space.s3,
  },
  slider: { width: 150, paddingBlock: space.s2 },
  value: {
    minWidth: "7ch",
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
    textAlign: "end",
  },
});

function ChatWidthRow(): ReactElement {
  const width = usePersisted(preferences.chatWidth);

  return (
    <SettingsRow title="Chat width" description="The widest a conversation grows">
      <span {...props(styles.width)}>
        <Slider.Root
          min={CHAT_WIDTH.min}
          max={CHAT_WIDTH.max}
          step={CHAT_WIDTH.step}
          value={width}
          xstyle={styles.slider}
          onValueChange={(next) => preferences.chatWidth.set(next)}
        >
          <Slider.Control>
            <Slider.Track>
              <Slider.Thumb aria-label="Chat width" aria-valuetext={`${String(width)} pixels`} />
            </Slider.Track>
          </Slider.Control>
        </Slider.Root>
        <span aria-hidden="true" {...props(styles.value)}>
          {width} px
        </span>
      </span>
    </SettingsRow>
  );
}

/** How chats read in Nyte on this Mac. Nyte Code shows no chats. */
export function ChatsSettings(): ReactElement {
  return (
    <SettingsSection>
      <ChatWidthRow />
      <SwitchRow
        setting={preferences.codeBlockWordWrap}
        title="Code block word wrap"
        description="Wrap long lines in chat code blocks instead of scrolling sideways"
      />
    </SettingsSection>
  );
}
