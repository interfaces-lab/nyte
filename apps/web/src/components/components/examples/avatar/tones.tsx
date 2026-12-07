import { Avatar, AvatarFallback } from "@nyte-ai/ui/avatar";

export function Component() {
  return (
    <>
      <Avatar tone="neutral">
        <AvatarFallback>NE</AvatarFallback>
      </Avatar>
      <Avatar tone="orange">
        <AvatarFallback>OR</AvatarFallback>
      </Avatar>
      <Avatar tone="blue">
        <AvatarFallback>BL</AvatarFallback>
      </Avatar>
      <Avatar tone="violet">
        <AvatarFallback>VI</AvatarFallback>
      </Avatar>
      <Avatar tone="green">
        <AvatarFallback>GR</AvatarFallback>
      </Avatar>
    </>
  );
}
