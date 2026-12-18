import { CodeBlock } from "@nyte-ai/ui/markdown";
import { create, props } from "@stylexjs/stylex";

const CODE = `export function greet(name: string): string {
  return \`Hello, \${name}\`;
}`;

export function Component() {
  return (
    <div {...props(styles.root)}>
      <CodeBlock code={CODE} language="ts" />
    </div>
  );
}

const styles = create({ root: { width: "100%", maxWidth: 480 } });
