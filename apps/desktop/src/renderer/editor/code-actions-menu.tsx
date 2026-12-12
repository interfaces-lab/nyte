import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { CodeAction } from "./language-types.ts";
import { Icon } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem } from "@nyte-ai/ui/menu";
import { space } from "@nyte-ai/ui/styles/schema.stylex";

const GROUPS = [
  { label: "Quick Fix", matches: (kind: string) => kind === "quickfix" },
  { label: "Extract", matches: (kind: string) => kind === "refactor.extract" },
  { label: "Inline", matches: (kind: string) => kind === "refactor.inline" },
  { label: "Rewrite", matches: (kind: string) => kind === "refactor.rewrite" },
  { label: "Refactor", matches: (kind: string) => kind === "refactor" },
  { label: "Source", matches: (kind: string) => kind.startsWith("source") },
] as const;

const styles = create({
  menu: { maxWidth: "min(480px, var(--available-width))" },
  applying: { display: "inline-flex", alignItems: "center", gap: space.s1_5 },
});

export function CodeActionsMenu({
  anchor,
  actions,
  running,
  onPick,
  onClose,
}: {
  readonly anchor: { readonly getBoundingClientRect: () => DOMRect };
  readonly actions: readonly CodeAction[];
  readonly running: CodeAction | undefined;
  readonly onPick: (action: CodeAction) => void;
  readonly onClose: () => void;
}): ReactElement {
  const groups = GROUPS.map((group) => ({
    label: group.label,
    actions: actions
      .filter((action) => group.matches(action.kind))
      .toSorted((first, second) => Number(second.preferred) - Number(first.preferred)),
  })).filter((group) => group.actions.length > 0);

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent
        anchor={anchor}
        align="start"
        sideOffset={4}
        aria-busy={running !== undefined}
        xstyle={styles.menu}
      >
        {groups.map((group) => (
          <MenuGroup key={group.label}>
            <MenuGroupLabel>{group.label}</MenuGroupLabel>
            {group.actions.map((action) => (
              <MenuItem
                key={`${String(action.token.answer)}:${String(action.token.item)}`}
                layout="plain"
                closeOnClick={false}
                disabled={action.disabled !== null || (running !== undefined && action !== running)}
                meta={actionMeta(action, running)}
                onClick={() => onPick(action)}
              >
                {action.title}
              </MenuItem>
            ))}
          </MenuGroup>
        ))}
      </MenuContent>
    </Menu>
  );
}

function actionMeta(
  action: CodeAction,
  running: CodeAction | undefined,
): ReactElement | string | undefined {
  if (action === running) {
    return (
      <span {...props(styles.applying)}>
        <Loader />
        Applying…
      </span>
    );
  }

  if (action.disabled !== null) return action.disabled;

  return action.preferred && running === undefined ? <Icon name="return" size="sm" /> : undefined;
}
