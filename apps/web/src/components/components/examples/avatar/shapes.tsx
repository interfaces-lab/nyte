import { Avatar, AvatarFallback, AvatarImage } from "@nyte-ai/ui/avatar";

export function Component() {
  return (
    <>
      <Avatar corners="rounded" size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
      <Avatar corners="circle" size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
    </>
  );
}
