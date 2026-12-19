import { Listbox, ListboxItem, ListboxLabel, ListboxList } from "@nyte-ai/ui/listbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

const modes = [
  {
    value: "ask",
    label: "Ask before editing",
    description: "Confirm file writes and shell commands.",
  },
  {
    value: "auto-edit",
    label: "Auto-edit files",
    description: "Write files directly; ask before running commands.",
  },
  {
    value: "full-auto",
    label: "Full access",
    description: "Run tools without prompting in this workspace.",
  },
  {
    value: "read-only",
    label: "Read-only",
    description: "Inspect files and answer questions without edits.",
  },
] as const;

export function Component() {
  return (
    <Listbox defaultValue="auto-edit">
      <div {...props(styles.field)}>
        <ListboxLabel>Approval mode</ListboxLabel>
        <ListboxList>
          {modes.map((mode) => (
            <ListboxItem key={mode.value} value={mode.value} description={mode.description}>
              {mode.label}
            </ListboxItem>
          ))}
        </ListboxList>
      </div>
    </Listbox>
  );
}

const styles = create({
  field: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    width: 280,
    maxWidth: "100%",
  },
});
