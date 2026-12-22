import { Twin } from "../twin";
import { Card } from "../home/card";
import { sceneFrames } from "./scenes";

/**
 * The statement under the hero, laid out as Rex's intro card: the copy at the top left, and below
 * it one Nyte window lying on a table, seen through a CSS camera. Its top fades into the card and
 * its edges into a vignette. The window is the `wall` twin, drawn flat, looping while it's on
 * screen; pointing at a pane or its chat turns the pane into its agent's logo.
 */
export function Intro() {
  return (
    <Card height="screen" tone="ink">
      <div className="relative z-10 px-card-inset pt-10 pb-panel-y">
        <div className="max-w-[30em] text-statement text-muted-foreground">
          <h2 className="inline text-foreground">
            Nyte is a workspace for coding agents. Every chat gets an editor, terminals, a browser
            and git beside it.
          </h2>{" "}
          <p className="inline">
            Run Claude Code, Codex, OpenCode or Nyte's own agent on any model, side by side. Chats
            keep running on your machine's server after you quit.
          </p>
          <p className="mt-[1.1rem]">On your Mac, in your terminal, and on your iPhone.</p>
        </div>
      </div>

      <div className="wall-film relative isolate min-h-[clamp(24rem,60vw,34rem)] flex-1 overflow-clip">
        <div className="wall-camera absolute inset-0">
          <div className="wall-tilt absolute top-[26%] left-[2%] w-[clamp(60rem,106%,100rem)]">
            <Twin
              scene="wall"
              frames={sceneFrames("wall")}
              mode="loop"
              interactive
              scheme="dark"
              label="One Nyte window: chats on two projects listed under Needs You and Working, and five chat panes on four agents streaming tool calls."
            />
          </div>
        </div>
      </div>
    </Card>
  );
}
