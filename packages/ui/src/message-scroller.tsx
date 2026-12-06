import { MessageScroller } from "@shadcn/react/message-scroller";
import { props } from "@stylexjs/stylex";
import { useReducedMotion } from "motion/react";
import type { ComponentProps } from "react";
import { srOnly } from "./styles/a11y.stylex.ts";
import { ChatButton } from "./chat-button.tsx";
import { Icon } from "./icon.tsx";

export {
  useMessageScroller,
  useMessageScrollerScrollable,
  useMessageScrollerVisibility,
} from "@shadcn/react/message-scroller";

function Scroller(properties: ComponentProps<typeof MessageScroller.Root>) {
  return <MessageScroller.Root data-slot="message-scroller" {...properties} />;
}

function ScrollerViewport(properties: ComponentProps<typeof MessageScroller.Viewport>) {
  return <MessageScroller.Viewport data-slot="message-scroller-viewport" {...properties} />;
}

function ScrollerContent(properties: ComponentProps<typeof MessageScroller.Content>) {
  return <MessageScroller.Content data-slot="message-scroller-content" {...properties} />;
}

function ScrollerItem({
  scrollAnchor = false,
  ...properties
}: ComponentProps<typeof MessageScroller.Item>) {
  return (
    <MessageScroller.Item
      data-slot="message-scroller-item"
      scrollAnchor={scrollAnchor}
      {...properties}
    />
  );
}

function ScrollerButton({
  behavior,
  direction = "end",
  children,
  render,
  variant = "secondary",
  size = "icon-sm",
  ...properties
}: ComponentProps<typeof MessageScroller.Button> &
  Pick<ComponentProps<typeof ChatButton>, "variant" | "size">) {
  const reducedMotion = useReducedMotion();

  return (
    <MessageScroller.Button
      data-slot="message-scroller-button"
      data-direction={direction}
      data-variant={variant}
      data-size={size}
      behavior={behavior ?? (reducedMotion ? "auto" : "smooth")}
      direction={direction}
      render={render ?? <ChatButton variant={variant} size={size} />}
      {...properties}
    >
      {children ?? (
        <>
          <Icon name={direction === "end" ? "arrow-down" : "arrow-up"} />
          <span {...props(srOnly)}>
            {direction === "end" ? "Scroll to end" : "Scroll to start"}
          </span>
        </>
      )}
    </MessageScroller.Button>
  );
}

export const MessageScrollerProvider = MessageScroller.Provider;

export {
  Scroller as MessageScroller,
  ScrollerViewport as MessageScrollerViewport,
  ScrollerContent as MessageScrollerContent,
  ScrollerItem as MessageScrollerItem,
  ScrollerButton as MessageScrollerButton,
};

export type {
  MessageScrollerDefaultScrollPosition,
  MessageScrollerScrollAlign,
  MessageScrollerScrollOptions,
  MessageScrollerScrollable,
  MessageScrollerVisibilityState,
} from "@shadcn/react/message-scroller";
