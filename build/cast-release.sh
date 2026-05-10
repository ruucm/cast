#!/bin/bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License. See License.txt in the project root for license information.

# Cast end-to-end release pipeline.
#   build (gulp) -> sign .app -> create .dmg -> sign .dmg
#   -> Apple Notarization -> staple ticket -> done
#
# Output: ../Cast.dmg next to the cast/ checkout.
#
# Required env (auto-loaded from cast/.env.local if present, otherwise set
# in your shell before running):
#   APPLE_API_KEY        - App Store Connect API Key ID
#   APPLE_API_ISSUER     - App Store Connect Issuer ID
#   APPLE_API_KEY_PATH   - absolute path to AuthKey_*.p8
#   CODESIGN_IDENTITY    - optional, defaults to the developer's Developer ID

set -euo pipefail

CAST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT_DIR="$(dirname "$CAST_DIR")"

# Auto-load notarization secrets from cast/.env.local so callers don't have
# to remember to source them. The file is gitignored.
ENV_LOCAL="$CAST_DIR/.env.local"
if [ -f "$ENV_LOCAL" ]; then
	# shellcheck source=/dev/null
	source "$ENV_LOCAL"
fi

APP_DIR="$ROOT_DIR/VSCode-darwin-arm64/Cast.app"
DMG_PATH="$ROOT_DIR/Cast.dmg"

CODESIGN_IDENTITY="${CODESIGN_IDENTITY:-Developer ID Application: Yongmin Ji (NAN24D758Z)}"
NODE_BIN="$HOME/.asdf/shims"
export PATH="$NODE_BIN:$PATH"

step() { printf '\n\033[1;36m> %s\033[0m\n' "$*"; }

step "[1/6] Production build (gulp vscode-darwin-arm64-min)"
cd "$CAST_DIR"
npm run gulp vscode-darwin-arm64-min

step "[2/6] Code-sign Cast.app with Developer ID + hardened runtime"
node build/cast-sign.mjs "$APP_DIR"

step "[3/6] Build .dmg"
rm -f "$DMG_PATH"
STAGING_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGING_DIR"' EXIT
ditto "$APP_DIR" "$STAGING_DIR/Cast.app"
ln -s /Applications "$STAGING_DIR/Applications"
hdiutil create -volname "Cast" -srcfolder "$STAGING_DIR" -ov -format UDZO "$DMG_PATH"

step "[4/6] Sign .dmg"
codesign --sign "$CODESIGN_IDENTITY" "$DMG_PATH"

step "[5/6] Submit to Apple Notarization (this takes 2-10 min)"
: "${APPLE_API_KEY:?APPLE_API_KEY not set}"
: "${APPLE_API_ISSUER:?APPLE_API_ISSUER not set}"
: "${APPLE_API_KEY_PATH:?APPLE_API_KEY_PATH not set}"
xcrun notarytool submit "$DMG_PATH" \
  --key "$APPLE_API_KEY_PATH" \
  --key-id "$APPLE_API_KEY" \
  --issuer "$APPLE_API_ISSUER" \
  --wait

step "[6/6] Staple notarization ticket"
xcrun stapler staple "$DMG_PATH"

step "Done"
spctl --assess --type install --verbose=2 "$DMG_PATH" 2>&1
ls -lh "$DMG_PATH"
