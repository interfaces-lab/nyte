import { MermaidDiagram } from "@nyte-ai/ui/markdown";
import { create, props } from "@stylexjs/stylex";

const SOURCE = `flowchart LR
  Draft --> Review --> Merge`;

export function Component() {
  return (
    <div {...props(styles.root)}>
      <MermaidDiagram source={SOURCE} />
    </div>
  );
}

const styles = create({ root: { width: "100%", maxWidth: 480 } });
