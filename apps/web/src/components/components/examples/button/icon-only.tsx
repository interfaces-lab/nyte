import { Button } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <Button variant="outline" size="2xs" iconOnly icon="plus" aria-label="Add" />
      <Button variant="outline" size="xs" iconOnly icon="plus" aria-label="Add" />
      <Button variant="outline" size="sm" iconOnly icon="plus" aria-label="Add" />
      <Button variant="outline" iconOnly icon="plus" aria-label="Add" />
      <Button variant="outline" size="lg" iconOnly icon="plus" aria-label="Add" />
      <Button variant="outline" size="xl" iconOnly icon="plus" aria-label="Add" />
    </>
  );
}
