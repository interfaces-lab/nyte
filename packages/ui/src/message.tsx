import type { ComponentProps } from "react";

export function MessageGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-group" className={className} {...props} />;
}

export function Message({
  className,
  align = "start",
  ...props
}: ComponentProps<"div"> & { align?: "start" | "end" }) {
  return <div data-slot="message" data-align={align} className={className} {...props} />;
}

export function MessageAvatar({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-avatar" className={className} {...props} />;
}

export function MessageContent({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-content" className={className} {...props} />;
}

export function MessageHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-header" className={className} {...props} />;
}

export function MessageFooter({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-footer" className={className} {...props} />;
}
