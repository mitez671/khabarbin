#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

echo "==> بررسی و نصب پیش‌نیازها در ترموکس..."
NEED_PKG=()
command -v javac >/dev/null 2>&1 || NEED_PKG+=(openjdk-17)
command -v aapt2 >/dev/null 2>&1 || NEED_PKG+=(aapt2)
command -v apksigner >/dev/null 2>&1 || NEED_PKG+=(apksigner)
command -v zip >/dev/null 2>&1 || NEED_PKG+=(zip)
command -v python3 >/dev/null 2>&1 || NEED_PKG+=(python)
command -v curl >/dev/null 2>&1 || NEED_PKG+=(curl)
if ! command -v d8 >/dev/null 2>&1 && ! command -v dx >/dev/null 2>&1; then
    NEED_PKG+=(d8)
fi

if (( ${#NEED_PKG[@]} > 0 )); then
    pkg update -y
    pkg install -y "${NEED_PKG[@]}"
fi

if ! command -v zipalign >/dev/null 2>&1; then
    pkg install -y aapt >/dev/null 2>&1 || true
fi

ANDROID_JAR="${ANDROID_JAR:-$HOME/android-35.jar}"
if [[ ! -f "$ANDROID_JAR" ]]; then
    echo "==> دانلود android.jar (API 35)..."
    curl -fL "https://raw.githubusercontent.com/Sable/android-platforms/master/android-35/android.jar" -o "$ANDROID_JAR"
fi

output="${OUTPUT_DIR:-$PWD/out}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"
stage="$(mktemp -d "$output/.stage.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/classes" "$stage/dex"

echo "==> تولید catalog.js..."
python3 server/catalog.py

echo "==> کامپایل منابع و لینک APK با aapt2..."
aapt2 compile --dir app/res -o "$stage/res.zip"
aapt2 link -I "$ANDROID_JAR" --manifest app/AndroidManifest.xml \
    --version-name 0.10.0 --version-code 13 \
    -A app/assets -o "$stage/app.apk" "$stage/res.zip"

echo "==> کامپایل MainActivity.java..."
javac --release 8 -cp "$ANDROID_JAR" -d "$stage/classes" app/MainActivity.java
(cd "$stage/classes" && zip -qr "$stage/classes.jar" .)

echo "==> تبدیل به classes.dex..."
if command -v d8 >/dev/null 2>&1; then
    d8 --min-api 26 --release --lib "$ANDROID_JAR" --output "$stage/dex" "$stage/classes.jar"
else
    dx --dex --output="$stage/dex/classes.dex" "$stage/classes.jar"
fi
(cd "$stage/dex" && zip -q "$stage/app.apk" classes.dex)

unsigned="$stage/app.apk"
if command -v zipalign >/dev/null 2>&1; then
    echo "==> تراز کردن APK با zipalign..."
    zipalign -f -p 4 "$stage/app.apk" "$stage/aligned.apk"
    unsigned="$stage/aligned.apk"
fi

key="${KHABARBIN_KEYSTORE:-$output/preview.keystore}"
if [[ ! -f "$key" ]]; then
    echo "==> ساخت کلید امضا..."
    keytool -genkeypair -keystore "$key" -storepass android -keypass android \
        -alias khabarbin -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Khabarbin Preview"
fi

echo "==> امضای فایل APK..."
if apksigner sign --help 2>&1 | grep -q "v4-signing-enabled"; then
    apksigner sign --ks "$key" --ks-key-alias khabarbin --ks-pass pass:android --key-pass pass:android \
        --v4-signing-enabled false --out "$output/Khabarbin.apk" "$unsigned"
else
    apksigner sign --ks "$key" --ks-key-alias khabarbin --ks-pass pass:android --key-pass pass:android \
        --out "$output/Khabarbin.apk" "$unsigned"
fi
apksigner verify "$output/Khabarbin.apk"

echo ""
echo "فایل نصب با موفقیت ساخته شد: $output/Khabarbin.apk"
if [[ -d "$HOME/storage/downloads" ]]; then
    cp -f "$output/Khabarbin.apk" "$HOME/storage/downloads/Khabarbin.apk"
    echo "کپی در پوشه دانلودهای گوشی: $HOME/storage/downloads/Khabarbin.apk"
fi
