import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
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
    <div {...props(styles.frame)}>
      <Select defaultValue="auto-edit" items={modes}>
        <SelectTrigger width="wide" xstyle={styles.trigger} aria-label="Approval mode">
          <SelectValue placeholder="Select approval mode" />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false} matchAnchorWidth>
          {modes.map((mode) => (
            <SelectItem
              key={mode.value}
              value={mode.value}
              label={mode.label}
              description={mode.description}
            >
              {mode.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const styles = create({
  frame: { width: 280, maxWidth: "100%" },
  trigger: { width: "100%" },
});
