# Nyte Native iOS (`apps/ios-native`)

Standalone Swift 6 / SwiftUI iOS client for `nyte server` — zero React Native, zero Expo, zero HTTP `fetch`.

## Architecture

- **`Packages/NyteKit`**: Pure Swift 6 library (`iOS 18+`, `macOS 15+`) speaking `/api/control` (`nyte.control.v1` JSON + `seq`) and `/api/data` (`nyte.data.frames.v1`, `nyte.data.bytes.v1` streaming uploads/downloads) directly over `URLSessionWebSocketTask`.
- **`App/`**: Native SwiftUI iOS app linking [`enriched-markdown-ios`](https://github.com/software-mansion-labs/enriched-markdown-ios) (`EnrichedMarkdown` + `EnrichedMarkdownSyntaxHighlighting`), VisionKit `DataScannerViewController` for Rex-style HTTPS QR scanning, `PhotosPicker` image uploads over `nyte.data.bytes.v1`, and native `Security.framework` Keychain storage.
- **Tailscale**: Connects directly to `https://<node>.<tailnet>.ts.net` (or bare `<node>.<tailnet>.ts.net`) served by `nyte server --tailscale` with no bearer token.

## Quick start

```sh
# 1. Run pure Swift unit tests for NyteKit
cd apps/ios-native/Packages/NyteKit && swift test

# 2. Generate Xcode project and build for iOS Simulator
cd apps/ios-native && xcodegen generate
xcodebuild -project Nyte.xcodeproj -scheme Nyte -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' build

# 3. Open in Xcode to run on your iPhone
open apps/ios-native/Nyte.xcodeproj
```
