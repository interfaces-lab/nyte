# Third-party notices

## Expo morphing menu

The attachment surface under `src/composer/` (`composer-capsule.tsx`,
`attachment-surface.tsx`, `attachment-morph.ts`, `attachment-photo-grid.tsx`,
`attachment-flight.ts`, `staged-thumb.tsx`) ports the corresponding components and
timing constants from
[rit3zh/expo-morphing-menu](https://github.com/rit3zh/expo-morphing-menu),
commit `0aca4280254850ad065987bb8641ba69ae8ac891`: the second glass surface over the
keyboard that opens out of the + and grows into the camera or the photo grid, its
open and extend progress values and their content fades, the glass materializing
once the shape is part grown, the + fading as the surface takes over, the photo
cells and their selection badge, thumbnail entry and removal, and the measured photo
flight. Nyte places the menu and panel and tunes the springs to a reference recording
of the same interaction, scales each side's content to the shape as it changes, keeps
the grid open for more photos and counts them on its Done button, and keeps its
photo-permission, image-staging, annotation, and camera-capture integrations.
The upstream project is an Expo example app, not an npm library.

The MIT License (MIT)

Copyright (c) 2015-present 650 Industries, Inc. (aka Expo)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Expo composer hold menu

The press-and-hold recent-photo tray under `src/composer/` (`add-button.tsx`,
`hold-tray.tsx`, `hold-tray-tile.tsx`, `hold-tray-geometry.ts`) ports the hold gesture, its
stay-open release, tile metrics and springs from
[rit3zh/expo-composer-hold-menu](https://github.com/rit3zh/expo-composer-hold-menu),
commit `d3c3dd96dffb8cf79a2d406688630e04747f2a9a`. It uses Nyte's recent-photo reader and
photo staging, and toggles each tile instead of closing on a pick. The upstream project is an Expo example app under the MIT License, with the
same copyright and permission notice as above.


## Tailscale

The built-in Tailscale device in `modules/nyte-tailscale/` links these Go modules into
the app. Their licenses must ship with every build.

| Module | License |
| --- | --- |
| [tailscale.com](https://github.com/tailscale/tailscale) v1.106.4 | BSD-3-Clause |
| [gvisor.dev/gvisor](https://github.com/google/gvisor) (Tailscale's netstack) | Apache-2.0 |
| [github.com/tailscale/wireguard-go](https://github.com/tailscale/wireguard-go) | MIT |
| The Go standard library and `golang.org/x/*` | BSD-3-Clause |

[`modules/nyte-tailscale/NOTICE.md`](modules/nyte-tailscale/NOTICE.md) says how to list
every module and version the build uses.
