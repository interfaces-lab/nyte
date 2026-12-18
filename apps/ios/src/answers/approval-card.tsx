import { useId, useState } from "react";
import { TextInput } from "react-native";
import { css, html } from "react-strict-dom";
import type { ActivityRecord, Params } from "@nyte-ai/sdk/server";
import { approvalTitle } from "@nyte-ai/sdk/view";
import { Button } from "../ui/button.tsx";
import { haptic } from "../ui/haptics.ts";
import { cards, sizes, textStyles, typeScale, useTheme } from "../ui/theme.ts";
import { AskCard, AskNote, askStyles } from "./ask-card.tsx";
import { Text } from "@nyte-ai/ui/text";

type Submission =
  | { readonly kind: "idle" }
  | { readonly kind: "pending"; readonly action: string | undefined }
  | { readonly kind: "done" }
  | { readonly kind: "failed"; readonly message: string };

/**
 * An agent asks for permission or a sign-in: what it wants, and the actions the record offers,
 * the first one prominent. A record without actions takes a typed reply. The caller keys it by
 * record.
 */
export function ApprovalCard({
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
  const [value, setValue] = useState("");
  const [submission, setSubmission] = useState<Submission>({ kind: "idle" });
  const actions = record.actions ?? [];
  const title = approvalTitle(record);
  const detail = record.msg?.trim() ?? "";
  const blocked = away !== undefined || submission.kind === "pending" || submission.kind === "done";

  const act = (params: Params<"activity.act">) => {
    if (blocked) return;
    setSubmission({ kind: "pending", action: params.action });
    onAct(params).then(
      () => {
        haptic("success");
        setSubmission({ kind: "done" });
      },
      (cause: unknown) => {
        haptic("error");
        setSubmission({
          kind: "failed",
          message: cause instanceof Error ? cause.message : "Couldn't send your answer.",
        });
      },
    );
  };

  const reply = () => {
    if (value.trim() !== "") act({ id: record.id, text: value });
  };

  return (
    <AskCard labelledBy={titleId}>
      <html.div style={askStyles.heading}>
        {origin === undefined ? null : (
          <Text
            size="base"
            tone="secondary"
            tabular
            style={askStyles.asker}
          >{`${origin} asks`}</Text>
        )}
        <html.h2 id={titleId} style={[textStyles.title, askStyles.flush]}>
          {title}
        </html.h2>
      </html.div>
      {detail === "" ? null : (
        <html.p style={[textStyles.code, askStyles.flush, styles.detail]}>{detail}</html.p>
      )}
      {actions.length === 0 ? (
        <html.div style={askStyles.actions}>
          <TextInput
            accessibilityLabel={title}
            placeholder="Enter response"
            placeholderTextColor={theme.secondaryLabel}
            selectionColor={theme.link}
            value={value}
            editable={!blocked}
            returnKeyType="send"
            onChangeText={setValue}
            onSubmitEditing={reply}
            style={{
              ...typeScale.content,
              flex: 1,
              fontWeight: "400",
              color: theme.label,
              backgroundColor: theme.groupedCard,
              minHeight: sizes.target,
              paddingVertical: cards.insetBlock - sizes.hairline,
              paddingHorizontal: cards.optionInline - sizes.hairline,
              borderWidth: sizes.hairline,
              borderColor: theme.divider,
              borderRadius: cards.optionRadius,
              borderCurve: "continuous",
            }}
          />
          <Button
            variant="solid"
            size="md"
            loading={submission.kind === "pending"}
            disabled={blocked || value.trim() === ""}
            onClick={reply}
          >
            Send
          </Button>
        </html.div>
      ) : (
        <html.div style={[askStyles.actions, styles.end]}>
          {actions.map((action, index) => (
            <Button
              key={action.id}
              variant={index === 0 ? "solid" : "outline"}
              size="md"
              loading={submission.kind === "pending" && submission.action === action.id}
              disabled={blocked}
              onClick={() => act({ id: record.id, action: action.id })}
            >
              {action.label}
            </Button>
          ))}
        </html.div>
      )}
      <AskNote
        error={submission.kind === "failed" ? submission.message : undefined}
        away={away}
        done={submission.kind === "done"}
      />
    </AskCard>
  );
}

const styles = css.create({
  detail: { textAlign: "start" },
  end: { justifyContent: "flex-end" },
});
