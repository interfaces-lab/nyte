import { Textarea } from "@nyte-ai/ui/textarea";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Textarea
        variant="raised"
        placeholder="Answer in concise sentences."
        aria-label="Raised textarea"
      />
      <Textarea
        variant="quiet"
        placeholder="Notes for this session..."
        aria-label="Quiet textarea"
      />
      <Textarea
        variant="code"
        placeholder="pnpm --dir apps/web typecheck"
        aria-label="Code textarea"
      />
      <Textarea variant="ghost" placeholder="Add a short note" aria-label="Ghost textarea" />
      <Textarea variant="bare" placeholder="Draft reply..." aria-label="Bare textarea" />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
