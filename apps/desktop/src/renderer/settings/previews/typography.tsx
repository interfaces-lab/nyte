import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { UserMessageView } from "../../chat/user-message.tsx";
import { Prose } from "../../shared/prose.tsx";
import { conversation } from "../../theme/schema.stylex.ts";

const QUESTION = { text: "Where do we read the config file?", files: [] };

const ANSWER = `In \`loadConfig\`. It joins \`NYTE_HOME\` with \`config.json\` and parses it once at startup:

\`\`\`ts
export function loadConfig(home: string): Config {
  return parseConfig(readFileSync(join(home, "config.json"), "utf8"));
}
\`\`\``;

export function TypographyPreview(): ReactElement {
  return (
    <div {...props(styles.turn)}>
      <UserMessageView content={QUESTION} entry="preview" clipped={false} editing={undefined} />
      <Prose markdown={ANSWER} />
    </div>
  );
}

const styles = create({
  turn: {
    display: "flex",
    flexDirection: "column",
    gap: conversation.rowGap,
    minWidth: 0,
    paddingBlock: space.s3,
    paddingInline: space.s4,
  },
});
