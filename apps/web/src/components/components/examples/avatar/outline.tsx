import { Avatar, AvatarFallback, AvatarImage } from "@nyte-ai/ui/avatar";

export function Component() {
  return (
    <>
      <Avatar outline size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
      <Avatar outline={false} size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
    </>
  );
}
