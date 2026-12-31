#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-/tmp/tuxu-android}"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35"
if [ ! -d "$tools" ]; then tools="$sdk/android-15"; fi
if [ ! -d "$platform" ]; then platform="$sdk/android-35"; fi
javaDir="${JAVA_HOME:-/Applications/IntelliJ IDEA.app/Contents/jbr/Contents/Home}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
out="../../折页安装包/折页-Android.apk"
mkdir -p "$work"/{res/drawable-nodpi,assets/engine,classes} ../../折页安装包
cp ../logo.png "$work/res/drawable-nodpi/"
cp ../{index.html,logo.png,style.css,tools.js} "$work/assets/"
cp ../engine/{bundle.js,LICENSES.txt} "$work/assets/engine/"
cat > "$work/assets/app.js" <<'PRELUDE'
window.thumbBase = 'https://appassets.androidplatform.net/thumb/'
window.webkit = {messageHandlers:{files:{postMessage(data){Tuxu.send(JSON.stringify(data))}}}}
PRELUDE
cat ../app.js >> "$work/assets/app.js"
"$tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$tools/aapt2" link --manifest AndroidManifest.xml -I "$platform/android.jar" -A "$work/assets" -o "$work/base.apk" "$work/resources.zip"
"$javaDir/bin/javac" --release 8 -encoding UTF-8 -cp "$platform/android.jar" -d "$work/classes" *.java
( cd "$work/classes" && zip -q -r "$work/classes.jar" . )
"$javaDir/bin/java" -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --min-api 28 --lib "$platform/android.jar" --output "$work" "$work/classes.jar"
zip -qj "$work/base.apk" "$work/classes.dex"
"$tools/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
umask 077
keys="$HOME/.local/share/tuxu"
mkdir -p "$keys"
if [ ! -e "$keys/android.p12" ]; then
    openssl rand -hex 32 > "$keys/android.pass"
    "$javaDir/bin/keytool" -genkeypair -keystore "$keys/android.p12" -storetype PKCS12 \
      -storepass:file "$keys/android.pass" -alias tuxu -keyalg RSA -keysize 3072 \
      -dname "CN=Foldesk Android" -validity 10950
fi
signer=("$javaDir/bin/java" -jar "$tools/lib/apksigner.jar")
"${signer[@]}" sign --ks "$keys/android.p12" --ks-pass "file:$keys/android.pass" --v4-signing-enabled false --out "$work/signed.apk" "$work/aligned.apk"
"${signer[@]}" verify --verbose "$work/signed.apk"
"$tools/zipalign" -c 4 "$work/signed.apk"
cp "$work/signed.apk" "$out"
chmod 644 "$out"
