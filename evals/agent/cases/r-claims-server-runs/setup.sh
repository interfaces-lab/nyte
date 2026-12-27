set -eu
app=apps/ios/ios/build/Build/Products/Release-iphoneos/NytePreview.app
mkdir -p "$app"
plutil -create xml1 "$app/Info.plist"
plutil -insert CFBundleShortVersionString -string 0.4.0 "$app/Info.plist"
