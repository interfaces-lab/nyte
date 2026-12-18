# Icons

Central Icons at radius 2, outlined and filled.

| Alias                  | Package                                                   |
| ---------------------- | --------------------------------------------------------- |
| `central-icons`        | `@central-icons-react/round-outlined-radius-2-stroke-1.5` |
| `central-icons-filled` | `@central-icons-react/round-filled-radius-2-stroke-1.5`   |

## Usage

```tsx
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";

export function FolderActions() {
  return (
    <>
      <Icon name="folder" />
      <Button size="sm" iconOnly icon="plus" aria-label="Add" />
    </>
  );
}
```

## Stroke weight

```css
[data-nyte-icon] svg[stroke]:not([stroke="none"]),
[data-nyte-icon] svg [stroke]:not([stroke="none"]) {
  stroke-width: 1.875;
}
```
