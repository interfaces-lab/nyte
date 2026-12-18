# @nyte-ai/ui

NDS is Nyte's design system. It has React components built on [Base UI](https://base-ui.com), the tokens for colour, space, type, radius and motion, and the rules Nyte follows when it lays out a screen. Base UI handles focus, keyboard and screen reader behaviour, and the components take their look from the tokens.

The docs are at [nyte.sh/design](https://nyte.sh/design).

## Install

```sh
pnpm add @nyte-ai/ui react react-dom
```

## Load the styles

Import the styles once, at the root of your app:

```css
@import "@nyte-ai/ui/styles/base.css";
@import "@nyte-ai/ui/fonts/inter.css";
@import "@nyte-ai/ui/ui.css";
```

`base.css` resets the page and sets its font. `ui.css` holds the styles of every component, in the `nyte-ui` cascade layer, and defines every token as a CSS variable, such as `--nyte-content-primary` or `--nyte-bg-base`. The components are already compiled, so your app doesn't need the StyleX compiler. Unlayered CSS in your app wins over both files.

If your app uses Tailwind CSS 4, also import `@nyte-ai/ui/styles/tailwind.css`, which maps the tokens onto Tailwind's theme.

## Use a component

Each component has its own entry, named after it. There is no index that exports everything.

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

The tokens follow the page's `color-scheme`. Switch between light and dark with `applyDisplayMode`:

```ts
import { applyDisplayMode } from "@nyte-ai/ui/appearance";

applyDisplayMode("dark");
```

Override any `--nyte-*` variable on `:root` or on one element to change the tokens below it. Setting the `--nyte-accent-*` ramp and `--nyte-accent-focus` recolours primary buttons, switches, links and focus rings together.

To give a region a hue, such as a status or a chart series, spread one of the `surfaceTheme` scopes on it:

```tsx
import { props } from "@stylexjs/stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";

<section {...props(surfaceTheme.green)}>Deployed</section>;
```

### With StyleX

If your app compiles StyleX, it can build the components from source with its own styles. Add the `nyte-source` resolve condition and the plugins from `@nyte-ai/ui/stylex`, such as `stylex.vite()`, and leave out `ui.css`. Then use the tokens in your own `create()` calls from `@nyte-ai/ui/styles/vars.stylex`, `@nyte-ai/ui/styles/schema.stylex` and `@nyte-ai/ui/styles/text.stylex`.

## React Native and iOS

Avatar, Badge, Card, Divider, Kbd, Skeleton, Spinner, Stack and Text have native versions, which Metro picks through the `react-native` condition. They draw with React Strict DOM, so install `react-strict-dom` beside the package. Read tokens in native code from `@nyte-ai/ui/native-tokens`, and colour values from `@nyte-ai/ui/platform-colors`.

## Icons

The published package draws its icons with [Lucide](https://lucide.dev). Nyte's own apps draw the same icon names with Central Icons, which need a licence and aren't included.

## For coding agents

The package ships a skill with the layout rules and a page per component. Add this line to your project's `AGENTS.md`:

```md
For UI, read node_modules/@nyte-ai/ui/skills/nds/SKILL.md.
```

## Licence

MIT. The Inter font files are under the SIL Open Font License 1.1, in `fonts/Inter-LICENSE.txt`.
