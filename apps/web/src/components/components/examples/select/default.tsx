import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

type Model = "sonnet" | "opus" | "gpt-5" | "gemini" | "deepseek";

const models = [
  { value: "sonnet", label: "Claude Sonnet 4" },
  { value: "opus", label: "Claude Opus 4" },
  { value: "gpt-5", label: "GPT-5" },
  { value: "gemini", label: "Gemini 2.5 Pro" },
  { value: "deepseek", label: "DeepSeek R1" },
] as const satisfies readonly { readonly value: Model; readonly label: string }[];

export function Component() {
  const [model, setModel] = useState<Model>("sonnet");

  return (
    <div {...props(styles.frame)}>
      <Select
        items={models}
        value={model}
        onValueChange={(next) => {
          if (next !== null) setModel(next);
        }}
      >
        <SelectTrigger width="wide" xstyle={styles.trigger} aria-label="Model">
          <SelectValue placeholder="Choose a model" />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          {models.map((option) => (
            <SelectItem key={option.value} value={option.value} label={option.label}>
              {option.label}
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
