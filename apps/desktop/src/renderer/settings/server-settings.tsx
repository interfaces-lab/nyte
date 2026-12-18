import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Switch } from "@nyte-ai/ui/switch";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ApiJSON as Json, SettingsSetting as SettingInfo } from "@nyte-ai/sdk/server";
import { parseSettingNumber, settingValue } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import { useMutation } from "../lib/use-mutation.ts";
import type { SettingsGroup as PluginGroup } from "./placement.ts";
import { OptionSelect, SettingsRow, SettingsSection } from "./rows.tsx";

/** Sets a server setting, saying so when the server refuses. */
export function useApplySetting(connection: Connection) {
  return useMutation({
    mutationFn: (input: { readonly id: string; readonly value: Json }) =>
      connection.call("settings.set", input),
    onError: (error: Error) =>
      toast.add({
        type: "error",
        title: "Couldn't change the setting.",
        description: error.message,
      }),
  });
}

/**
 * Server settings on a page, one card per group, each setting with the field its type calls for.
 * On Extensions each card has its section's title; on the app's pages, whose own controls lead,
 * the cards have none.
 */
export function PluginGroups({
  connection,
  groups,
  titled,
}: {
  readonly connection: Connection;
  readonly groups: readonly PluginGroup[];
  readonly titled: boolean;
}): ReactElement {
  const apply = useApplySetting(connection);

  return (
    <>
      {groups.map((group) => (
        <SettingsSection key={group.key} title={titled ? group.title : undefined}>
          {group.settings.map((setting) => (
            <SettingsRow
              key={setting.id}
              title={setting.title}
              description={setting.description}
              controlWidth="wide"
            >
              <PluginSetting
                setting={setting}
                disabled={apply.isPending}
                onApply={(value) => apply.mutate({ id: setting.id, value })}
              />
            </SettingsRow>
          ))}
        </SettingsSection>
      ))}
    </>
  );
}

export function PluginSetting({
  setting,
  disabled,
  onApply,
}: {
  readonly setting: SettingInfo;
  readonly disabled: boolean;
  readonly onApply: (value: Json) => void;
}): ReactElement {
  const choices = setting.choices ?? [];
  const kind: string = setting.type;

  if (kind === "multiple") {
    return <MultipleField setting={setting} disabled={disabled} onApply={onApply} />;
  }

  if (setting.type !== "choice") {
    if (setting.type === "secret") {
      return <SecretField setting={setting} disabled={disabled} onApply={onApply} />;
    }

    if (setting.type === "switch") {
      return (
        <Switch
          label={setting.title}
          checked={settingValue(setting) === true}
          disabled={disabled}
          onCheckedChange={(checked) => onApply(checked)}
        />
      );
    }

    if (setting.type === "text") {
      return <TextField setting={setting} disabled={disabled} onApply={onApply} />;
    }

    return <NumberField setting={setting} disabled={disabled} onApply={onApply} />;
  }

  const value = settingValue(setting);

  return (
    <OptionSelect
      label={setting.title}
      options={choices.map((choice) => ({ value: choice.value, label: choice.title }))}
      value={typeof value === "string" ? value : null}
      disabled={disabled || choices.length === 0}
      onValueChange={(next) => onApply(next)}
    />
  );
}

interface FieldProps {
  readonly setting: SettingInfo;
  readonly disabled: boolean;
  readonly onApply: (value: Json) => void;
}

/** The values a `multiple` setting holds; anything else in it is dropped. */
export function chosenValues(setting: SettingInfo): readonly string[] {
  const value = settingValue(setting);

  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function MultipleField({ setting, disabled, onApply }: FieldProps): ReactElement {
  const choices = setting.choices ?? [];

  return (
    <ToggleGroup
      multiple
      aria-label={setting.title}
      value={[...chosenValues(setting)]}
      onValueChange={(values) =>
        onApply(choices.map((choice) => choice.value).filter((value) => values.includes(value)))
      }
    >
      {choices.map((choice) => (
        <Toggle key={choice.value} value={choice.value} size="sm" disabled={disabled}>
          {choice.title}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function TextField({ setting, disabled, onApply }: FieldProps): ReactElement {
  const value = settingValue(setting);
  const saved = typeof value === "string" ? value : "";
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <form
      {...props(styles.form)}
      onSubmit={(event) => {
        event.preventDefault();

        if (draft !== null && draft !== saved) onApply(draft);
        setDraft(null);
      }}
    >
      <Input
        aria-label={setting.title}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? saved}
        disabled={disabled}
        xstyle={styles.input}
        onValueChange={setDraft}
      />
      <Button
        type="submit"
        variant="outline"
        disabled={disabled || draft === null || draft === saved}
      >
        Save
      </Button>
    </form>
  );
}

function NumberField({ setting, disabled, onApply }: FieldProps): ReactElement {
  const value = settingValue(setting);
  const saved = typeof value === "number" ? String(value) : "";
  const [draft, setDraft] = useState<string | null>(null);
  const typed = parseSettingNumber(setting, draft ?? "");
  const valid = typed.kind === "valid";

  return (
    <form
      {...props(styles.form)}
      onSubmit={(event) => {
        event.preventDefault();

        if (typed.kind === "valid") onApply(typed.value);
        setDraft(null);
      }}
    >
      <Input
        variant="code"
        inputMode="decimal"
        aria-label={setting.title}
        autoComplete="off"
        value={draft ?? saved}
        disabled={disabled}
        xstyle={styles.input}
        onValueChange={setDraft}
      />
      <Button type="submit" variant="outline" disabled={disabled || !valid || draft === saved}>
        Save
      </Button>
    </form>
  );
}

function SecretField({ setting, disabled, onApply }: FieldProps): ReactElement {
  const [draft, setDraft] = useState("");
  const value = draft.trim();
  const saved = setting.set === true;

  return (
    <form
      {...props(styles.form)}
      onSubmit={(event) => {
        event.preventDefault();

        if (value === "") return;
        onApply(value);
        setDraft("");
      }}
    >
      <Input
        variant="code"
        type="password"
        aria-label={setting.title}
        autoComplete="off"
        spellCheck={false}
        placeholder={saved ? "Saved" : undefined}
        value={draft}
        disabled={disabled}
        xstyle={styles.input}
        onValueChange={setDraft}
      />
      <Button type="submit" variant="outline" disabled={disabled || value === ""}>
        Save
      </Button>
      {saved && (
        <Button variant="outline" disabled={disabled} onClick={() => onApply(null)}>
          Remove
        </Button>
      )}
    </form>
  );
}

const styles = create({
  form: { display: "flex", alignItems: "center", gap: space.s2, width: "100%" },
  input: { flex: 1, minWidth: 0 },
});
