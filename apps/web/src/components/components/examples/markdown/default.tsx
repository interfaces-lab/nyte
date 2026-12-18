import { Markdown } from "@nyte-ai/ui/markdown";
import { create, props } from "@stylexjs/stylex";

const REPLY = `## Fixing the build

The failure comes from \`src/routes/index.tsx\`, which imports a module that moved.

1. Update the import path.
2. Run the tests again.

\`\`\`ts
import { loadUser } from "../data/users.ts";
\`\`\`

See the [migration notes](https://example.com/migration) for the other renames.`;

export function Component() {
  return (
    <div {...props(styles.root)}>
      <Markdown>{REPLY}</Markdown>
    </div>
  );
}

const styles = create({ root: { width: "100%", maxWidth: 560 } });
