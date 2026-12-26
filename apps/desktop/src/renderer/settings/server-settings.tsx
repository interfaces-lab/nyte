import { Button } from "@nyte-ai/ui/button";
import { Input } from "@nyte-ai/ui/input";
import { PasswordField } from "@nyte-ai/ui/password-field";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Switch } from "@nyte-ai/ui/switch";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ApiJSON as Json, SettingsSetting as SettingInfo } from "@nyte-ai/sdk/server";
import { parseSettingNumber, settingValue } from "@nyte-ai/sdk/view";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import type { SettingsGroup as PluginGroup } from "./placement.ts";
import { OptionSelect, SettingsRow, SettingsSection } from "./rows.tsx";

export interface SettingChange {
  readonly id: string;
  readonly value: Json;
}

function sayFailed(message: string): void {
  toast.add({ type: "error", title: "Couldn't change the setting.", description: message });
}

/**
 * The server's settings with the changes still being saved in them, so a control shows what was
 * picked at once and the next change starts from it. A change that fails puts the value back.
 */
export function useSettingChanges(
  connection: Connection,
  settings: readonly SettingInfo[],
): {
  readonly settings: readonly SettingInfo[];
  readonly pending: boolean;
  /** Resolves to whether the server took the changes. */
  readonly change: (
    changes: readonly SettingChange[],
    onFailed?: (message: string) => void,
  ) => Promise<boolean>;
} {
  const [saving, setSaving] = useState<ReadonlyMap<string, { run: number; value: Json }>>(
    () => new Map(),
  );
  const runs = useRef(0);
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const change = async (
    changes: readonly SettingChange[],
    onFailed: (message: string) => void = sayFailed,
  ): Promise<boolean> => {
    runs.current += 1;
    const run = runs.current;
    const before = last.current;
    const save = async (): Promise<boolean> => {
      await before;

      try {
        for (const each of changes) await connection.call("settings.set", each);

        return true;
      } catch (cause) {
        onFailed(errorMessage(cause));

        return false;
      }
    };
    const saved = save();

    last.current = saved;
    setSaving(
      (held) =>
        new Map([...held, ...changes.map(({ id, value }) => [id, { run, value }] as const)]),
    );
    const taken = await saved;

    setSaving((held) => new Map([...held].filter(([, each]) => each.run !== run)));

    return taken;
  };

  return {
    settings:
      saving.size === 0
        ? settings
        : settings.map((setting) => {
            const held = setting.type === "secret" ? undefined : saving.get(setting.id);

            return held === undefined ? setting : { ...setting, value: held.value };
          }),
    pending: saving.size > 0,
    change,
  };
}

export function PluginGroups({
  connection,
  groups,
  titled,
}: {
  readonly connection: Connection;
  readonly groups: readonly PluginGroup[];
  readonly titled: boolean;
}): ReactElement {
  return (
    <>
      {groups.map((group) => (
        <PluginGroupSection
          key={group.key}
          connection={connection}
          title={titled ? group.title : undefined}
          group={group}
        />
      ))}
    </>
  );
}

