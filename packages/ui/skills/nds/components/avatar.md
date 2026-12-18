# Avatar

Import from `@nyte-ai/ui/avatar`.

Shows a person or account as a photo, with initials in its place until the photo loads or if it fails. Group several with `AvatarGroup` to show who is involved in something. It works on the web and in React Native.

## Usage

- Put an `AvatarFallback` with one or two initials in every avatar, so it shows something while the photo loads or when there is none.
- Set `size` and `corners` on `AvatarGroup` instead of on each avatar. The group passes them down and sizes the overlap to match.
- Pass `total` to `AvatarGroup` when you only render some of the people, so the +N count covers everyone.
- Give each person the same `tone` everywhere they appear, so their initials are easy to spot.
- Don't give an avatar inside a group its own `size`. The overlap and the cut-out between avatars follow the group's `size`.
- Don't put text or numbers directly in `AvatarGroup`. It counts each child element as one avatar and drops everything else.
- Don't use `tone` to show a status such as online or busy. It only tints the fallback.
- Don't make an avatar clickable on its own. It renders a `span`, so wrap it in a `Button` or link that has a label.

## Accessibility

- `AvatarImage` renders an `img`. Give it an `alt` with the person's name.
- When the name is written next to the avatar, set `aria-hidden` on the `Avatar` so screen readers don't read the name twice.
- The +N count in `AvatarGroup` is an image named "N more", such as "3 more". Say who the group shows in nearby text so the count makes sense.

## `Avatar`

One avatar. Put an `AvatarImage` and an `AvatarFallback` inside it. In an `AvatarGroup` it takes the group's size and shape unless you set them.

- `size` (`"xs" | "sm" | "md" | "lg"`, default `"md"`): The width and height of the avatar.
  - `"xs"`: 20px.
  - `"sm"`: 24px.
  - `"md"`: 28px, the default.
  - `"lg"`: 36px.
- `corners` (`"circle" | "rounded"`, default `"circle"`): The avatar's shape.
  - `"circle"`: Fully round.
  - `"rounded"`: A square with rounded corners.
- `variant` (`"outline" | "plain"`, default `"outline"`): Whether the avatar has a ring around its edge.
  - `"outline"`: A hairline ring around the edge.
  - `"plain"`: No ring.
- `tone` (`"neutral" | "orange" | "blue" | "violet" | "green"`, default `"neutral"`): The hue of the fallback's fill and initials. A loaded photo covers it.
  - `"neutral"`: Gray fill with primary text.
  - `"orange"`: Orange fill and initials.
  - `"blue"`: Blue fill and initials.
  - `"violet"`: Violet fill and initials.
  - `"green"`: Green fill and initials.
- `xstyle` (`Restyle<"Avatar">`, web only): StyleX styles for the avatar's place in a layout, such as margin.

## `AvatarGroup`

A row of overlapping avatars. It shows the first `max` and counts the rest as +N. Each avatar is cut away where the next one overlaps it. In React Native a ring in the page colour separates them instead.

- `max` (`number`, default `5`): How many avatars to show before the rest become a +N count.
- `total` (`number`): How many people there are in all, when that's more than the avatars you pass. The +N count is `total` minus the avatars shown.
- `size` (`"xs" | "sm" | "md" | "lg"`, default `"md"`): The size of every avatar in the group and of the +N count.
  - `"xs"`: 20px.
  - `"sm"`: 24px.
  - `"md"`: 28px, the default.
  - `"lg"`: 36px.
- `corners` (`"circle" | "rounded"`, default `"circle"`): The shape of every avatar in the group and of the +N count.
  - `"circle"`: Fully round.
  - `"rounded"`: A square with rounded corners.
- `xstyle` (`XStyle`, web only): StyleX styles for the group's place in a layout.

## `AvatarImage`

The photo. It stays hidden until it loads, and fills the avatar's shape. It takes every `img` prop, including `src` and `alt`.

- `xstyle` (`Restyle<"AvatarImage">`, web only): StyleX styles for the image's place in a layout.

## `AvatarFallback`

What shows while the photo loads or when it fails, usually one or two initials. It takes the avatar's tone and a font size that fits its size.

- `xstyle` (`Restyle<"AvatarFallback">`, web only): StyleX styles for the fallback's place in a layout.
