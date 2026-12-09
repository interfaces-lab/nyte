import { Avatar, AvatarFallback, AvatarImage } from "@nyte-ai/ui/avatar";

export function Component() {
  return (
    <>
      <Avatar variant="outline" size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
      <Avatar variant="plain" size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
    </>
  );
}
