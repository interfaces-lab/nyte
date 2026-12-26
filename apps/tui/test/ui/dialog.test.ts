import { expect, test } from "bun:test";
import { Screen } from "../../src/ui/screen.tsx";
import { CHAT, newState } from "../model/state.ts";
import { mountUi } from "./mount.ts";

test("a secret is edited where the cursor is", async () => {
  const mounted = await mountUi({
    width: 60,
    height: 20,
    state: {
      ...newState({ created: true }),
      activity: [
        { id: "key", app: "agent", state: "blocked", kind: "secret", chat: CHAT, title: "KEY" },
      ],
      dialog: {
        kind: "prompt",
        purpose: { kind: "secret", record: "key" },
        value: "",
        back: null,
      },
    },
    view: Screen,
  });
  const { setup, store } = mounted;
  const value = (): string | null => {
    const { dialog } = store.state();

    return dialog?.kind === "prompt" ? dialog.value : null;
  };

  try {
    await setup.renderOnce();
    await setup.mockInput.pasteBracketedText("abcdef");
    expect(value()).toBe("abcdef");

    setup.mockInput.pressArrow("left");
    setup.mockInput.pressBackspace();
    expect(value()).toBe("abcdf");

    await setup.mockInput.typeText("XY");
    expect(value()).toBe("abcdXYf");

    setup.mockInput.pressArrow("left");
    setup.mockInput.pressArrow("left");
    setup.mockInput.pressKey("DELETE");
    expect(value()).toBe("abcdYf");

    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("❯ •••••• ");
  } finally {
    await mounted.close();
  }
});
