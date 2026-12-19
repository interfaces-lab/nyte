import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc<typeof import("./loader.tsx")> = {
  status: "public",
  title: "Loader",
  summary:
    "A turning ring for waiting on the app or the network, such as opening a file, running a shell job or reconnecting. While an AI agent works, use `Spinner` instead.",
  guidance: {
    do: [
      "Use Loader when the app is waiting on something that isn't an agent. Nyte's task marks show a Loader for a background job and a `Spinner` for an agent's turn.",
      "Put the Loader where the result will appear, such as in place of the icon of a download that's still running.",
      "Say what is loading in text nearby, or with `aria-busy` on the region that's loading.",
    ],
    dont: [
      "Don't use a Loader for AI work. The ring means the app is waiting, and the moon of `Spinner` means an agent is working.",
      "Don't add a Loader to a `Button` yourself. Set `loading` on the button, which shows a Loader in place of the label and blocks presses.",
      "Don't count on the Loader alone to say that something is loading. It's hidden from screen readers and stands still when reduced motion is on.",
    ],
  },
  accessibility: [
    "Always hidden from assistive technology. It has no `label` prop.",
    "Say that something is loading in words, such as a status message, or with `aria-busy` on the region that's loading.",
    "With reduced motion on, the ring stops turning and shows a still arc.",
  ],
  components: {
    Loader: {
      summary:
        "A 16px ring that turns once every 800ms, in the colour of the text around it. It has one size.",
      props: {
        xstyle: {
          description: "StyleX styles for the loader's place in a layout, such as margin.",
          type: 'Restyle<"Loader">',
          webOnly: true,
        },
      },
    },
  },
};
