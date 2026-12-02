#!/usr/bin/env bash
set -euo pipefail
source_dir="$(cd "$(dirname "$0")" && pwd)"
root="$(dirname "$source_dir")"
output="${1:-$root/downloads/Khabarbin-cPanel.zip}"
mkdir -p "$(dirname "$output")"
output="$(cd "$(dirname "$output")" && pwd)/$(basename "$output")"
stage="$(mktemp -d "$(dirname "$output")/.cpanel-build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT

mkdir -p "$stage/private" "$stage/public"
cp "$source_dir/public/.htaccess" "$source_dir/public/api.php" "$source_dir/public/private_path.php" "$stage/public/"
cp "$source_dir/private/.htaccess" "$source_dir/private/backend.php" "$source_dir/private/model.php" \
   "$source_dir/private/publishers.php" "$source_dir/private/config.example.php" "$stage/private/"
cp "$root/server/sources.txt" "$root/server/feeds.txt" "$stage/private/"
cp "$source_dir/README.md" "$stage/README.md"
(cd "$stage" && zip -qr bundle.zip README.md public private)
mv "$stage/bundle.zip" "$output"
