import { Input } from "@nyte-ai/ui/input";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Input variant="raised" placeholder="Release notes" aria-label="Raised input" />
      <Input variant="quiet" placeholder="Filter sessions" aria-label="Quiet input" />
      <Input variant="code" placeholder="sk-ant-api03-..." aria-label="Code input" />
      <Input variant="ghost" placeholder="Rename branch" aria-label="Ghost input" />
      <Input variant="bare" placeholder="Untitled session" aria-label="Bare input" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
