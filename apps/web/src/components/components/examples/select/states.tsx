import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Select defaultValue="main" items={[{ value: "main", label: "main" }]}>
        <SelectTrigger width="wide" xstyle={styles.trigger} aria-label="Default branch">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectItem value="main" label="main">
            main
          </SelectItem>
        </SelectContent>
      </Select>
      <Select defaultValue="release" items={[{ value: "release", label: "release/v2 (locked)" }]}>
        <SelectTrigger width="wide" xstyle={styles.trigger} disabled aria-label="Disabled branch">
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectItem value="release" label="release/v2 (locked)">
            release/v2 (locked)
          </SelectItem>
        </SelectContent>
      </Select>
      <Select defaultValue="missing" items={[{ value: "missing", label: "origin/deleted" }]}>
        <SelectTrigger
          width="wide"
          xstyle={styles.trigger}
          aria-invalid
          aria-label="Invalid branch"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectItem value="missing" label="origin/deleted">
            origin/deleted
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 280, maxWidth: "100%" },
  trigger: { width: "100%" },
});
