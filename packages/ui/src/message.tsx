import type { ComponentProps } from "react";

/** Holds consecutive messages from the same sender. */
export function MessageGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-group" className={className} {...props} />;
}

/**
 * One message in the chat transcript. `align` puts it at the start or the end of the row, as
 * `data-align`. Its parts have no styles of their own, so the app styles them through `className`.
 */
export function Message({
  className,
  align = "start",
  ...props
}: ComponentProps<"div"> & { align?: "start" | "end" }) {
  return <div data-slot="message" data-align={align} className={className} {...props} />;
}

/** The sender's avatar beside a `Message`. */
export function MessageAvatar({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-avatar" className={className} {...props} />;
}

/** The body of a `Message`. */
export function MessageContent({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-content" className={className} {...props} />;
}

/** The line above a message's content, such as the sender's name and the time. */
export function MessageHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-header" className={className} {...props} />;
}

/** The line below a message's content, such as its actions. */
export function MessageFooter({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-footer" className={className} {...props} />;
}
