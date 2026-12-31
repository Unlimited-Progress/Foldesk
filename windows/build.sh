#!/bin/sh
set -eu
cd "$(dirname "$0")"
output="$(cd ../.. && pwd)/折页安装包"
mkdir -p "$output"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
cp go.mod go.sum *.go "$build/"
mkdir -p "$build/ui/engine"
cp ../style.css ../logo.png ../app.js ../tools.js bridge.js "$build/ui/"
cp ../engine/bundle.js ../engine/LICENSES.txt "$build/ui/engine/"
sed 's|<script src="app.js">|<script src="bridge.js"></script><script src="app.js">|' ../index.html > "$build/ui/index.html"
cd "$build"
go run github.com/tc-hib/go-winres@v0.3.3 simply --arch amd64 --icon ui/logo.png --manifest gui --product-name Foldesk --file-description 折页
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -tags desktop,production -ldflags "-s -w -H windowsgui" -o "$output/折页-Windows.exe" .
