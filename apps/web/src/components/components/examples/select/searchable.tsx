import {
  Select,
  SelectContent,
  SelectEmpty,
  SelectFilterProvider,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSearch,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@nyte-ai/ui/select";
import { create, props } from "@stylexjs/stylex";

const recent = [
  { value: "typescript", label: "TypeScript" },
  { value: "go", label: "Go" },
] as const;

const all = [
  { value: "bash", label: "Bash" },
  { value: "c", label: "C" },
  { value: "cpp", label: "C++" },
  { value: "csharp", label: "C#" },
  { value: "css", label: "CSS" },
  { value: "elixir", label: "Elixir" },
  { value: "html", label: "HTML" },
  { value: "java", label: "Java" },
  { value: "javascript", label: "JavaScript" },
  { value: "json", label: "JSON" },
  { value: "kotlin", label: "Kotlin" },
  { value: "lua", label: "Lua" },
  { value: "markdown", label: "Markdown" },
  { value: "php", label: "PHP" },
  { value: "python", label: "Python" },
  { value: "ruby", label: "Ruby" },
  { value: "rust", label: "Rust" },
  { value: "sql", label: "SQL" },
  { value: "swift", label: "Swift" },
  { value: "toml", label: "TOML" },
  { value: "yaml", label: "YAML" },
  { value: "zig", label: "Zig" },
] as const;

const items = [...recent, ...all];

export function Component() {
  return (
    <div {...props(styles.frame)}>
      <SelectFilterProvider>
        <Select defaultValue="typescript" items={items}>
          <SelectTrigger width="wide" xstyle={styles.trigger} aria-label="Language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent
            search={
              <>
                <SelectSearch aria-label="Search languages" placeholder="Search languages" />
                <SelectEmpty>No languages match</SelectEmpty>
              </>
            }
          >
            <SelectGroup>
              <SelectGroupLabel>Recent</SelectGroupLabel>
              {recent.map((option) => (
                <SelectItem key={option.value} value={option.value} label={option.label}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectSeparator />
              <SelectGroupLabel>All Languages</SelectGroupLabel>
              {all.map((option) => (
                <SelectItem key={option.value} value={option.value} label={option.label}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </SelectFilterProvider>
    </div>
  );
}

const styles = create({
  frame: { width: 280, maxWidth: "100%" },
  trigger: { width: "100%" },
});
