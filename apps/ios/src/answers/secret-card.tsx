import { useId, useRef, useState } from "react";
import { TextInput } from "react-native";
import type { TextInputInstance } from "react-native";
import { Button as MenuButton, HStack, Host, Image, Menu, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
} from "@expo/ui/swift-ui/modifiers";
import { css, html } from "react-strict-dom";
import type { ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { declineSecretParams, SECRET_LIFETIMES, secretParams } from "@nyte-ai/sdk/view";
import type { SecretDays } from "@nyte-ai/sdk/view";
import { useOpenWebLink } from "../chat/reply-links.tsx";
import { webAddress } from "../chat/link-targets.ts";
import { Button } from "../ui/button.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { cards, iconSizes, sizes, space, textStyles, typeScale, useTheme } from "../ui/theme.ts";
import { AskCard, AskNote, askStyles } from "./ask-card.tsx";
import { Text as NdsText } from "@nyte-ai/ui/text";

type Submission =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "declining" }
  | { readonly kind: "done" }
  | { readonly kind: "failed"; readonly message: string };

/**
 * An agent asks for a secret, such as an API key: a secure field to paste it into, how long the
 * server keeps it, and Decline. The caller keys it by record.
 */
export function SecretCard({
  record,
  origin,
  away,
  onAct,
}: {
  record: ActivityRecord;
  /** The subagent that asks, or undefined for this chat's own request. */
  origin: string | undefined;
  away: string | undefined;
  onAct: (params: Params<"activity.act">) => Promise<void>;
}) {
  const theme = useTheme();
  const titleId = useId();
  const field = useRef<TextInputInstance>(null);
  const openLink = useOpenWebLink();
  const label = record.title?.trim() || "Secret";
  const reason = record.msg?.trim() ?? "";
  const [value, setValue] = useState("");
  const [missing, setMissing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [days, setDays] = useState<SecretDays>(1);
  const [submission, setSubmission] = useState<Submission>({ kind: "idle" });
  const blocked =
    away !== undefined ||
    submission.kind === "saving" ||
    submission.kind === "declining" ||
    submission.kind === "done";

  const act = (params: Params<"activity.act">, pending: "saving" | "declining") => {
    setSubmission({ kind: pending });
    onAct(params).then(
      () => {
        haptic("success");
        setSubmission({ kind: "done" });
      },
      (cause: unknown) => {
        haptic("error");
        setSubmission({
          kind: "failed",
          message: cause instanceof Error ? cause.message : "Couldn't answer the request.",
        });
      },
    );
  };

  const save = () => {
    if (blocked) return;

    if (value.trim() === "") {
      setMissing(true);
      field.current?.focus();

      return;
    }

    act(secretParams(record, value, days), "saving");
  };

  return (
    <AskCard labelledBy={titleId}>
      <html.div style={askStyles.heading}>
        {origin === undefined ? null : (
          <NdsText
            size="base"
            tone="secondary"
            tabular
            style={askStyles.asker}
          >{`${origin} asks`}</NdsText>
        )}
        <html.div style={styles.titleRow}>
          <Glyph name="key.fill" size="chip" />
          <html.h2 id={titleId} style={[textStyles.title, askStyles.flush, styles.title]}>
            {label}
          </html.h2>
        </html.div>
        {reason === "" ? null : (
          <NdsText size="base" tone="secondary" tabular style={askStyles.flush}>
            {reason}
          </NdsText>
        )}
        {record.url === undefined ? null : (
          <html.button
            aria-label={`Open ${webAddress(record.url)}`}
            onClick={() => {
              if (record.url !== undefined) void openLink(record.url);
            }}
            style={styles.link}
          >
            <Glyph name="globe" size="chip" tone="link" />
            <NdsText size="base" tone="info" tabular>
              {`Open ${webAddress(record.url)}`}
            </NdsText>
          </html.button>
        )}
      </html.div>
      <html.div style={styles.fieldRow}>
        <TextInput
          ref={field}
          accessibilityLabel={label}
          accessibilityHint={reason === "" ? undefined : reason}
          placeholder="Paste it here"
          placeholderTextColor={theme.secondaryLabel}
          selectionColor={theme.link}
          value={value}
          editable={!blocked}
          secureTextEntry={!revealed}
          textContentType="none"
          autoComplete="off"
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          returnKeyType="done"
          onChangeText={(next) => {
            setValue(next);
            setMissing(false);
          }}
          onSubmitEditing={save}
          style={{
            ...typeScale.content,
            flex: 1,
            fontWeight: "400",
            color: theme.label,
            backgroundColor: theme.groupedCard,
            minHeight: sizes.target,
            paddingVertical: cards.insetBlock - sizes.hairline,
            paddingHorizontal: cards.optionInline - sizes.hairline,
            borderWidth: missing ? cards.selectedRing : sizes.hairline,
            borderColor: missing ? theme.errorInk : theme.divider,
            borderRadius: cards.optionRadius,
            borderCurve: "continuous",
          }}
        />
        <html.button
          aria-label={revealed ? `Hide ${label}` : `Show ${label}`}
          aria-pressed={revealed}
          disabled={blocked}
          onClick={() => setRevealed(!revealed)}
          style={styles.reveal}
        >
          <Glyph name={revealed ? "eye.slash" : "eye"} size="row" />
        </html.button>
      </html.div>
      {missing ? (
        <NdsText size="base" tone="danger" tabular role="alert" style={askStyles.flush}>
          {`Paste the ${label} first.`}
        </NdsText>
      ) : null}
      <NdsText size="base" tone="secondary" tabular style={askStyles.flush}>
        Saved to a private file only the agent&apos;s commands can read.
      </NdsText>
      <html.div style={askStyles.actions}>
        <LifetimeMenu days={days} disabled={blocked} onChange={setDays} />
        <html.div style={askStyles.spacer} />
        <Button
          variant="outline"
          size="md"
          loading={submission.kind === "declining"}
          disabled={blocked}
          onClick={() => act(declineSecretParams(record), "declining")}
        >
          Decline
        </Button>
        <Button
          variant="solid"
          size="md"
          loading={submission.kind === "saving"}
          disabled={blocked}
          onClick={save}
        >
          Save
        </Button>
      </html.div>
      <AskNote
        error={submission.kind === "failed" ? submission.message : undefined}
        away={away}
        done={submission.kind === "done"}
      />
    </AskCard>
  );
}

function LifetimeMenu({
  days,
  disabled,
  onChange,
}: {
  days: SecretDays;
  disabled: boolean;
  onChange: (days: SecretDays) => void;
}) {
  const theme = useTheme();
  const label = SECRET_LIFETIMES.find((option) => option.days === days)?.label ?? "";

  return (
    <Host matchContents>
      <Menu
        label={
          <HStack spacing={space.glyphLabel}>
            {days === null ? (
              <Image
                systemName="exclamationmark.triangle"
                size={iconSizes.chip}
                modifiers={[foregroundStyle(theme.warningInk)]}
              />
            ) : null}
            <Text
              modifiers={[
                font({ textStyle: "footnote", weight: "medium" }),
                foregroundStyle(theme.secondaryLabel),
              ]}
            >
              {label}
            </Text>
            <Image
              systemName="chevron.up.chevron.down"
              size={iconSizes.chevron}
              modifiers={[foregroundStyle(theme.tertiaryLabel)]}
            />
          </HStack>
        }
        modifiers={[
          buttonStyle("plain"),
          frame({ minHeight: sizes.target }),
          accessibilityLabel(`Delete after, ${label}`),
          disabledModifier(disabled),
        ]}
      >
        {SECRET_LIFETIMES.map((option) => (
          <MenuButton
            key={option.label}
            label={option.label}
            systemImage={option.days === days ? "checkmark" : undefined}
            onPress={() => onChange(option.days)}
          />
        ))}
      </Menu>
    </Host>
  );
}

const styles = css.create({
  titleRow: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.glyphLabel },
  title: { flexShrink: 1, minWidth: 0 },
  link: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: space.glyphLabel,
    minHeight: sizes.target,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
  },
  fieldRow: { display: "flex", flexDirection: "row", alignItems: "center", gap: space.control },
  reveal: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.target,
    height: sizes.target,
    padding: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
  },
});
