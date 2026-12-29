import { Button } from "@nyte-ai/ui/button";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Row } from "@nyte-ai/ui/row";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Stack } from "@nyte-ai/ui/stack";
import { create } from "@stylexjs/stylex";

const panels = [
  ["Top", { placement: "top" }],
  ["Left", { placement: "left" }],
  ["Right", { placement: "right" }],
  ["Card", { placement: "center", swipeDirection: "up" }],
  ["Detached", { placement: "bottom" }, "detached"],
  ["Page", { placement: "right" }, "page"],
  ["Page From Bottom", { placement: "bottom" }, "page"],
] as const;

/** Opens a second sheet from each placement. */
export function Component() {
  return (
    <Stack direction="row" wrap justify="center">
      {panels.map(([name, layout, variant]) => (
        <Dialog.Root key={name} {...layout}>
          <Dialog.Trigger render={<Button variant="outline">{name}</Button>} />
          <Dialog.Popup variant={variant}>
            <Stack direction="row" align="center" justify="between" xstyle={styles.column}>
              <Stack gap={1}>
                <Dialog.Title>Keyboard Shortcuts</Dialog.Title>
                <Dialog.Description>Nyte Code for macOS</Dialog.Description>
              </Stack>
              <Dialog.Close render={<Button variant="outline">Close</Button>} />
            </Stack>
            <Dialog.Scroll xstyle={styles.column}>
              {shortcuts.map(([action, keys, detail]) => (
                <Dialog.Root key={action} placement="bottom">
                  <Row interactive size="lg">
                    <Dialog.Trigger
                      render={
                        <Row.Primary>
                          <Row.Label>{action}</Row.Label>
                          <Row.Meta>
                            <Kbd keys={keys} />
                          </Row.Meta>
                        </Row.Primary>
                      }
                    />
                  </Row>
                  <Dialog.Popup>
                    <Dialog.Handle />
                    <Stack gap={1}>
                      <Dialog.Title>{action}</Dialog.Title>
                      <Dialog.Description>{detail}</Dialog.Description>
                    </Stack>
                    <Dialog.Close render={<Button variant="solid">Done</Button>} />
                  </Dialog.Popup>
                </Dialog.Root>
              ))}
            </Dialog.Scroll>
          </Dialog.Popup>
        </Dialog.Root>
      ))}
    </Stack>
  );
}

const styles = create({
  column: { width: "100%", maxWidth: 640, alignSelf: "center" },
});

const shortcuts = [
  ["Quick Open", ["⌘", "P"], "Type part of a file name to open it."],
  ["Go to Line", ["⌃", "G"], "Enter the line number in the current file."],
  ["Go to Symbol", ["⇧", "⌘", "O"], "Jump to a function or type in this file."],
  ["Find in File", ["⌘", "F"], "Find text in the current file."],
  [
    "Search in Folder",
    ["⇧", "⌘", "F"],
    "Search files in the folder, including hidden files that Git tracks.",
  ],
  ["Command Menu", ["⌘", "K"], "Find a command by name and run it."],
  ["Split Right", ["⌘", "\\"], "Open this file in a new pane on the right."],
  ["Save All", ["⌥", "⌘", "S"], "Write changes in all open files to disk."],
  ["Close Tab", ["⌘", "W"], "Close the active tab."],
] as const;
