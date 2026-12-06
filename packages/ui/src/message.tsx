import { cn } from "cn";
import type { ComponentProps } from "react";

export function MessageGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="message-group" className={cn("cn-message-group", className)} {...props} />;
}

export function Message({
  className,
  align = "start",
  ...props
}: ComponentProps<"div"> & { align?: "start" | "end" }) {
  return (
    <div
      data-slot="message"
      data-align={align}
      className={cn("cn-message", className)}
      {...props}
    />
  );
}

export function MessageAvatar({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="message-avatar" className={cn("cn-message-avatar", className)} {...props} />
  );
}

export function MessageContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="message-content" className={cn("cn-message-content", className)} {...props} />
  );
}

export function MessageHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="message-header" className={cn("cn-message-header", className)} {...props} />
  );
}

export function MessageFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="message-footer" className={cn("cn-message-footer", className)} {...props} />
  );
}
