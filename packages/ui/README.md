# @nyte-ai/ui

NDS is Nyte's design system: React components built on [Base UI](https://base-ui.com) and StyleX, design tokens for color, spacing, typography, radius, and motion, and layout conventions. Base UI provides focus management, keyboard navigation, and ARIA behavior; tokens control visual styling.

Reference documentation: [nyte.sh/design](https://nyte.sh/design).

## Install

```sh
pnpm add @nyte-ai/ui react react-dom
```

## Styles

Import base styles, font, and compiled component CSS once at the application root:

```css
@import "@nyte-ai/ui/styles/base.css";
@import "@nyte-ai/ui/fonts/inter.css";
@import "@nyte-ai/ui/ui.css";
```

`base.css` resets defaults and sets the UI font. `ui.css` contains compiled component styles in the `nyte-ui` cascade layer and exposes all tokens as CSS custom properties (`--nyte-content-primary`, `--nyte-bg-base`, etc.). No StyleX compiler is required in the consuming app, and unlayered CSS overrides both files.

For Tailwind CSS 4 projects, also import `@nyte-ai/ui/styles/tailwind.css` to map tokens into the Tailwind theme.

## Components

Every component is exported from its own subpath entry. There is no barrel index export.

```tsx
import { Button } from "@nyte-ai/ui/button";
import { Stack } from "@nyte-ai/ui/stack";

export function SaveBar({ onSave }: { onSave: () => void }) {
  return (
    <Stack direction="row" justify="end">
      <Button variant="solid" onClick={onSave}>
        Save Changes
      </Button>
    </Stack>
  );
}
```

## Theming

Tokens follow the document `color-scheme`. Switch modes with `applyDisplayMode`:

```ts
import { applyDisplayMode } from "@nyte-ai/ui/appearance";

applyDisplayMode("dark");
```

Override `--nyte-*` custom properties on `:root` or any subtree to customize tokens. Overriding the `--nyte-accent-*` ramp and `--nyte-accent-focus` updates primary buttons, switches, links, and focus rings together.

To apply a hue scope (such as a status or chart series) to a subtree, spread `surfaceTheme`:

```tsx
import { props } from "@stylexjs/stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";

<section {...props(surfaceTheme.green)}>Deployed</section>;
```

### StyleX source builds

Apps with a StyleX compiler can compile components from source. Enable the `nyte-source` resolve condition, register the plugins from `@nyte-ai/ui/stylex` (e.g. `stylex.vite()`), omit `ui.css`, and import tokens from `@nyte-ai/ui/styles/vars.stylex`, `@nyte-ai/ui/styles/schema.stylex`, and `@nyte-ai/ui/styles/text.stylex`.

## React Native and iOS

`Avatar`, `Badge`, `Card`, `Divider`, `Kbd`, `Skeleton`, `Spinner`, `Stack`, and `Text` include React Native implementations resolved via the `react-native` export condition. They render with `react-strict-dom` (install it as a peer dependency). Import native tokens from `@nyte-ai/ui/native-tokens` and color values from `@nyte-ai/ui/platform-colors`.

## Icons

The published package renders icons with [Lucide](https://lucide.dev). First-party Nyte apps render the same icon names with Central Icons (licensed separately and excluded from the npm package).

## Agent skill

The package includes an NDS skill covering layout rules and component APIs. Reference it from your project's `AGENTS.md`:

```md
For UI, read node_modules/@nyte-ai/ui/skills/nds/SKILL.md.
```

## License

MIT. Bundled Inter fonts are licensed under the SIL Open Font License 1.1 (`fonts/Inter-LICENSE.txt`).
