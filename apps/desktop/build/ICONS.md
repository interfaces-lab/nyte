# Desktop icon assets

The artwork is four crescent moons facing the centre, built on the golden ratio φ. On Icon Composer's 1024 canvas the unit is u = 616 / 47 × 1024 / 824. The right moons are 21u across and the left ones 21u / √φ. Each crescent is a disc with a bite cut out: the bite is the disc divided by φ, faces the centre at 45° and its edge passes through the disc's centre. The discs line up on their inner edges, 3u apart across and 5u apart down, and the mark is centred on the plate.

The moons are two glass groups: the near pair on the right in front, the far pair on the left slightly more see-through behind. Specular is off, because it draws a dark rim along the thin crescent tips. A third group holds a soft glow under each moon. All the moons share one light at the centre of the mark, so their inner edges are brightest.

The icon has two looks.

| Look | Plate | Moons | Glow |
| --- | --- | --- | --- |
| Night | `#232a44` to `#0c1020` | `#eef2fd` at the centre, deepening to `#8199dc` | Full |
| Day | `#e6ecfb` to `#c4d0f0` | `#7d95dc` at the centre, deepening to `#3b519f` | 35% |

macOS 26 and later pick the look from the Icon & widget style setting. Default shows the day look, even when the system is in dark mode, and Dark shows the night look. Tinted uses the night moons, so they stay bright on the dark plate. The two `icon-day.png` files are the day look. Every other file here is the night look.

| File | What it is |
| --- | --- |
| `icon.icon` | The Icon Composer document. The near moons, the far moons and the glow are three groups, and it holds both looks |
| `Assets.car` | `icon.icon` compiled with `actool`. macOS 26 and later draw the app icon from it as Liquid Glass, from vectors, at every size. `CFBundleIconName` in the packaged app's `Info.plist` names it |
| `icon.icns` | The night look for macOS before 26. An 826px plate on the 1024px canvas with the drop shadow in the margin, following Apple's macOS icon grid |
| `icon.png` | The 1024px image from `icon.icns` |
| `icon-day.png` | The day look at 1024px on the same grid as `icon.png` |
| `../resources/icon.png` | The 256px image from `icon.icns`. The menu bar's host menu shows it in dark mode |
| `../resources/icon-day.png` | The day look at 256px on the same grid. The host menu shows it in light mode |
| `icon.ico` | The night look without padding at 16 to 256px, for Windows |
| `icon.svg` | The night look as flat SVG, without padding, corner radius 26.8% |
| `icon-macos.svg` | The flat SVG with the 824px plate on the 1024px canvas |
| `icon-ios.svg` | The flat SVG on a square plate, with no padding and no corner radius, because iOS applies its own mask |
| `tray.svg` | The four moons alone in black, cropped to the mark. `../resources/trayTemplate.png` (18px) and `trayTemplate@2x.png` (36px) are its renders, which macOS tints for the menu bar |
| `icon-ios.png` | The 1024px opaque render of `icon-ios.svg`. The mobile app's `app.json` points at it |

`Assets.car`, `icon.icns`, `icon.png`, `icon-day.png`, `icon.ico` and the two PNGs in `../resources` are pictures of `icon.icon` as Icon Composer lights it, and `pnpm --dir apps/desktop icons` makes all of them. The SVG files are drawn flat from the same circles, for the places that need a vector. `icon-ios.png` is rendered from `icon-ios.svg`.

The web app's and the docs site's `icon.svg` are copies of `icon-macos.svg`. The docs site's `app-icon.png` is a copy of `../resources/icon.png`, and its `apple-icon.png` is `icon-ios.png` at 256px.

Packaged apps show their bundle icon and set no Dock icon at run time. Development runs start Electron's own bundle, so the Dock shows Electron's icon.

## Change the artwork

Icon Composer, `ictool` and an `actool` that reads `.icon` files ship with Xcode 26 and later. `ictool` is inside Icon Composer's app bundle, under `Contents/Executables`.

1. Edit `icon.icon` in Icon Composer. It cannot turn a layer, so a turn means drawing the crescents again.
2. Run `pnpm --dir apps/desktop icons`. It works only on macOS.
3. Redraw the three SVG files and render `icon-ios.png` if the shapes changed. The iOS plate stays square and opaque.
4. Copy the files the web app and the docs site share.

The script, `../scripts/icons.mjs`, does the following:

- It renders each plate with `ictool`, in the Dark rendition for the night look and Default for the day look, at up to 8 times its size and no more than 4096px.
- `../scripts/icons/compose.swift` centres the plate on its canvas. On the macOS canvases it adds a black shadow at 30% opacity whose blur and downward offset are 1.2% of the canvas.
- The plate on a macOS canvas is 80.5% of the canvas, rounded up to an even number of pixels.
- `compose.swift` then averages each block of pixels in linear light and saves 8-bit sRGB.

A box average keeps the crescents' bites open at 32 and 64px, where Lanczos rings and a direct small render blurs them shut. At 16px the four bites are under a pixel wide whatever the method, so the mark reads as a ring.

`actool` stamps `Assets.car` with the build time, so the script changes it on every run even when the artwork has not changed. Every other output is the same byte for byte from run to run.
