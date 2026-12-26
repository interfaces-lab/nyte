import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { errorMessage } from "../../shared/error-message.ts";
import { useMutation } from "../lib/use-mutation.ts";

const styles = create({
  notice: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s3,
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
  },
  text: {
    margin: 0,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    textWrap: "pretty",
  },
});

const words = new Intl.ListFormat("en");

/** What Git goes without in a repository whose folder isn't trusted. */
export function WithheldNotice({
  connection,
  root,
  withheld,
}: {
  readonly connection: Connection;
  readonly root: string;
  readonly withheld: readonly string[];
}): ReactElement {
  const trust = useMutation({
    mutationFn: () => connection.call("workspace.trust", { folder: root, trusted: true }),
    onError: (cause) =>
      toast.add({
        type: "error",
        title: "Couldn't trust this folder",
        description: errorMessage(cause),
      }),
  });

  const filters = withheld.some((name) => name.startsWith("filter "));

  return (
    <div role="status" {...props(styles.notice)}>
      <p {...props(styles.text)}>
        This folder isn’t trusted, so Git runs without its {words.format(withheld)}.
        {filters && " Files can show as changed when they aren’t."}
      </p>
      <Button size="sm" loading={trust.isPending} onClick={() => trust.mutate()}>
        Trust Folder
      </Button>
    </div>
  );
}
