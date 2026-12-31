#!/bin/zsh
set -eu
cd "${0:A:h}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
contents="$work/折页.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources/engine"
for arch in arm64 x86_64; do
  swiftc -O -target "$arch-apple-macosx13.0" main.swift Merge.swift Archive.swift Documents.swift -larchive -o "$work/$arch"
done
lipo -create "$work/arm64" "$work/x86_64" -output "$contents/MacOS/Foldesk"
cp AppIcon.icns logo.png index.html app.js tools.js style.css "$contents/Resources/"
cp engine/bundle.js engine/LICENSES.txt "$contents/Resources/engine/"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>折页</string>
<key>CFBundleExecutable</key><string>Foldesk</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundleIdentifier</key><string>local.tuxu.images</string>
<key>CFBundleVersion</key><string>5</string>
<key>CFBundleShortVersionString</key><string>2.0</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
codesign --force --sign - "$work/折页.app"
codesign --verify --strict "$work/折页.app"
ditto "$work/折页.app" "../折页.app"
codesign --verify --strict "../折页.app"
if [[ ${1:-} == --dmg ]]; then
  mkdir -p "$work/image" "../折页安装包"
  mv "$work/折页.app" "$work/image/"
  ln -s /Applications "$work/image/Applications"
  hdiutil create -volname 折页 -srcfolder "$work/image" -fs HFS+ -format UDZO "$work/折页-macOS.dmg"
  hdiutil verify "$work/折页-macOS.dmg"
  mv "$work/折页-macOS.dmg" "../折页安装包/"
fi
