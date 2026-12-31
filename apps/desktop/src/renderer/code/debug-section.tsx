import { Collapsible } from "@nyte-ai/ui/collapsible";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import type { ReactElement, ReactNode } from "react";
import { debugStyles as styles } from "./debug-panel.stylex.ts";

export function DebugSection({
  title,
  open,
  onOpenChange,
  children,
}: {
  readonly title: string;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Collapsible.Root
      {...(onOpenChange === undefined
        ? { defaultOpen: open ?? true }
        : { open: open ?? true, onOpenChange })}
      xstyle={styles.section}
    >
      <Collapsible.Trigger xstyle={[text.sm, styles.sectionTitle]}>
        <Collapsible.Chevron />
        {title}
      </Collapsible.Trigger>
      <Collapsible.Panel animated={false}>{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
}
