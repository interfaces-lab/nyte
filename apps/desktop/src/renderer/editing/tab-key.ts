import { toast } from "@nyte-ai/ui/toast";

interface TabKeyEvent {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

const MODIFIERS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta"]);

let cameByTab = false;
let alwaysMoves = false;

if (globalThis.window !== undefined) {
  window.addEventListener(
    "keydown",
    (event) => {
      cameByTab = event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey;
    },
    { capture: true },
  );
  window.addEventListener(
    "pointerdown",
    () => {
      cameByTab = false;
    },
    { capture: true },
  );
}

/**
 * Whether Tab moves the focus on instead of indenting: while the user goes through the window with
 * it, until they put the caret somewhere, and always once ⌃⇧M (Ctrl+M elsewhere) turned that on.
 */
export function createTabKey(platform: string) {
  let moves = false;

  return {
    entered: (): void => {
      moves = cameByTab;
    },
    placed: (): void => {
      moves = false;
    },
    movesFocus: (event: TabKeyEvent): boolean => {
      if (event.key === "Tab") {
        return (moves || alwaysMoves) && !event.ctrlKey && !event.metaKey && !event.altKey;
      }
      if (!MODIFIERS.has(event.key)) moves = false;

      return false;
    },
    switched: (event: TabKeyEvent): boolean => {
      const chord =
        event.code === "KeyM" &&
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.shiftKey === (platform === "darwin");

      if (!chord) return false;
      alwaysMoves = !alwaysMoves;
      toast.add({
        id: "tab-key",
        title: alwaysMoves ? "Tab moves the focus" : "Tab indents",
        timeout: 3000,
      });

      return true;
    },
  };
}
