#!/usr/bin/env bash
# Vela 0.5.10 per-user Windows installer. Compile the Vela app and web bundle first.
set -eu
cd "$(dirname -- "$0")"
for f in ../assets/vela.ico ../dist/Vela.exe ../dist/NOTICE.txt panel.bmp; do
  test -s "$f" || { printf 'Missing %s\n' "$f" >&2; exit 1; }
done
mkdir -p ../../out
if [[ -n "${MAKENSIS:-}" ]]; then
  command -v "$MAKENSIS" >/dev/null
elif command -v makensis >/dev/null; then
  MAKENSIS=$(command -v makensis)
else
  test "$(uname -sm)" = "Linux x86_64" || { echo 'Please install NSIS 3.11 first.' >&2; exit 1; }
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/vela-build/nsis-3.11-1"
  mkdir -p "$cache"
  nsis_package() {
    local pkg="$1" expected="$2"
    if ! test -f "$cache/$pkg"; then
      curl --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 10 --max-time 120 -fsSL \
        "https://deb.debian.org/debian/pool/main/n/nsis/$pkg" -o "$cache/$pkg.part"
      mv "$cache/$pkg.part" "$cache/$pkg"
    fi
    printf '%s  %s\n' "$expected" "$cache/$pkg" | sha256sum -c -
    dpkg-deb -x "$cache/$pkg" "$cache"
  }
  nsis_package 'nsis-common_3.11-1_all.deb' '103a3284c1a5356efa0aba90fdfc391c3cde8e7df8726377cef0f98471584047'
  nsis_package 'nsis_3.11-1_amd64.deb' 'e6eb6ffb70f0df09e95dedb2d2cf55ad3c2679f7c2ae357d0c00cc4c83178690'
  export NSISDIR="$cache/usr/share/nsis"
  MAKENSIS="$cache/usr/bin/makensis"
fi
"$MAKENSIS" -WX -V3 -INPUTCHARSET UTF8 Vela.nsi
python3 verify.py ../../out/Vela-Setup-0.5.10-x64.exe