function PluginGroupSection({
  connection,
  title,
  group,
}: {
  readonly connection: Connection;
  readonly title: string | undefined;
  readonly group: PluginGroup;
}): ReactElement {
  const { settings, change } = useSettingChanges(connection, group.settings);

  return (
    <SettingsSection title={title}>
      {settings.map((setting) => (
        <SettingsRow
          key={setting.id}
          title={setting.title}
          description={setting.description}
          controlWidth="wide"
        >
          <PluginSetting
            setting={setting}
            onApply={(value) => change([{ id: setting.id, value }])}
          />
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}

export function PluginSetting({ setting, onApply }: FieldProps): ReactElement {
  const choices = setting.choices ?? [];
  const kind: string = setting.type;

  if (kind === "multiple") {
    return <MultipleField setting={setting} onApply={onApply} />;
  }

  if (setting.type !== "choice") {
    if (setting.type === "secret") {
      return <SecretField setting={setting} onApply={onApply} />;
    }

    if (setting.type === "switch") {
      return (
        <Switch
          label={setting.title}
          checked={settingValue(setting) === true}
          onCheckedChange={(checked) => void onApply(checked)}
        />
      );
    }

    if (setting.type === "text") {
      return <TextField setting={setting} onApply={onApply} />;
    }

    return <NumberField setting={setting} onApply={onApply} />;
  }

  const value = settingValue(setting);

  return (
    <OptionSelect
      label={setting.title}
      options={choices.map((choice) => ({ value: choice.value, label: choice.title }))}
      value={typeof value === "string" ? value : null}
      disabled={choices.length === 0}
      onValueChange={(next) => void onApply(next)}
    />
  );
}

interface FieldProps {
  readonly setting: SettingInfo;
  /** Resolves to whether the value was saved. A field keeps what was typed when it wasn't. */
  readonly onApply: (value: Json) => Promise<boolean>;
}

function useDraft(onApply: FieldProps["onApply"]) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (value: Json): Promise<void> => {
    setSaving(true);
    const saved = await onApply(value);

    setSaving(false);
    if (saved) setDraft(null);
  };

  return { draft, setDraft, saving, save };
}

export function chosenValues(setting: SettingInfo): readonly string[] {
  const value = settingValue(setting);

  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function MultipleField({ setting, onApply }: FieldProps): ReactElement {
  const choices = setting.choices ?? [];

  return (
    <ToggleGroup
      multiple
      aria-label={setting.title}
      value={[...chosenValues(setting)]}
      onValueChange={(values) =>
        void onApply(
          choices.map((choice) => choice.value).filter((value) => values.includes(value)),
        )
      }
    >
      {choices.map((choice) => (
        <Toggle key={choice.value} value={choice.value} size="sm">
          {choice.title}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function TextField({ setting, onApply }: FieldProps): ReactElement {
  const value = settingValue(setting);
  const saved = typeof value === "string" ? value : "";
  const { draft, setDraft, saving, save } = useDraft(onApply);

  return (
    <form
      {...props(styles.form)}
      onSubmit={(event) => {
        event.preventDefault();

        if (draft !== null && draft !== saved) void save(draft);
      }}
    >
      <Input
        aria-label={setting.title}
        autoComplete="off"
        spellCheck={false}
        value={draft ?? saved}
        disabled={saving}
        xstyle={styles.input}
        onValueChange={setDraft}
      />
      <Button
        type="submit"
        variant="outline"
        loading={saving}
        disabled={draft === null || draft === saved}
      >
        Save
      </Button>
    </form>
  );
}

function NumberField({ setting, onApply }: FieldProps): ReactElement {
  const value = settingValue(setting);
  const saved = typeof value === "number" ? String(value) : "";
  const { draft, setDraft, saving, save } = useDraft(onApply);
  const typed = parseSettingNumber(setting, draft ?? "");
  const valid = typed.kind === "valid";

  return (
    <form
      {...props(styles.form)}
      onSubmit={(event) => {
        event.preventDefault();

        if (typed.kind === "valid") void save(typed.value);
      }}
    >
      <Input
        variant="code"
        inputMode="decimal"
        aria-label={setting.title}
        autoComplete="off"
        value={draft ?? saved}
        disabled={saving}
        xstyle={styles.input}
        onValueChange={setDraft}
      />
      <Button type="submit" variant="outline" loading={saving} disabled={!valid || draft === saved}>
        Save
      </Button>
    </form>
  );
}

function SecretField({ setting, onApply }: FieldProps): ReactElement {
  const { draft, setDraft, saving, save } = useDraft(onApply);
  const value = (draft ?? "").trim();
  const saved = setting.set === true;

  return (
    <form
      {...props(styles.form)}
      onSubmit={(event) => {
        event.preventDefault();

        if (value !== "") void save(value);
      }}
    >
      <PasswordField
        variant="code"
        toggleLabel={`Show ${setting.title}`}
        aria-label={setting.title}
        autoComplete="off"
        spellCheck={false}
        placeholder={saved ? "Saved" : undefined}
        value={draft ?? ""}
        disabled={saving}
        xstyle={styles.input}
        onValueChange={setDraft}
      />
      <Button type="submit" variant="outline" loading={saving} disabled={value === ""}>
        Save
      </Button>
      {saved && (
        <Button variant="outline" disabled={saving} onClick={() => void save(null)}>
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
