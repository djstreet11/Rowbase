#!/bin/sh
# Rowbase for Linux without root: one-file binary → ~/.local/bin/rowbase + "Rowbase" in the applications menu.
#   curl -fsSL https://github.com/djstreet11/Rowbase/releases/latest/download/install.sh | sh
# The release copy is pinned to its tag (release.yml rewrites ROWBASE_TAG). The binary runs only after its SHA-256
# matches SHA256SUMS, and SHA256SUMS' EdDSA signature is checked too when openssl ≥ 3 is present.
# Uninstall: rm ~/.local/bin/rowbase ~/.local/share/applications/rowbase.desktop ~/.local/share/icons/hicolor/256x256/apps/rowbase.png
set -eu
case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;; esac
[ "$(uname -s)" = Linux ] || { echo "This installer is for Linux; see https://github.com/djstreet11/Rowbase#install" >&2; exit 1; }
TAG="${ROWBASE_TAG:-latest}"
if [ "$TAG" = latest ]; then REL=latest/download; REF=main; else REL="download/$TAG"; REF="$TAG"; fi
BASE="${ROWBASE_DOWNLOAD:-https://github.com/djstreet11/Rowbase/releases/$REL}"
RAW="${ROWBASE_RAW:-https://raw.githubusercontent.com/djstreet11/Rowbase/$REF/packaging}"
PUBKEY=MCowBQYDK2VwAyEAUkOKTzt1PkcCC7qWiHHgHptn0b4yowWM392/i3/yVVo=   # = update.PUBKEY / SUPublicEDKey (SPKI DER)
NAME="rowbase-linux-$ARCH"
BIN="$HOME/.local/bin"; APPS="$HOME/.local/share/applications"; ICONS="$HOME/.local/share/icons/hicolor/256x256/apps"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
fail() { echo "$*" >&2; exit 1; }

echo "Downloading $NAME ($TAG)…"
curl -fL --progress-bar -o "$TMP/$NAME" "$BASE/$NAME"
curl -fsSL -o "$TMP/SHA256SUMS" "$BASE/SHA256SUMS"
curl -fsSL -o "$TMP/SHA256SUMS.sig" "$BASE/SHA256SUMS.sig" || fail "Release has no SHA256SUMS.sig — refusing to install."
if command -v openssl >/dev/null && openssl version | grep -Eq '^OpenSSL [3-9]'; then
  printf -- '-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n' "$PUBKEY" > "$TMP/key.pem"
  openssl base64 -d -A -in "$TMP/SHA256SUMS.sig" -out "$TMP/sig.bin"
  openssl pkeyutl -verify -pubin -inkey "$TMP/key.pem" -rawin -in "$TMP/SHA256SUMS" -sigfile "$TMP/sig.bin" >/dev/null 2>&1 \
    || fail "SHA256SUMS signature does not verify — refusing to install."
else
  echo "Note: openssl 3 not found — SHA256SUMS signature not checked (checksum still is)."
fi
WANT="$(awk -v n="$NAME" '$2 == n || $2 == "*" n { print $1 }' "$TMP/SHA256SUMS")"
[ -n "$WANT" ] || fail "SHA256SUMS has no entry for $NAME — refusing to install."
if command -v sha256sum >/dev/null; then GOT="$(sha256sum "$TMP/$NAME" | cut -d' ' -f1)"; else GOT="$(shasum -a 256 "$TMP/$NAME" | cut -d' ' -f1)"; fi
[ "$GOT" = "$WANT" ] || fail "Checksum mismatch for $NAME — refusing to install."

mkdir -p "$BIN" "$APPS" "$ICONS"
mv -f "$TMP/$NAME" "$BIN/rowbase.new"
chmod +x "$BIN/rowbase.new"
"$BIN/rowbase.new" --version >/dev/null || { rm -f "$BIN/rowbase.new"; fail "Downloaded binary failed its self-test."; }
mv -f "$BIN/rowbase.new" "$BIN/rowbase"
curl -fsSL -o "$ICONS/rowbase.png" "$RAW/rowbase-256.png" || true
curl -fsSL "$RAW/rowbase.desktop" | sed "s|^Exec=rowbase|Exec=$BIN/rowbase|" > "$APPS/rowbase.desktop"
command -v update-desktop-database >/dev/null && update-desktop-database "$APPS" >/dev/null 2>&1 || true
echo "Installed $("$BIN/rowbase" --version). Start \"Rowbase\" from the applications menu, or run: rowbase"
case ":$PATH:" in *":$BIN:"*) ;; *) echo "Note: add $BIN to PATH to use the rowbase command in a terminal." ;; esac
