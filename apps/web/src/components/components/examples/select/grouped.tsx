import {
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@nyte-ai/ui/select";
import { create, props } from "@stylexjs/stylex";

const anthropic = [
  { value: "sonnet-4", label: "Claude Sonnet 4" },
  { value: "opus-4", label: "Claude Opus 4" },
  { value: "haiku-3.5", label: "Claude Haiku 3.5" },
] as const;

const openai = [
  { value: "gpt-5", label: "GPT-5" },
  { value: "o3", label: "o3" },
  { value: "o4-mini", label: "o4-mini" },
] as const;

const items = [...anthropic, ...openai];

export function Component() {
  return (
    <div {...props(styles.frame)}>
      <Select defaultValue="sonnet-4" items={items}>
        <SelectTrigger width="wide" xstyle={styles.trigger} aria-label="Model">
          <SelectValue placeholder="Choose a model" />
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false}>
          <SelectGroup>
            <SelectGroupLabel>Anthropic</SelectGroupLabel>
            {anthropic.map((option) => (
              <SelectItem key={option.value} value={option.value} label={option.label}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <SelectGroupLabel>OpenAI</SelectGroupLabel>
            {openai.map((option) => (
              <SelectItem key={option.value} value={option.value} label={option.label}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

const styles = create({
  frame: { width: 280, maxWidth: "100%" },
  trigger: { width: "100%" },
});
