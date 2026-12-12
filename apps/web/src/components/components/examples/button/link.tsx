import { ButtonLink } from "@nyte-ai/ui/button";

export function Component() {
  return (
    <>
      <ButtonLink href="/design/tokens" variant="outline" iconEnd="arrow-right">
        Token Reference
      </ButtonLink>
      <ButtonLink href="/design/theming" variant="ghost">
        Theming
      </ButtonLink>
      <ButtonLink href="/design/colors" variant="link">
        Color Roles
      </ButtonLink>
    </>
  );
}
