import { Spinner } from "@nyte-ai/ui/spinner";

const sizes = ["xs", "sm", "md", "lg", "xl", "2xl"] as const;

export function Component() {
  return (
    <>
      {sizes.map((size) => (
        <Spinner key={size} size={size} />
      ))}
    </>
  );
}
