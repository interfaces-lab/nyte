import { Avatar, AvatarFallback, AvatarImage } from "@nyte-ai/ui/avatar";

const sizes = ["xs", "sm", "md", "lg"] as const;

export function Component() {
  return (
    <>
      {sizes.map((size) => (
        <Avatar key={size} size={size}>
          <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
          <AvatarFallback>IL</AvatarFallback>
        </Avatar>
      ))}
    </>
  );
}
