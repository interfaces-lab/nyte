import { CheckboxField } from "@nyte-ai/ui/checkbox";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const files = ["sidebar.tsx", "row.tsx", "checkbox.tsx"];

export function Component() {
  const [viewed, setViewed] = useState<readonly string[]>(["row.tsx"]);

  return (
    <div {...props(styles.list)}>
      <CheckboxField
        label="All files viewed"
        checked={viewed.length === files.length}
        indeterminate={viewed.length > 0 && viewed.length < files.length}
        onCheckedChange={(checked) => setViewed(checked ? files : [])}
      />
      <div {...props(styles.children)}>
        {files.map((file) => (
          <CheckboxField
            key={file}
            label={file}
            checked={viewed.includes(file)}
            onCheckedChange={(checked) =>
              setViewed((current) =>
                checked ? [...current, file] : current.filter((path) => path !== file),
              )
            }
          />
        ))}
      </div>
    </div>
  );
}

const styles = create({
  list: { display: "grid", gap: space.s1_5 },
  children: { display: "grid", gap: space.s1, paddingInlineStart: space.s6 },
});
