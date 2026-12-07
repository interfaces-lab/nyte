import { Avatar, AvatarFallback, AvatarImage } from "@nyte-ai/ui/avatar";

export function Component() {
  return (
    <>
      <Avatar size="lg">
        <AvatarFallback>NY</AvatarFallback>
      </Avatar>
      <Avatar size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
    </>
  );
}
