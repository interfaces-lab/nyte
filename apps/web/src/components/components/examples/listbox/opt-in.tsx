import { Listbox, ListboxItem, ListboxLabel, ListboxList } from "@nyte-ai/ui/listbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Text } from "@nyte-ai/ui/text";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const branches = [
  "main",
  "fix/session-restore",
  "feat/listbox",
  "feat/password-field",
  "chore/bump-base-ui",
  "spike/virtual-transcript",
] as const;

export function Component() {
  const [chosen, setChosen] = useState<string[]>(["feat/listbox"]);

  return (
    <Listbox multiple="opt-in" activateOnFocus value={chosen} onValueChange={setChosen}>
      <div {...props(styles.field)}>
        <div {...props(styles.header)}>
          <ListboxLabel>Branches to push</ListboxLabel>
          <Text size="sm" tone="secondary" tabular>
            {chosen.length} of {branches.length} selected
          </Text>
        </div>
        <ListboxList>
          {branches.map((branch) => (
            <ListboxItem key={branch} value={branch}>
              {branch}
            </ListboxItem>
          ))}
        </ListboxList>
      </div>
    </Listbox>
  );
}

const styles = create({
  field: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1_5,
    width: 280,
    maxWidth: "100%",
  },
  header: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.s4,
  },
});
