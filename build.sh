#!/bin/zsh
set -eu
cd "${0:A:h}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
contents="$work/图序.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macosx13.0" main.swift Merge.swift Archive.swift -larchive -o "$work/$arch"
done
lipo -create "$work/arm64" "$work/x86_64" -output "$contents/MacOS/Tuxu"
cp AppIcon.icns logo.png index.html app.js style.css "$contents/Resources/"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>图序</string>
<key>CFBundleExecutable</key><string>Tuxu</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleIdentifier</key><string>local.tuxu.images</string>
<key>CFBundleVersion</key><string>4</string>
<key>CFBundleShortVersionString</key><string>1.3</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "$work/图序.app"
codesign --verify --strict "$work/图序.app"
ditto "$work/图序.app" "../图序.app"
codesign --verify --strict "../图序.app"
if [[ ${1:-} == --dmg ]]; then
  mkdir -p "$work/image" "../图序安装包"
  mv "$work/图序.app" "$work/image/"
  ln -s /Applications "$work/image/Applications"
  hdiutil create -volname 图序 -srcfolder "$work/image" -fs HFS+ -format UDZO "$work/图序-macOS.dmg"
  hdiutil verify "$work/图序-macOS.dmg"
  mv "$work/图序-macOS.dmg" "../图序安装包/"
fi
