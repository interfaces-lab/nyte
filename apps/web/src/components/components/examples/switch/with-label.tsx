import { SwitchField } from "@nyte-ai/ui/switch";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

export function Component() {
  const [wrap, setWrap] = useState(true);
  const [sound, setSound] = useState(false);

  return (
    <div {...props(styles.stack)}>
      <SwitchField
        label="Code block word wrap"
        description="Wrap long lines in chat and diff blocks."
        checked={wrap}
        onCheckedChange={setWrap}
      />
      <SwitchField
        label="Completion sound"
        description="Play a chime when a background turn finishes."
        checked={sound}
        onCheckedChange={setSound}
      />
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s3, width: 320, maxWidth: "100%" },
});
