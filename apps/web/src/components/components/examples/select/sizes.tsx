import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import type { SelectTriggerSize } from "@nyte-ai/ui/select";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

const sizes = [
  { value: "sm", label: "Small" },
  { value: "md", label: "Medium" },
  { value: "lg", label: "Large" },
  { value: "xl", label: "Extra large" },
] as const satisfies readonly { readonly value: SelectTriggerSize; readonly label: string }[];

export function Component() {
  return (
    <div {...props(styles.stack)}>
      {sizes.map((size) => (
        <Select key={size.value} defaultValue={size.value} items={sizes}>
          <SelectTrigger
            size={size.value}
            width="wide"
            xstyle={styles.trigger}
            aria-label={size.label}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            {sizes.map((item) => (
              <SelectItem key={item.value} value={item.value} label={item.label}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ))}
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 280, maxWidth: "100%" },
  trigger: { width: "100%" },
});
