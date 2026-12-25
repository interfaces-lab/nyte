import { create, props } from "@stylexjs/stylex";
import { useContext } from "react";
import type { ReactElement } from "react";
import type { StoreModel } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { modelDisplayName, modelIcon } from "../models/picker-state.ts";
import { SubagentsContext } from "./tools/subagent-call.tsx";

const styles = create({
  line: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    minWidth: 0,
    marginBlockEnd: space.s1,
    color: role.contentSecondary,
    fontSize: type.fontXs,
    lineHeight: type.leadingXs,
  },
});

export function SentBy({ model }: { readonly model: StoreModel | undefined }): ReactElement {
  const models = useContext(SubagentsContext)?.models;
  const name = model === undefined ? "parent agent" : (modelDisplayName(models, model) ?? model.id);

  return (
    <div {...props(styles.line)}>
      <Icon name={model === undefined ? "agent" : modelIcon(model)} size="xs" />
      <span {...props(truncate)}>{`Sent by ${name}`}</span>
    </div>
  );
}
