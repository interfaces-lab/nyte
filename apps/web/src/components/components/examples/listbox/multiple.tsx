import { Listbox, ListboxItem, ListboxLabel, ListboxList } from "@nyte-ai/ui/listbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { Text } from "@nyte-ai/ui/text";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const files = [
  "src/app.tsx",
  "src/router.ts",
  "src/routes/index.tsx",
  "src/routes/settings.tsx",
  "src/lib/session.ts",
  "src/lib/storage.ts",
  "src/styles/theme.ts",
  "package.json",
  "README.md",
] as const;

export function Component() {
  const [staged, setStaged] = useState<string[]>(["src/app.tsx", "src/lib/session.ts"]);

  return (
    <Listbox multiple value={staged} onValueChange={setStaged}>
      <div {...props(styles.field)}>
        <div {...props(styles.header)}>
          <ListboxLabel>Files to stage</ListboxLabel>
          <Text size="sm" tone="secondary" tabular>
            {staged.length} of {files.length} selected
          </Text>
        </div>
        <ListboxList xstyle={styles.list}>
          {files.map((file) => (
            <ListboxItem key={file} value={file}>
              {file}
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
  list: { maxHeight: 200 },
});
