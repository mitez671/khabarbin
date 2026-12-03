#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_HOME:?Set ANDROID_HOME}"
sdk="${ANDROID_BUILD_TOOLS:-$ANDROID_HOME/build-tools/35.0.0}"
jar="${ANDROID_JAR:-$ANDROID_HOME/platforms/android-35/android.jar}"
output="${OUTPUT_DIR:-$PWD/out}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"
stage="$(mktemp -d "$output/.stage.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/classes" "$stage/dex"
python3 server/catalog.py
"$sdk/aapt2" compile --dir app/res -o "$stage/res.zip"
"$sdk/aapt2" link -I "$jar" --manifest app/AndroidManifest.xml --version-name 0.10.0 --version-code 13 \
    -A app/assets -o "$stage/app.apk" "$stage/res.zip"
if [[ -n "${JAVA_COMPILER_JAR:-}" ]];then
    java -jar "$JAVA_COMPILER_JAR" -source 8 -target 8 -proc:none -classpath "$jar" -d "$stage/classes" app/MainActivity.java
else
    javac --release 8 -cp "$jar" -d "$stage/classes" app/MainActivity.java
fi
(cd "$stage/classes" && zip -qr "$stage/classes.jar" .)
"$sdk/d8" --min-api 26 --release --lib "$jar" --output "$stage/dex" "$stage/classes.jar"
(cd "$stage/dex" && zip -q "$stage/app.apk" classes.dex)
"$sdk/zipalign" -f -p 4 "$stage/app.apk" "$stage/aligned.apk"
key="${KHABARBIN_KEYSTORE:-$output/preview.keystore}"
if [[ ! -f "$key" ]];then
    keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias khabarbin -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Khabarbin Preview"
fi
"$sdk/apksigner" sign --ks "$key" --ks-key-alias khabarbin --ks-pass pass:android --key-pass pass:android --v4-signing-enabled false --out "$output/Khabarbin.apk" "$stage/aligned.apk"
"$sdk/apksigner" verify --verbose "$output/Khabarbin.apk"
