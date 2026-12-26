import { createElement } from "react";
import { IconAgents } from "central-icons/IconAgents";
import { IconBuildingBlocks } from "central-icons/IconBuildingBlocks";
import { IconChanges } from "central-icons/IconChanges";
import { IconClawd } from "central-icons/IconClawd";
import { IconCmd } from "central-icons/IconCmd";
import { IconFolder1 } from "central-icons/IconFolder1";
import { IconOpenaiCodex } from "central-icons/IconOpenaiCodex";

const central = (icon) => () => createElement(icon, { mode: "raw", ariaHidden: true });

export const glyphs = {
  file: central(IconChanges),
  folder: central(IconFolder1),
  command: central(IconCmd),
  skill: central(IconBuildingBlocks),
  claude: central(IconClawd),
  codex: central(IconOpenaiCodex),
  agent: central(IconAgents),
};
