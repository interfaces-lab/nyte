import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@nyte-ai/ui/select";
import { create, props } from "@stylexjs/stylex";

const actions = [
  { value: "rename", label: "Rename session" },
  { value: "duplicate", label: "Duplicate session" },
  { value: "pin", label: "Pin to sidebar" },
  { value: "archive", label: "Archive session" },
  { value: "delete", label: "Delete session" },
] as const;

export function Component() {
  return (
    <div {...props(styles.frame)}>
      <Select defaultValue="rename" items={actions}>
        <SelectTrigger width="wide" xstyle={styles.trigger} aria-label="Session action">
          <SelectValue placeholder="Choose an action" />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectItem value="rename" label="Rename session">
            Rename session
          </SelectItem>
          <SelectItem value="duplicate" label="Duplicate session">
            Duplicate session
          </SelectItem>
          <SelectItem value="pin" label="Pin to sidebar">
            Pin to sidebar
          </SelectItem>
          <SelectItem value="archive" label="Archive session">
            Archive session
          </SelectItem>
          <SelectSeparator />
          <SelectItem value="delete" label="Delete session" variant="danger">
            Delete session
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

const styles = create({
  frame: { width: 280, maxWidth: "100%" },
  trigger: { width: "100%" },
});
