# Third-party notices

| Component | License | Use |
| --- | --- | --- |
| [libghostty-vt](https://github.com/ghostty-org/ghostty) vt-1.0.2, the pin in `ghostty-vt.json` | MIT | Linked statically from `ios/Frameworks/GhosttyVt.xcframework`, built by `server/scripts/vt.sh --xcframework`. |
| [T3 Code](https://github.com/pingdotgg/t3code) `apps/mobile/modules/t3-terminal` | MIT, Copyright (c) 2026 T3 Tools Inc. | Reference for the CoreText render-state walk in `TerminalCanvas.swift`, the wheel routing in `TerminalView.swift` and the text sheet in `TerminalCopySheet.swift`. Its sizing, where the smallest client wins, is not used. |
